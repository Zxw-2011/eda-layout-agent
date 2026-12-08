/**
 * 高层语义 MCP 工具集。
 *
 * 设计原则（对应赛事「不予立项红线」——禁止简单复刻/转发官方原语）：
 * - 每个工具都是「工程语义」动作：规划叠层、反算阻抗、优化布局、预览变更、
 *   提交/回滚事务、核验 DRC、修复违规、核算载流、反向核验网表、规划位号。
 * - 工具内部调用本项目的自研求解器（planner/optimizer/drc-repair/...），
 *   绝不把官方 invoke / pcb_PrimitiveComponent.modify 原语暴露给模型。
 * - 真实模式仅在注入 edaClient（非 mock）时可用；否则返回 isError 并说明前置条件。
 *
 * 状态：事务类工具需要跨多次 tools/call 保持状态，用 ctx.transactions Map 保存。
 */

import { planStackup, solveWidth, z0For, toConstraints } from './planner.js';
import { optimize } from './optimizer.js';
import { Transaction } from './transaction.js';
import { compareMetrics, verdict, mockVerify } from './verifier.js';
import { repairDrc, planRepairs, countGeometricConflicts } from './drc-repair.js';
import { checkTraces, minWidthForCurrent, currentCapacity } from './ampacity.js';
import { verify as verifyNetlist, parseBom, parseNetlist } from './netlist-verify.js';
import { planTemplate, resolveTemplate, listTemplates } from './designator-templates.js';

/** 构造工具上下文（由入口注入 edaClient）。 */
export function createToolContext({ edaClient = null } = {}) {
  return { edaClient, transactions: new Map() };
}

/** 统一的结果封装：结构化 JSON + 人类可读文本。 */
function result(data, { isError = false } = {}) {
  return {
    content: [
      { type: 'text', text: typeof data === 'string' ? data : JSON.stringify(data, null, 2) }
    ],
    isError
  };
}

/** 真实模式守卫：需要 EDA 客户端时必须已注入且非 mock。 */
function requireRealEda(ctx) {
  const eda = ctx.edaClient;
  if (!eda || eda.mock) {
    return null;
  }
  return eda;
}

/** 从 ctx 里取事务（不存在则报错封装）。 */
function getTx(ctx, txId) {
  return ctx.transactions.get(txId);
}

// ───────────────────────────────── 工具定义 ─────────────────────────────────

