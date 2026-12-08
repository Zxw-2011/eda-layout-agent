/**
 * MCP 高层语义工具测试。
 * 覆盖：协议握手、工具清单、JSON-RPC 错误码、12 工具调用契约、
 *       事务 preview→commit / rollback 流程、真实模式守卫。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createContext, handleMessage, handleLine,
  PROTOCOL_VERSION
} from '../src/mcp-server.js';
import { MCP_TOOLS, TOOL_NAMES, createToolContext } from '../src/mcp-tools.js';
import { EdaClient } from '../src/eda-client.js';

/** 构造一个测试上下文。real=false 表示 mock。 */
function ctx({ real = false } = {}) {
  const edaClient = real ? new EdaClient({ mock: false, session: 'test' }) : new EdaClient({ mock: true });
  const c = createContext({ tools: MCP_TOOLS });
  Object.assign(c, createToolContext({ edaClient }));
  return c;
}

function call(c, id, name, args = {}) {
  return handleMessage({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } }, c);
}
function payload(r) {
  return JSON.parse(r.result.content[0].text);
}

// ── 协议层 ──────────────────────────────────────────────

test('mcp: initialize 握手返回协议版本与能力', () => {
  const r = handleMessage({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }, ctx());
  assert.equal(r.result.protocolVersion, PROTOCOL_VERSION);
  assert.ok(r.result.capabilities.tools);
  assert.equal(r.result.serverInfo.name, 'eda-layout-agent');
});

test('mcp: tools/list 列出 12 个工具且含 JSON Schema', () => {
  const r = handleMessage({ jsonrpc: '2.0', id: 2, method: 'tools/list' }, ctx());
  assert.equal(r.result.tools.length, 12);
  for (const t of r.result.tools) {
    assert.ok(t.name && t.description, `${t.name} 缺 name/description`);
    assert.equal(t.inputSchema.type, 'object');
  }
});

test('mcp: 工具名集合与预期一致', () => {
  assert.deepEqual(new Set(TOOL_NAMES), new Set([
    'plan_stackup', 'compute_impedance', 'optimize_layout',
    'preview_change', 'commit_change', 'rollback_change',
    'verify_board', 'repair_drc', 'check_ampacity',
    'verify_netlist', 'plan_designators', 'probe_api'
  ]));
});

test('mcp: ping 与 notifications/initialized', () => {
  assert.deepEqual(handleMessage({ jsonrpc: '2.0', id: 3, method: 'ping' }, ctx()).result, {});
  assert.equal(handleMessage({ jsonrpc: '2.0', method: 'notifications/initialized' }, ctx()), null);
});

test('mcp: JSON-RPC 错误码正确', () => {
  assert.equal(handleMessage({ id: 1, method: 'ping' }, ctx()).error.code, -32600);
  assert.equal(handleMessage({ jsonrpc: '2.0', id: 2, method: 'no_such_method' }, ctx()).error.code, -32601);
  const bad = handleLine('not json', ctx());
  assert.equal(bad.error.code, -32700);
});

test('mcp: 未知工具返回 isError 而非协议错误', () => {
  const r = call(ctx(), 4, 'no_tool', {});
  assert.equal(r.result.isError, true);
  assert.match(r.result.content[0].text, /未知工具/);
});

// ── 语义工具：纯计算类 ──────────────────────────────────

test('mcp: plan_stackup 输出对称层序与约束', () => {
  const r = call(ctx(), 10, 'plan_stackup', {
    layers: 4, boardThickness: 1.6, er: 4.5,
    netClasses: [{ net: 'USB', targetZ: 90, type: 'microstrip' }]
  });
  const d = payload(r);
  assert.equal(d.plan.layers, 4);
  assert.equal(d.plan.symmetric, true);
  assert.ok(d.plan.netClasses[0].errorPct < 5);
  assert.equal(d.constraints.widthByNet.USB, d.plan.netClasses[0].width);
});

test('mcp: compute_impedance 求线宽与求阻抗两个方向', () => {
  const w = payload(call(ctx(), 11, 'compute_impedance', { er: 4.5, h: 12, targetZ: 50, type: 'microstrip' }));
  assert.equal(w.mode, 'solve-width');
  assert.ok(w.errorPct < 2);
  const z = payload(call(ctx(), 12, 'compute_impedance', { er: 4.5, h: 12, w: w.widthMil, type: 'microstrip' }));
  assert.equal(z.mode, 'compute-z0');
  assert.ok(Math.abs(z.z0 - 50) / 50 < 0.02);
});

test('mcp: optimize_layout 降本且可复现', () => {
  const comps = [
    { id: 'U1', x: 100, y: 100 }, { id: 'R1', x: 180, y: 100 },
    { id: 'C1', x: 100, y: 180 }, { id: 'R2', x: 180, y: 180 }
  ];
  const nets = [['U1', 'R1'], ['U1', 'C1'], ['R1', 'R2']];
  const a = payload(call(ctx(), 13, 'optimize_layout', { components: comps, nets, seed: 7, iterations: 200 }));
  const b = payload(call(ctx(), 14, 'optimize_layout', { components: comps, nets, seed: 7, iterations: 200 }));
  assert.equal(a.seed, 7);
  assert.deepEqual(a.components, b.components, '同种子结果必须一致');
  assert.ok(typeof a.finalCost === 'number');
});

