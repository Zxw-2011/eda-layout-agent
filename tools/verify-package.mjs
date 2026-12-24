#!/usr/bin/env node
/**
 * AI 评审核验包生成器（v1.3）
 *
 * 赛事评审机制：AI 评审对照立项目标、代码、测试记录及视频，逐项核验完成情况并说明依据。
 * 本工具自动生成"逐项 → 证据 → 结论"的可核验报告，降低核验成本、减少误判：
 *   1. 跑全量测试，抓 pass/fail 数字（真实输出，非空话）
 *   2. 扫描关键文件是否存在、导出函数是否齐全（对照立项目标）
 *   3. 读验收表/立项解析，逐项给出证据路径
 *   4. 产出 humans + machines 都能读的 Markdown + JSON
 *
 * 用法：node tools/verify-package.mjs [--out docs/核验报告.md] [--json reports/verify-package.json] [--skip-tests]
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const argv = (() => {
  const a = {};
  const args = process.argv.slice(2);
  for (let i = 0; i < args.length; i++) {
    if (args[i].startsWith('--')) {
      const k = args[i].slice(2);
      const v = (args[i + 1] && !args[i + 1].startsWith('--')) ? args[++i] : true;
      a[k] = v;
    }
  }
  return a;
})();

/** 跑测试，解析 pass/fail。 */
function runTests() {
  if (argv['skip-tests']) return { skipped: true, pass: null, fail: null, raw: '' };
  try {
    const out = execFileSync(process.execPath, ['--test', 'tests/*.test.js'], {
      cwd: root, encoding: 'utf8', maxBuffer: 20 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe']
    });
    return parseTestOutput(out);
  } catch (e) {
    const out = (e.stdout || '') + (e.stderr || '');
    return { ...parseTestOutput(out), error: String(e.message || e).slice(0, 200) };
  }
}