const toolDefs = [
  {
    name: 'plan_stackup',
    description: '给定层数、板厚与网络阻抗目标，求解合法对称层序并反算每类网络的线宽。这是「叠层感知」的前置规划步骤，输出可直接作为布局硬约束。全程纯计算，不需要打开 EDA。',
    inputSchema: {
      type: 'object',
      properties: {
        layers: { type: 'integer', description: '铜层数（>=2 的偶数）', minimum: 2 },
        boardThickness: { type: 'number', description: '成品板厚（mm）', minimum: 0.1 },
        er: { type: 'number', description: '介质介电常数 Dk，如 4.5', minimum: 1 },
        copper: { type: 'number', description: '外层铜厚（oz），默认 1.4', default: 1.4 },
        netClasses: {
          type: 'array', description: '网络阻抗目标列表',
          items: {
            type: 'object',
            properties: {
              net: { type: 'string' },
              targetZ: { type: 'number', description: '目标阻抗（Ω）' },
              type: { type: 'string', enum: ['microstrip', 'stripline', 'cpw', 'cpwg', 'cpw-ungrounded'], default: 'microstrip' },
              h: { type: 'number', description: '介质高度（mil），缺省按板厚均分推导' },
              gap: { type: 'number' }, gapRatio: { type: 'number' }
            },
            required: ['net', 'targetZ']
          }
        }
      },
      required: ['layers', 'boardThickness', 'er', 'netClasses']
    },
    handler(args) {
      const plan = planStackup(args);
      return result({ plan, constraints: toConstraints(plan) });
    }
  },

  {
    name: 'compute_impedance',
    description: '对单条传输线做阻抗计算或线宽反算。支持表层微带线、内层带状线、带地/无带地共面波导（CPW/CPWG）。给定目标阻抗求线宽，或给定线宽求阻抗。纯计算，不需要 EDA。',
    inputSchema: {
      type: 'object',
      properties: {
        type: { type: 'string', enum: ['microstrip', 'stripline', 'cpw', 'cpwg', 'cpw-ungrounded'], default: 'microstrip' },
        er: { type: 'number', description: '介电常数', minimum: 1 },
        h: { type: 'number', description: '介质高度（mil）', minimum: 0.1 },
        t: { type: 'number', description: '铜厚（mil），默认 0.7', default: 0.7 },
        w: { type: 'number', description: '线宽（mil）。求阻抗时提供' },
        targetZ: { type: 'number', description: '目标阻抗（Ω）。求线宽时提供' },
        gap: { type: 'number' }, gapRatio: { type: 'number', default: 0.5 }, grounded: { type: 'boolean' }
      },
      required: ['er', 'h']
    },
    handler(args) {
      const { type = 'microstrip', er, h, t = 0.7, w, targetZ, gap, gapRatio = 0.5, grounded } = args;
      if (targetZ !== undefined) {
        const width = solveWidth({ er, h, t, targetZ, type, gap, gapRatio, grounded });
        const achieved = z0For(type, { er, h, t, w: width, gap, gapRatio, grounded });
        return result({ mode: 'solve-width', type, targetZ, widthMil: Math.round(width * 100) / 100, achievedZ: Math.round(achieved * 100) / 100, errorPct: Math.round(Math.abs(achieved - targetZ) / targetZ * 10000) / 100 });
      }
      if (w !== undefined) {
        const z = z0For(type, { er, h, t, w, gap, gapRatio, grounded });
        return result({ mode: 'compute-z0', type, widthMil: w, z0: Math.round(z * 100) / 100 });
      }
      return result({ error: '需提供 w（求阻抗）或 targetZ（求线宽）' }, { isError: true });
    }
  },

  {
    name: 'optimize_layout',
    description: '用模拟退火优化元件布局，目标函数综合布线代价、总线长与模块分区惩罚。固定随机种子保证结果可复现（任何人重跑一致）。这是自研求解器，不是官方自动布局的封装。',
    inputSchema: {
      type: 'object',
      properties: {
        components: { type: 'array', description: '元件列表，每项含 id/x/y', items: { type: 'object', properties: { id: { type: 'string' }, x: { type: 'number' }, y: { type: 'number' } }, required: ['id', 'x', 'y'] } },
        nets: { type: 'array', description: '网络列表，每项为元件 id 数组', items: { type: 'array', items: { type: 'string' } } },
        seed: { type: 'integer', default: 42 },
        iterations: { type: 'integer', default: 2000 },
        bounds: { type: 'object', properties: { x: { type: 'number' }, y: { type: 'number' } }, default: { x: 4000, y: 4000 } }
      },
      required: ['components', 'nets']
    },
    handler(args) {
      const out = optimize(args);
      const before = JSON.stringify(args.components);
      const after = JSON.stringify(out.components);
      return result({
        seed: out.seed, iterations: out.iterations,
        initialCost: out.history && out.history[0], finalCost: out.cost,
        costDropPct: out.history && out.history[0] ? Math.round((out.history[0] - out.cost) / out.history[0] * 10000) / 100 : null,
        changed: before !== after,
        components: out.components
      });
    }
  },

  {
    name: 'preview_change',
    description: '【Dry-Run】开启事务并预览一批元件坐标变更，只生成 diff 报告不落盘。返回 txId 供后续 commit_change / rollback_change 使用。这是「可预览」护栏的核心，避免 AI 改板改错无从恢复。',
    inputSchema: {
      type: 'object',
      properties: {
        state: { type: 'array', description: '当前元件状态快照', items: { type: 'object' } },
        operations: {
          type: 'array', description: '变更操作列表',
          items: {
            type: 'object',
            properties: {
              target: { type: 'string', description: '元件 id' },
              change: { type: 'object', description: '字段变更，如 {x:100,y:200}' },
              reason: { type: 'string', description: '变更理由（写入可核验报告）' }
            },
            required: ['target', 'change']
          }
        }
      },
      required: ['state', 'operations']
    },
    handler(args, ctx) {
      const tx = new Transaction(requireRealEda(ctx));
      const operations = (args.operations || []).map(op => ({
        ...op,
        // 真实模式：apply 调用稳定 API moveComponent；mock 下不执行
        apply: (eda) => eda.moveComponent(op.target, op.change.x, op.change.y)
      }));
      tx.begin(args.state);
      for (const op of operations) tx.modify(op);
      const preview = tx.dryRun();
      const txId = `tx_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      ctx.transactions.set(txId, tx);
      return result({ txId, preview, hint: '确认无误后调用 commit_change；否则 rollback_change' });
    }
  },

  {
    name: 'commit_change',
    description: '提交一个已预览的事务，生成含逐项 diff 与变更理由的可核验报告。真实模式下调用官方命令组提交；任一操作失败应改用 rollback_change 整体撤销。',
    inputSchema: {
      type: 'object',
      properties: {
        txId: { type: 'string', description: 'preview_change 返回的事务 id' },
        state: { type: 'array', description: '提交后的元件状态（Mock 下即变更后的内存状态）', items: { type: 'object' } }
      },
      required: ['txId']
    },
    handler(args, ctx) {
      const tx = getTx(ctx, args.txId);
      if (!tx) return result({ error: `事务不存在: ${args.txId}` }, { isError: true });
      const report = tx.commit(args.state || tx.snapshot);
      return result({ status: 'committed', report });
    }
  },

  {
    name: 'rollback_change',
    description: '整体回滚一个事务，恢复到预览前的快照，返回 discarded 操作数。真实模式下调用官方 rollbackCommandGroup。',
    inputSchema: {
      type: 'object',
      properties: { txId: { type: 'string', description: '事务 id' } },
      required: ['txId']
    },
    handler(args, ctx) {
      const tx = getTx(ctx, args.txId);
      if (!tx) return result({ error: `事务不存在: ${args.txId}` }, { isError: true });
      const report = tx.rollback();
      return result({ status: 'rolled_back', report });
    }
  },

  {
    name: 'verify_board',
    description: '核验板卡的量化指标：DRC 违规数、总线长、布通率、阻抗达标率，并对照验收阈值给出通过与否。Mock 模式用确定性模型生成指标（仅验证链路）；真实模式读取 PCB_Drc.check() 结果。',
    inputSchema: {
      type: 'object',
      properties: {
        baseline: { type: 'object', description: '基线指标 {drcViolations,totalLength,routeRate,impedancePassRate}' },
        optimized: { type: 'object', description: '优化后指标（缺省则按 costDropPct 用 Mock 生成）' },
        costDropPct: { type: 'number', description: '代价下降百分比，用于 Mock 生成优化指标', default: 35 },
        real: { type: 'boolean', description: 'true 表示强制真实 DRC 数据（需已注入 EDA 客户端）', default: false }
      },
      required: ['baseline']
    },
    handler(args, ctx) {
      if (args.real) {
        const eda = requireRealEda(ctx);
        if (!eda) return result({ error: '真实 DRC 需要注入非 mock 的 EDA 客户端（本地桌面客户端）', howto: '见 docs/MCP接入说明.md 真实模式章节' }, { isError: true });
        const drc = eda.drcCheck();
        return result({ mode: 'real', drc });
      }
      const optimized = args.optimized || mockVerify([], args.baseline, args.costDropPct ?? 35);
      const comparison = compareMetrics(args.baseline, optimized);
      return result({ mode: 'mock', comparison, verdict: verdict(comparison), disclaimer: 'Mock 数据仅验证链路，赛事实测须在本地运行后注入真实指标' });
    }
  },

  {
    name: 'repair_drc',
    description: 'DRC 违规自动修复：解析违规清单，用几何求解生成修复计划（推挤冲突元件），在事务内执行并复验违规数下降。解不开时跳过并给出理由，绝不留下半成品。',
    inputSchema: {
      type: 'object',
      properties: {
        violations: { type: 'array', description: 'checkDetailed 的违规清单', items: { type: 'object' } },
        components: { type: 'array', description: '元件列表（含几何 hw/hh 或 hwL/hwR/hhB/hhT）', items: { type: 'object' } },
        minGap: { type: 'number', description: '最小间距（mil）', default: 10 },
        maxShift: { type: 'number', description: '单次最大位移（mil）', default: 200 },
        failInject: { type: 'boolean', description: '测试用：注入失败以验证回滚', default: false }
      },
      required: ['violations', 'components']
    },
    handler(args, ctx) {
      const out = repairDrc({ ...args, eda: requireRealEda(ctx) });
      return result(out);
    }
  },

  {
    name: 'check_ampacity',
    description: '载流能力与线宽安全核算：按 IPC-2221 公式，按电流/温升/铜厚/层别反算最小线宽，检查走线细颈。也可单条查询某线宽的载流量。纯计算，不需要 EDA。',
    inputSchema: {
      type: 'object',
      properties: {
        traces: { type: 'array', description: '待检查走线 [{id,widthMil,currentA,layer,oz}]', items: { type: 'object' } },
        currentA: { type: 'number', description: '仅查询最小线宽时提供' },
        widthMil: { type: 'number', description: '仅查询载流量时提供' },
        oz: { type: 'number', default: 1 }, deltaT: { type: 'number', default: 10 }, layer: { type: 'string', enum: ['outer', 'inner'], default: 'outer' }
      }
    },
    handler(args) {
      if (args.currentA !== undefined) {
        return result({ mode: 'min-width', currentA: args.currentA, minWidthMil: Math.round(minWidthForCurrent(args.currentA, args) * 100) / 100 });
      }
      if (args.widthMil !== undefined) {
        return result({ mode: 'capacity', widthMil: args.widthMil, capacityA: Math.round(currentCapacity(args.widthMil, args) * 1000) / 1000 });
      }
      if (Array.isArray(args.traces)) {
        return result({ mode: 'check', report: checkTraces(args.traces) });
      }
      return result({ error: '需提供 traces / currentA / widthMil 之一' }, { isError: true });
    }
  },

  {
    name: 'verify_netlist',
    description: 'BOM 与网表一致性反向核验：解析 BOM 文本与网表文本，交叉比对位号、封装、网络连通性，检出缺失/多余/错连。用于拦截废板事故。',
    inputSchema: {
      type: 'object',
      properties: {
        bom: { type: 'string', description: 'BOM 文本（CSV）' },
        netlist: { type: 'string', description: '网表文本' },
        footprints: { type: 'object', description: '位号→封装映射（可选）' },
        expectedNets: { type: 'array', items: { type: 'string' } }
      },
      required: ['bom', 'netlist']
    },
    handler(args) {
      // 语义工具负责把「文本」解析成 verify() 需要的结构（Map/Set），
      // 调用方只需给出 BOM/网表原文，无需了解内部结构。
      try {
        const bom = args.bom instanceof Map ? args.bom : parseBom(args.bom);
        const netlist = (args.netlist && args.netlist.refs instanceof Set)
          ? args.netlist
          : parseNetlist(args.netlist);
        const footprints = args.footprints instanceof Map
          ? args.footprints
          : (args.footprints && typeof args.footprints === 'object'
            ? new Map(Object.entries(args.footprints)) : undefined);
        let expectedNets = args.expectedNets;
        if (typeof expectedNets === 'string') expectedNets = parseNetlist(expectedNets).nets;
        else if (Array.isArray(expectedNets)) expectedNets = new Map(expectedNets);
        else if (expectedNets && typeof expectedNets === 'object' && !(expectedNets instanceof Map)) {
          expectedNets = new Map(Object.entries(expectedNets).map(([k, v]) => [k, new Set(v)]));
        }
        return result(verifyNetlist({ bom, netlist, footprints, expectedNets }));
      } catch (e) {
        return result({ error: e.message, hint: 'BOM 需含表头（位号/Designator/Ref 列）；网表每行形如 NET: R1.1 C2.2' }, { isError: true });
      }
    }
  },

  {
    name: 'plan_designators',
    description: '位号排布规划：按预设策略（紧凑/标准/宽松/隐藏）或自定义偏移，计算每个元件位号的候选位置。这是「位号三关排布」的可配置版本。',
    inputSchema: {
      type: 'object',
      properties: {
        components: { type: 'array', description: '元件列表', items: { type: 'object' } },
        preset: { type: 'string', enum: ['compact', 'standard', 'spacious', 'hidden'], default: 'standard' },
        overrides: { type: 'object', description: '覆盖预设的自定义参数' },
        listOnly: { type: 'boolean', description: 'true 时只返回可用预设列表', default: false }
      }
    },
    handler(args) {
      if (args.listOnly) return result({ presets: listTemplates() });
      const tpl = resolveTemplate(args.preset || 'standard', args.overrides || {});
      const plan = planTemplate(args.components || [], tpl);
      return result({ preset: args.preset || 'standard', plan });
    }
  },

  {
    name: 'probe_api',
    description: '现场探测本机嘉立创 EDA 客户端的 API 签名（doc api 核验）。仅真实模式可用——不同客户端版本的签名可能与文档不符，写规则前必须先探测，避免盲写。',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: '要探测的 API 名，如 PCB_Document / PCB_PrimitiveComponent' }
      },
      required: ['query']
    },
    handler(args, ctx) {
      const eda = requireRealEda(ctx);
      if (!eda) return result({ error: 'API 探测需要本地桌面客户端（真实模式）', howto: '在本地运行 npm run probe' }, { isError: true });
      const out = eda.invoke(`return await eda.sys_Doc.getApiInfo(${JSON.stringify(args.query)});`);
      return result(out);
    }
  }
];

/** 导出工具集（供 createContext 使用）。 */
export const MCP_TOOLS = toolDefs;

/** 仅导出名字列表，便于测试与文档核对。 */
export const TOOL_NAMES = toolDefs.map(t => t.name);