test('mcp: check_ampacity 三种模式', () => {
  const mw = payload(call(ctx(), 15, 'check_ampacity', { currentA: 2, oz: 1, layer: 'outer' }));
  assert.equal(mw.mode, 'min-width');
  assert.ok(mw.minWidthMil > 20);
  const cap = payload(call(ctx(), 16, 'check_ampacity', { widthMil: 40, oz: 1 }));
  assert.equal(cap.mode, 'capacity');
  assert.ok(cap.capacityA > 0);
  const rep = payload(call(ctx(), 17, 'check_ampacity', {
    traces: [{ id: 'N1', widthMil: 8, currentA: 2, layer: 'outer', oz: 1 }]
  }));
  assert.equal(rep.mode, 'check');
});

test('mcp: verify_netlist 一致性核验', () => {
  const r = call(ctx(), 18, 'verify_netlist', {
    bom: 'Designator,Value,Footprint\nR1,10k,0402\nC1,100nF,0603',
    netlist: 'N1 : R1.1 C1.1\nN2 : R1.2 C1.2',
    footprints: { R1: '0402', C1: '0603' }
  });
  const d = payload(r);
  assert.ok(d && typeof d === 'object');
});

test('mcp: plan_designators 预设列表与规划', () => {
  const list = payload(call(ctx(), 19, 'plan_designators', { listOnly: true }));
  assert.ok(Array.isArray(list.presets) && list.presets.length >= 4);
  const plan = payload(call(ctx(), 20, 'plan_designators', {
    preset: 'standard', components: [{ id: 'R1', x: 100, y: 100, hh: 10, hw: 20 }]
  }));
  assert.equal(plan.preset, 'standard');
});

test('mcp: verify_board Mock 模式给出验收结论', () => {
  const r = call(ctx(), 21, 'verify_board', {
    baseline: { drcViolations: 12, totalLength: 4000, routeRate: 90, impedancePassRate: 80 },
    costDropPct: 40
  });
  const d = payload(r);
  assert.equal(d.mode, 'mock');
  assert.ok(d.comparison.drcViolations.improvementPct >= 0);
  assert.ok(typeof d.verdict.passed === 'boolean');
  assert.ok(d.disclaimer);
});

test('mcp: repair_drc 修复并复验', () => {
  const r = call(ctx(), 22, 'repair_drc', {
    violations: [{ type: 'component_clearance', a: 'R1', b: 'R2' }],
    components: [
      { id: 'R1', x: 100, y: 100, hw: 20, hh: 10 },
      { id: 'R2', x: 110, y: 100, hw: 20, hh: 10 }
    ],
    minGap: 10
  });
  const d = payload(r);
  assert.ok(d.ok === true || d.applied >= 0 || d.repaired >= 0);
});

// ── 事务流程 ────────────────────────────────────────────

test('mcp: preview_change → commit_change 产出可核验报告', () => {
  const c = ctx();
  const state = [{ id: 'R1', x: 100, y: 100, value: '10k' }];
  const ops = [{ target: 'R1', change: { x: 200, y: 120 }, reason: '缩短与 U1 的连线' }];
  const p = payload(call(c, 30, 'preview_change', { state, operations: ops }));
  assert.ok(p.txId);
  assert.equal(p.preview.mode, 'dry-run');
  assert.equal(p.preview.count, 1);
  assert.equal(p.preview.operations[0].reason, '缩短与 U1 的连线');
  // 确认落盘前状态未变（快照仍在）
  assert.equal(c.transactions.get(p.txId).snapshot[0].x, 100);

  const cm = payload(call(c, 31, 'commit_change', {
    txId: p.txId, state: [{ id: 'R1', x: 200, y: 120, value: '10k' }]
  }));
  assert.equal(cm.status, 'committed');
  assert.equal(cm.report.operations[0].reason, '缩短与 U1 的连线');
});

test('mcp: preview_change → rollback_change 恢复快照', () => {
  const c = ctx();
  const state = [{ id: 'R1', x: 100, y: 100 }];
  const p = payload(call(c, 32, 'preview_change', {
    state, operations: [{ target: 'R1', change: { x: 999 }, reason: '测试回滚' }]
  }));
  const rb = payload(call(c, 33, 'rollback_change', { txId: p.txId }));
  assert.equal(rb.status, 'rolled_back');
  assert.equal(rb.report.restored[0].x, 100);
  assert.equal(rb.report.operationsDiscarded, 1);
});

test('mcp: 事务 id 不存在时 isError', () => {
  const r = call(ctx(), 34, 'commit_change', { txId: 'tx_nope' });
  assert.equal(r.result.isError, true);
});

// ── 真实模式守卫 ────────────────────────────────────────

test('mcp: probe_api 在 mock 模式被守卫', () => {
  const r = call(ctx(), 40, 'probe_api', { query: 'PCB_Document' });
  assert.equal(r.result.isError, true);
  assert.match(payload(r).error, /桌面客户端/);
});

test('mcp: verify_board real=true 在 mock 模式被守卫', () => {
  const r = call(ctx(), 41, 'verify_board', { baseline: {}, real: true });
  assert.equal(r.result.isError, true);
  assert.match(payload(r).error, /EDA 客户端/);
});

test('mcp: 真实模式下 probe_api 走 eda.invoke', () => {
  // 用假客户端验证守卫通过且调用被转发（不真的启动 lceda-pro）
  const c = ctx();
  const fake = { mock: false, invoke: (code) => ({ ok: true, value: { code, signature: 'fake' } }) };
  c.edaClient = fake;
  const r = call(c, 42, 'probe_api', { query: 'PCB_Document' });
  const d = payload(r);
  assert.equal(d.ok, true);
  assert.match(d.value.code, /PCB_Document/);
});

test('mcp: 工具集数量与协议清单一致', () => {
  const tools = handleMessage({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, ctx()).result.tools;
  assert.equal(tools.length, MCP_TOOLS.length);
  assert.deepEqual(tools.map(t => t.name), TOOL_NAMES);
});
