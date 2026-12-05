/**
 * 主入口：规划 → 布局 → 事务 → 复验 端到端流程。
 * 用法：
 *   node src/index.js --mock --board tests/fixtures/board.sample.json
 *   node src/index.js --board <path-to-.eprj3> --session <id>
 */

import fs from 'node:fs';
import { planStackup, toConstraints } from './planner.js';
import { optimize } from './optimizer.js';
import { Transaction } from './transaction.js';
import { mockVerify, compareMetrics, verdict } from './verifier.js';
import { EdaClient } from './eda-client.js';

const args = process.argv.slice(2);
const mock = args.includes('--mock');
const boardIdx = args.indexOf('--board');
const boardPath = boardIdx >= 0 ? args[boardIdx + 1] : 'tests/fixtures/board.sample.json';
const sessIdx = args.indexOf('--session');
const session = sessIdx >= 0 ? args[sessIdx + 1] : null;

const board = JSON.parse(fs.readFileSync(boardPath, 'utf8'));
console.log(`== 叠层感知的布局-布线联合优化 Agent ==`);
console.log(`模式: ${mock ? 'MOCK' : 'REAL'} | 工程: ${boardPath}`);

// 1. A3 规划
const plan = planStackup(board.spec);
console.log(`\n[1] 叠层规划: ${plan.layers}层, 对称=${plan.symmetric}, 层序=${plan.stack.join('/')}`);
for (const nc of plan.netClasses) {
  console.log(`    ${nc.net}: 目标${nc.impedance}Ω 实际${nc.achieved}Ω 误差${nc.errorPct}% 线宽${nc.width}mil`);
}
const constraints = toConstraints(plan);

// 2. A1 布局优化
const result = optimize({
  components: board.components,
  nets: board.nets,
  constraints,
  seed: board.seed ?? 42,
  iterations: board.iterations ?? 1500
});
console.log(`\n[2] 布局优化: cost ${result.history[0].toFixed(0)} → ${result.cost.toFixed(0)} (种子=${result.seed})`);

// 3. 事务提交
const eda = new EdaClient({ mock, session });
const tx = new Transaction(eda);
const operations = result.components.map(c => ({ target: c.id, change: { x: c.x, y: c.y } }));
const txResult = tx.run(board.components, operations);
console.log(`\n[3] 事务: ${txResult.ok ? '提交成功' : '失败'} | 操作数=${txResult.report?.operations?.length ?? operations.length}`);
if (!txResult.ok) console.log(`    错误: ${txResult.error} | 状态: ${txResult.state}`);

// 4. 复验
const costDropPct = result.history[0] ? (result.history[0] - result.cost) / result.history[0] * 100 : 0;
const optimizedMetrics = mockVerify(result.components, board.baselineMetrics, costDropPct);
const comparison = compareMetrics(board.baselineMetrics, optimizedMetrics);
const v = verdict(comparison);
console.log(`\n[4] 复验对比:`);
console.log(`    DRC违规 ${comparison.drcViolations.baseline} → ${comparison.drcViolations.optimized} (↓${comparison.drcViolations.improvementPct}%)`);
console.log(`    总线长 ${comparison.totalLength.baseline} → ${comparison.totalLength.optimized} (↓${comparison.totalLength.improvementPct}%)`);
console.log(`    布通率 ${comparison.routeRate.baseline} → ${comparison.routeRate.optimized}`);
console.log(`    验收结论: ${v.passed ? '通过' : '未通过'} ${JSON.stringify(v.checks)}`);

// 5. 输出报告
const report = { plan, constraints, optimization: { cost: result.cost, seed: result.seed }, transaction: txResult.report, comparison, verdict: v };
const outPath = `report.${mock ? 'mock' : 'real'}.json`;
fs.writeFileSync(outPath, JSON.stringify(report, null, 2));
console.log(`\n报告已写入: ${outPath}`);