function parseTestOutput(out) {
  const pass = (out.match(/^# pass (\d+)/m) || [])[1];
  const fail = (out.match(/^# fail (\d+)/m) || [])[1];
  const tests = (out.match(/^# tests (\d+)/m) || [])[1];
  return {
    skipped: false,
    tests: tests ? Number(tests) : null,
    pass: pass ? Number(pass) : null,
    fail: fail ? Number(fail) : null,
    rawTail: out.split('\n').filter(l => /^# (tests|pass|fail|cancelled|skipped)/.test(l)).join('\n')
  };
}

/** 证据项：文件存在性 + 函数/标识齐全。 */
const CLAIMS = [
  {
    id: 'A1', goal: '叠层阻抗规划器输出合法层序',
    evidence: [
      { file: 'src/planner.js', contains: ['planStackup', 'microstripZ0', 'striplineZ0', 'cpwZ0', 'isSymmetric'] },
      { file: 'tests/planner.test.js', contains: ['test('] },
      { file: 'tests/cpw.test.js', contains: ['test('] }
    ],
    how: 'npm test -- --test-name-pattern=planner'
  },
  {
    id: 'A2', goal: '模拟退火布局优化收敛且可复现',
    evidence: [
      { file: 'src/optimizer.js', contains: ['optimize', 'makeRng', 'cost'] },
      { file: 'tests/optimizer.test.js', contains: ['test('] }
    ],
    how: 'npm test -- --test-name-pattern=optimizer'
  },
  {
    id: 'A3', goal: '事务失败整体回滚',
    evidence: [
      { file: 'src/transaction.js', contains: ['Transaction', 'rollback', 'dryRun'] },
      { file: 'tests/transaction.test.js', contains: ['test('] }
    ],
    how: 'npm test -- --test-name-pattern=transaction'
  },
  {
    id: 'A4', goal: 'DRC 客观验证',
    evidence: [
      { file: 'src/verifier.js', contains: ['compareMetrics', 'verdict'] },
      { file: 'docs/API签名核验.md', contains: ['PCB_Drc'] }
    ],
    how: '真实工程运行 PCB_Drc.check()（需本地 EDA）',
    localOnly: true
  },
  {
    id: 'A5', goal: '变更报告可核验',
    evidence: [
      { file: 'src/transaction.js', contains: ['report', 'reason'] },
      { file: 'src/drc-repair.js', contains: ['reason', 'violationType'] }
    ],
    how: '查看生成的 report.json'
  },
  {
    id: 'A6', goal: '共面波导阻抗求解',
    evidence: [{ file: 'tests/cpw.test.js', contains: ['ellipticK', 'cpw'] }],
    how: 'npm test -- --test-name-pattern=CPW'
  },
  {
    id: 'A7', goal: 'DRC 违规自动修复闭环',
    evidence: [
      { file: 'src/drc-repair.js', contains: ['repairDrc', 'planRepairs', 'SUPPORTED_TYPES'] },
      { file: 'tests/drc-repair.test.js', contains: ['test('] }
    ],
    how: 'npm test -- --test-name-pattern=drc'
  },
  {
    id: 'V1', goal: '高层语义 MCP 工具（立项承诺）',
    evidence: [
      { file: 'src/mcp-tools.js', contains: ['plan_stackup', 'compute_impedance', 'optimize_layout', 'commit_change', 'verify_board', 'probe_api'] },
      { file: 'bin/mcp-server.js', contains: ['stdio'] },
      { file: 'docs/MCP接入说明.md', contains: ['Claude', 'WorkBuddy'] }
    ],
    how: 'npm run mcp（stdio JSON-RPC）'
  },
  {
    id: 'V2', goal: '多模型兼容自动化（赛事明文加分）',
    evidence: [
      { file: 'tools/providers.mjs', contains: ['PROVIDERS', 'scorableVendors'] },
      { file: 'tools/compat-check.mjs', contains: ['callModel', 'runProvider'] }
    ],
    how: 'npm run compat:mock（离线自测，不计分）/ npm run compat（实测计分）'
  },
  {
    id: 'V3', goal: '可复现 benchmark 与 CI/Pages',
    evidence: [
      { file: 'tools/benchmark.mjs', contains: ['metrics'] },
      { file: '.github/workflows/ci.yml', contains: ['test'] },
      { file: '.github/workflows/pages.yml', contains: ['pages'] }
    ],
    how: 'npm run bench / npm run pages:build'
  },
  {
    id: 'V4', goal: 'v1.3 技术增量：精度/等长/拥堵/DRC扩展',
    evidence: [
      { file: 'src/planner.js', contains: ['thicknessCorrection', 'roughnessFactor', 'transmissionLineMetrics'] },
      { file: 'src/equal-length.js', contains: ['serpentine', 'planEqualLength'] },
      { file: 'src/optimizer.js', contains: ['flylineCrossings', 'boundingBoxOverlaps'] },
      { file: 'src/drc-repair.js', contains: ['pushInsideBoard', 'EDGE_TYPES'] }
    ],
    how: 'npm test -- --test-name-pattern="precision|equal-length|congestion|extended"'
  },
  {
    id: 'V5', goal: 'v0.9.3 增量：GND 交铺铜 + 地孔阵列 + 必要补线',
    evidence: [
      { file: 'extension/js/index.js', contains: ['isGroundNet', 'splitNetsByGround', 'routingPropCandidates', 'pourOutline', 'planGroundLayers', 'planGroundVias', 'ensureGroundInfrastructure'] },
      { file: 'extension/iframe/index.html', contains: ['gndSkip', 'gndViaPitch', 'btnGroundOnly', 'pcb_PrimitiveVia.create'] },
      { file: 'tests/extension.test.js', contains: ['地网识别', '地孔阵列'] },
      { file: 'docs/API签名核验.md', contains: ['pcb_PrimitiveVia.create', 'ignoreNets'] }
    ],
    how: 'npm test -- --test-name-pattern="地网|布线参数|铺铜轮廓|地平面层|地孔阵列"',
    localOnly: true
  },
  {
    id: 'V6', goal: 'v0.9.4 增量：分层布线走向可视化 + 布通率读数',
    evidence: [
      { file: 'extension/js/index.js', contains: ['arcPolyline', 'directionOf', 'summarizeRouting', 'routeRate', 'copperLayerLabel'] },
      { file: 'extension/iframe/index.html', contains: ['routeCard', 'routeMap', 'routeLayerPick', 'pcb_PrimitiveArc.getAll', 'updateRoutePanel'] },
      { file: 'tests/extension.test.js', contains: ['圆弧折线近似', '走向分类', '布线快照'] },
      { file: 'docs/API签名核验.md', contains: ['pcb_PrimitiveArc.getAll', 'getState_ArcAngle'] }
    ],
    how: 'npm test -- --test-name-pattern="层名映射|圆弧折线|走向分类|布通率|布线快照"',
    localOnly: true
  },
  {
    id: 'V7', goal: 'v0.9.6 增量：载流能力与线宽安全核算（IPC-2221B）',
    evidence: [
      { file: 'extension/js/index.js', contains: ['ampCapacity', 'ampMinWidth', 'parseNetCurrents', 'ampCheckTraces'] },
      { file: 'extension/iframe/index.html', contains: ['ampacityCard', 'ampCurrent', 'btnAmpCheck', 'readTraceWidths', 'IPC-2221B'] },
      { file: 'tests/extension.test.js', contains: ['载流：IPC-2221B', '载流：电流反算', '载流：走线细颈'] },
      { file: 'src/ampacity.js', contains: ['IPC-2221B', 'currentCapacity', 'minWidthForCurrent'] }
    ],
    how: 'npm test -- --test-name-pattern="载流"',
    localOnly: true
  },
  {
    id: 'V8', goal: 'v0.9.7 增量：BOM 与网表一致性反向核验',
    evidence: [
      { file: 'extension/js/index.js', contains: ['parseNetlist', 'parseBom', 'verifyNetlistBom', 'EXTRA_IN_BOM', 'MISSING_IN_BOM'] },
      { file: 'extension/iframe/index.html', contains: ['netlistCard', 'netlistText', 'bomText', 'btnNetlistVerify', 'btnNetlistFromEda'] },
      { file: 'tests/extension.test.js', contains: ['BOM/网表：解析网表', 'BOM/网表：交叉核验'] },
      { file: 'src/netlist-verify.js', contains: ['parseNetlist', 'parseBom', 'verify'] }
    ],
    how: 'npm test -- --test-name-pattern="BOM/网表"',
    localOnly: true
  },
  {
    id: 'V9', goal: 'v0.9.8 增量：位号排布批量模板',
    evidence: [
      { file: 'extension/js/index.js', contains: ['DES_TEMPLATES', 'resolveDesTemplate', 'ringStep', 'corners'] },
      { file: 'extension/iframe/index.html', contains: ['desTemplate', 'btnApplyTemplate', 'applyDesignatorTemplate', 'DES_TEMPLATES'] },
      { file: 'tests/extension.test.js', contains: ['位号模板：四预设', '位号模板：corners'] },
      { file: 'src/designator-templates.js', contains: ['PRESETS', 'resolveTemplate', 'ringOffsets'] }
    ],
    how: 'npm test -- --test-name-pattern="位号模板"',
    localOnly: true
  },
  {
    id: 'V10', goal: 'v0.9.9 增量：面板与入口算法契约防漂移',
    evidence: [
      { file: 'src/algorithm-core.js', contains: ['ampCapacityCore', 'ampMinWidthCore', 'makeRng', 'rectHit'] },
      { file: 'tests/algorithm-parity.test.js', contains: ['IDENTICAL', 'parity:', '逐字一致'] },
      { file: 'extension/js/index.js', contains: ['ampCapacity', 'ampMinWidth', 'resolveDesTemplate'] },
      { file: 'extension/iframe/index.html', contains: ['function ampCapacity', 'function ampMinWidth', 'function parseNetlist'] }
    ],
    how: 'npm test -- --test-name-pattern="parity"',
    localOnly: true
  },
  {
    id: 'V11', goal: 'v0.9.10 增量：高多层（10~48 层）参数化叠层与阻抗',
    evidence: [
      { file: 'src/highlayer-stackup.js', contains: ['buildStackup', 'CORE_MATERIAL_HI', 'S1000-2M', 'layerAdvisory'] },
      { file: 'tests/highlayer-stackup.test.js', contains: ['10~48 层对称叠层', '成品厚度守恒', '层数建议口径'] },
      { file: 'extension/iframe/index.html', contains: ['highLayerCard', 'hlLayers', 'buildHighLayer', 'highLayerAdvisory'] },
      { file: 'docs/踩坑与解决方案.md', contains: ['8.28 嘉立创阻抗计算神器的原理'] }
    ],
    how: 'npm test -- --test-name-pattern="高多层"',
    localOnly: true
  },
  {
    id: 'V12', goal: 'v0.9.11 增量：本地网格布线直连 API + AI 求解 + 布局避孔',
    evidence: [
      { file: 'src/local-router.js', contains: ['routeBoard', 'verifyRoutePlan', 'segmentHitsRect'] },
      { file: 'tests/local-router.test.js', contains: ['本地布线', 'autoRouting', '逐字同源'] },
      { file: 'extension/js/index.js', contains: ['applyLocalRouting', 'readRouteGeometry', 'pcb_PrimitiveLine.create', '0.6 * disp'] },
      { file: 'extension/iframe/index.html', contains: ['aiSolveStep', 'applyAiRoutes', 'AI_SOLVE_SYS', '本地网格布线'] },
      { file: 'docs/踩坑与解决方案.md', contains: ['8.29 本地网格布线'] }
    ],
    how: 'npm test -- --test-name-pattern="本地布线|布局代价"',
    localOnly: true
  },
  {
    id: 'V13', goal: 'v0.9.12 增量：全量清空布线 + 异网零重叠 + 分层规则 + 布局/DRC 预检',
    evidence: [
      { file: 'src/local-router.js', contains: ['segmentsIntersect', 'foreignVia', 'netLayerList', 'verifyRoutePlan'] },
      { file: 'tests/local-router.test.js', contains: ['指定网络层规则生效', '六网交叉仍不产生异网重叠', '全部旧导线和过孔', '丝印/元件占位重叠'] },
      { file: 'extension/js/index.js', contains: ['parseNetLayers', 'clearAllRouting', 'repairPlacement', 'placementDrcBad'] },
      { file: 'extension/iframe/index.html', contains: ['routeLayerRules', 'clearAllRouting', 'placementDrcBad', '网格 '] },
      { file: 'extension/dev/sync-router.js', contains: ['LOCAL_ROUTER_START', 'sync-router'] }
    ],
    how: 'npm test -- --test-name-pattern="本地布线|布局修复"',
    localOnly: true
  },
  {
    id: 'V14', goal: 'v0.9.13 修复：只跑本地无响应 / 旧线清空异常静默 / 布线失败误判达标',
    evidence: [
      { file: 'tests/local-router.test.js', contains: ['padExtent 必须同源存在', '写回全部在 try 内', '布线失败不判达标'] },
      { file: 'extension/iframe/index.html', contains: ['function padExtent', '!route.error &&'] },
      { file: 'extension/dev/preview.html', contains: ['function padExtent', '!route.error &&'] },
      { file: 'site/index.html', contains: ['function padExtent', '!route.error &&'] },
      { file: 'CHANGELOG.md', contains: ['0.9.13', '只跑本地'] }
    ],
    how: 'npm test -- --test-name-pattern="只跑本地|padExtent"',
    localOnly: true
  },
  {
    id: 'V15', goal: 'v0.9.14：全局排布 / 芯片占地禁布 / 固定元件与网络层勾选 / 只跑本地一次完成且进度不回退',
    evidence: [
      { file: 'src/placement.js', contains: ['placeAll', 'isChipComponent', 'chipKeepoutIssues', 'lockedIds'] },
      { file: 'tests/placement.test.js', contains: ['芯片占地内不得放任何其他元件', '勾选不动的元件保持原位', '四处排布器逐字同源', '不再自动复位布局', '改用勾选列表'] },
      { file: 'extension/iframe/index.html', contains: ['fixedCompList', 'routeNetList', 'globalPlace', 'applyLockPrefs', 'force: localOnly', '丝印/障碍重排'] },
      { file: 'src/local-router.js', contains: ['markSegment', 'usedViaTrackMask', 'usedTrackViaMask', 'isPadPoint', 'orderMode'] },
      { file: 'CHANGELOG.md', contains: ['0.9.14', '进度回退', '全局排布器'] }
    ],
    how: 'npm test -- --test-name-pattern="全局排布|只跑本地|四处排布器|勾选列表"',
    localOnly: true
  },
  {
    id: 'V15', goal: 'v0.9.15 修复：写回后刷新连接状态消除过孔邻段连接误报，连接器默认锁定并自动解固定件冲突', evidence: [
      { file: 'extension/iframe/index.html', contains: ['写回后逐条以原值 modify 一次', '连接器永远默认固定', '间距不足，临时放开'] },
      { file: 'extension/js/index.js', contains: ['写回后逐条以原值 modify 一次'] },
      { file: 'extension/dev/preview.html', contains: ['写回后逐条以原值 modify 一次', '连接器永远默认固定'] },
      { file: 'CHANGELOG.md', contains: ['0.9.15', '同网对象断开'] }
    ], how: 'npm test -- --test-name-pattern="本地布线|只跑本地|padExtent"', localOnly: true
  },
  {
    id: 'V16', goal: 'v0.9.16 修复：插件孔按 Hole 真实尺寸解析、GND 焊盘补孔、电源/地分类间距框架', evidence: [
      { file: 'tests/local-router.test.js', contains: ['插件孔尺寸修正与地焊盘补孔四处同源', '电源/地网分类间距只在显式传入时加严'] },
      { file: 'extension/iframe/index.html', contains: ['function holeExtent', 'OVAL 且宽是孔径量级', 'function planPadVias', 'gndPads: gndPads'] },
      { file: 'extension/js/index.js', contains: ['function holeExtent', 'function planPadVias', 'pads: allPads'] },
      { file: 'extension/dev/preview.html', contains: ['function holeExtent', 'function planPadVias'] },
      { file: 'src/local-router.js', contains: ['export function isPowerNetName', 'export function pairClearance', 'padClr'] },
      { file: 'CHANGELOG.md', contains: ['0.9.16', '插件孔', 'via-in-pad'] }
    ], how: 'npm test -- --test-name-pattern="插件孔|分类间距|padExtent"', localOnly: true
  },
  {
    id: 'V17', goal: 'v0.9.17 融合开源布线：引脚逃线/同网过孔复用/分档加严+失败网络救援', evidence: [
      { file: 'tests/local-router.test.js', contains: ['融合开源布线算法', 'segRectDist 精确判定'] },
      { file: 'src/local-router.js', contains: ['function escapeFor', 'ownViaCells = new Set()', 'same-net via reuse'] },
      { file: 'extension/iframe/index.html', contains: ['function routeWithRescue', 'escapeFor', 'powerClearance: 24, holeClearance: 28, escape: true'] },
      { file: 'extension/js/index.js', contains: ['function routeWithRescue', 'ownViaCells = new Set()'] },
      { file: 'extension/dev/preview.html', contains: ['function routeWithRescue', 'escapeFor'] },
      { file: 'CHANGELOG.md', contains: ['0.9.17', 'KiCadRoutingTools', '逃线'] }
    ], how: 'npm test -- --test-name-pattern="融合开源布线|segRectDist"', localOnly: true
  },
  {
    id: 'V18', goal: 'v0.9.18 45° 走线倒角、同网过孔孔距、大安装孔逃线加严、USB 连接器朝外与焊接操作间距', evidence: [
      { file: 'tests/local-router.test.js', contains: ['v0.9.18：45° 倒角把直角拐角改成 45° 斜线', 'v0.9.18：45° 倒角 / 同网过孔间距 / 大安装孔逃线四处同源'] },
      { file: 'tests/placement.test.js', contains: ['USB 连接器开口朝最近板边并贴边', 'placeAll 中连接器即使传了 lockedIds 也保持固定'] },
      { file: 'src/local-router.js', contains: ['function chamferPath', 'minViaPitch', 'ownViaPitch', 'existingVias', 'bigSpan'] },
      { file: 'src/placement.js', contains: ['export function planEdgeConnector', 'weldGap', 'if (c.connector) return true;'] },
      { file: 'extension/iframe/index.html', contains: ['orientEdgeConnectors', 'planEdgeConnector', 'existingVias: rMain.vias'] },
      { file: 'extension/js/index.js', contains: ['existingVias: rMain.vias', 'planEdgeConnector'] },
      { file: 'extension/dev/preview.html', contains: ['orientEdgeConnectors', 'chamferPath'] },
      { file: 'site/index.html', contains: ['orientEdgeConnectors', 'chamferPath'] },
      { file: 'CHANGELOG.md', contains: ['0.9.18', 'chamferPath', 'planEdgeConnector'] }
    ], how: 'npm test -- --test-name-pattern="v0.9.18"', localOnly: true
  },
  {
    id: 'V19', goal: 'v0.9.19 融合社区 M5 地回流判断（四层几何走廊采样、A/B/C 风险裁决、面板审查卡片）', evidence: [
      { file: 'tests/return-path.test.js', contains: ['M5 第1层', 'M5 走廊 5mil 采样', 'RETURN_PATH_BROKEN', 'RETURN_PATH_SPLIT', 'LONG_GND_RETURN_LOOP', 'A/B/C 风险裁决'] },
      { file: 'tests/extension.test.js', contains: ['M5 地回流审查：入口与 src/return-path.js 同源且可直接调用'] },
      { file: 'src/return-path.js', contains: ['export function chooseReference', 'export function segmentCopperRuns', 'export function checkReturnCorridors', 'export function returnRiskVerdict', 'export const LIMITATIONS'] },
      { file: 'extension/iframe/index.html', contains: ['returnPathCard', 'btnReturnAudit', 'async function collectReturnAuditInput', 'async function runReturnAudit', 'runReturnAudit()'] },
      { file: 'extension/js/index.js', contains: ['<<RETURN_PATH_START>>', 'auditReturnPaths: auditReturnPaths', 'chooseReference'] },
      { file: 'extension/dev/preview.html', contains: ['returnPathCard', 'function auditReturnPaths'] },
      { file: 'site/index.html', contains: ['returnPathCard', 'function auditReturnPaths'] },
      { file: 'CHANGELOG.md', contains: ['0.9.19', 'M5 地回流判断', 'RETURN_PATH_SPLIT'] }
    ], how: 'npm test -- --test-name-pattern="M5"', localOnly: true
  },
  {
    id: 'V20', goal: 'v0.9.20 过孔不压焊盘、消除尖角/毛刺、GND 先清空再重建、面板快捷栏精简', evidence: [
      { file: 'tests/local-router.test.js', contains: ['v0.9.20：过孔不压本网焊盘', 'v0.9.20：所有线段为 0/45/90°'] },
      { file: 'tests/extension.test.js', contains: ['v0.9.20：GND 先清空旧过孔'] },
      { file: 'src/local-router.js', contains: ['padViaKeep', 'function normalizeStubPath', 'function stubPoints', 'Math.hypot(x2 - x1, y2 - y1) < 1'] },
      { file: 'extension/iframe/index.html', contains: ['清空旧 GND 过孔', 'id="quickbar"', 'qBtnLocal', 'details class="subfold"', 'bypass: true'] },
      { file: 'extension/js/index.js', contains: ['清空旧 GND 过孔', 'bypass: true', 'c.x0 != null && c.x1 != null'] },
      { file: 'extension/dev/preview.html', contains: ['id="quickbar"', 'normalizeStubPath'] },
      { file: 'site/index.html', contains: ['id="quickbar"', 'normalizeStubPath'] },
      { file: 'CHANGELOG.md', contains: ['0.9.20', 'padViaKeep', 'normalizeStubPath'] }
    ], how: 'npm test -- --test-name-pattern="v0.9.20"', localOnly: true
  },
  {
    id: 'V21', goal: 'v0.9.21 视线拉直+MST稳健拓扑、GND 焊盘禁打孔+导线共地、面板按频率排序', evidence: [
      { file: 'tests/local-router.test.js', contains: ['v0.9.21：视线拉直'] },
      { file: 'tests/extension.test.js', contains: ['v0.9.21：GND 焊盘禁止打过孔'] },
      { file: 'src/local-router.js', contains: ['function simplifyPath', 'var mst = [];', 'Math.max(adx, ady) < 4', 'noHeuristic'] },
      { file: 'extension/iframe/index.html', contains: ['planGndTieTraces', 'GND 焊盘不打过孔', '#aiCard { order: 1;', '#highLayerCard { order: 11;'] },
      { file: 'extension/js/index.js', contains: ['planGndTieTraces', 'GND 焊盘不打过孔', 'opt.orphans.push'] },
      { file: 'extension/dev/preview.html', contains: ['planGndTieTraces', '#aiCard { order: 1;'] },
      { file: 'site/index.html', contains: ['planGndTieTraces', '#aiCard { order: 1;'] },
      { file: 'CHANGELOG.md', contains: ['0.9.21', 'planGndTieTraces', 'simplifyPath'] }
    ], how: 'npm test -- --test-name-pattern="v0.9.21"', localOnly: true
  }
];

function checkEvidence(e) {
  const fp = path.resolve(root, e.file);
  if (!fs.existsSync(fp)) return { file: e.file, ok: false, reason: '文件不存在' };
  const text = fs.readFileSync(fp, 'utf8');
  const missing = (e.contains || []).filter(s => !text.includes(s));
  return { file: e.file, ok: missing.length === 0, missing, reason: missing.length ? `缺少标识: ${missing.join(', ')}` : '齐全' };
}

function buildReport(tests) {
  const claims = CLAIMS.map(c => {
    const checks = c.evidence.map(checkEvidence);
    const codeOk = checks.every(x => x.ok);
    return {
      id: c.id, goal: c.goal, how: c.how, localOnly: !!c.localOnly,
      codeEvidence: checks, codeOk,
      verdict: c.localOnly ? '需本地验证' : (codeOk ? '代码证据齐全' : '代码证据缺失')
    };
  });
  const testOk = tests.fail === 0 && tests.pass > 0;
  const summary = {
    claims: claims.length,
    codeOk: claims.filter(c => c.codeOk).length,
    localOnly: claims.filter(c => c.localOnly).length,
    testsPass: tests.pass, testsFail: tests.fail,
    testsOk: testOk,
    generatedAt: new Date().toISOString()
  };
  return { summary, claims, testEvidence: tests };
}

function renderMarkdown(report) {
  const { summary, claims, testEvidence } = report;
  const lines = [
    '# AI 评审核验报告（自动生成）',
    '',
    `> 生成时间：${summary.generatedAt}`,
    `> 用途：对照立项目标逐项核验，附代码位置与测试输出。`,
    '',
    '## 总览',
    '',
    `| 项 | 值 |`,
    `|---|---|`,
    `| 核验项 | ${summary.claims} |`,
    `| 代码证据齐全 | ${summary.codeOk} |`,
    `| 需本地验证 | ${summary.localOnly} |`,
    `| 测试通过 | ${summary.testsPass ?? '未运行'} |`,
    `| 测试失败 | ${summary.testsFail ?? '未运行'} |`,
    '',
    '## 测试证据（真实输出）',
    '',
    testEvidence.skipped ? '> 本次跳过测试（--skip-tests）' : `\`\`\`\n${testEvidence.rawTail || '(未捕获到统计行)'}\n\`\`\``,
    '',
    '## 逐项核验',
    '',
    '| # | 目标 | 代码证据 | 核验方式 | 结论 |',
    '|---|---|---|---|---|'
  ];
  for (const c of claims) {
    const ev = c.codeEvidence.map(e => `${e.ok ? '✅' : '❌'} \`${e.file}\``).join(' ');
    lines.push(`| ${c.id} | ${c.goal} | ${ev} | ${c.how} | ${c.verdict} |`);
  }
  lines.push('', '## 现有限制（如实说明）', '',
    '- A4 DRC 客观验证需本地真实 `.eprj3` 工程，沙箱无 GUI。',
    '- 多模型兼容性仅实测通过的厂商计加分；`compat:mock` 为离线自测不计分。',
    '- 差分对/阻抗写回依赖本地 `doc api` 探针确认稳定签名。',
    '', '`#嘉立创EDA AI生态热身赛`', '');
  return lines.join('\n');
}

const tests = runTests();
const report = buildReport(tests);
const outPath = path.resolve(root, argv.out || 'docs/核验报告.md');
const jsonPath = path.resolve(root, argv.json || 'reports/verify-package.json');
fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.mkdirSync(path.dirname(jsonPath), { recursive: true });
fs.writeFileSync(outPath, renderMarkdown(report), 'utf8');
fs.writeFileSync(jsonPath, JSON.stringify(report, null, 2), 'utf8');
console.log(`核验报告: ${outPath}`);
console.log(`结构化结果: ${jsonPath}`);
console.log(`代码证据 ${report.summary.codeOk}/${report.summary.claims} 齐全；测试 ${report.summary.testsPass ?? '-'}/${report.summary.testsPass ?? '-'} 通过`);
if (report.summary.codeOk < report.summary.claims) process.exitCode = 1;
