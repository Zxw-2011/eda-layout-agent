#!/usr/bin/env node
/**
 * 一键 benchmark 报告生成器
 *
 * 跑「规划 → 优化 → 复验」完整链路，生成验收表 B 节四项量化指标与逐项 diff。
 * 固定随机种子，任何机器跑同一工程得到同一结果——评审可复现核验。
 *
 * 用法：
 *   node tools/benchmark.mjs                            # Mock 基线工程
 *   node tools/benchmark.mjs --board my.board.json      # 自定义工程
 *   node tools/benchmark.mjs --metrics results.json     # 注入真实 EDA 实测指标
 *   node tools/benchmark.mjs --check                    # 验收不通过则退出码 1（CI 用）
 *
 * --metrics 文件格式（来自本地 EDA 的 PCB_Drc.check / 布线统计 / 阻抗报告）：
 *   { "drcViolations": 2, "totalLength": 3600, "routeRate": 98, "impedancePassRate": 100 }
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { planStackup, toConstraints } from '../src/planner.js';
import { optimize } from '../src/optimizer.js';
import { mockVerify, compareMetrics, verdict } from '../src/verifier.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));

const { values: argv } = parseArgs({
  options: {
    board: { type: 'string', default: 'tests/fixtures/board.sample.json' },
    metrics: { type: 'string', default: '' },
    out: { type: 'string', default: 'docs/benchmark-报告.md' },
    json: { type: 'string', default: 'reports/benchmark-results.json' },
    check: { type: 'boolean', default: false },
    version: { type: 'string', default: pkg.version }
  }
});

const boardPath = path.resolve(root, argv.board);
const board = JSON.parse(fs.readFileSync(boardPath, 'utf8'));
const plan = planStackup(board.spec);
const constraints = toConstraints(plan);
const result = optimize({
  components: board.components,
  nets: board.nets,
  constraints,
  seed: board.seed ?? 42,
  iterations: board.iterations ?? 1500
});
const costDropPct = result.history[0]
  ? (result.history[0] - result.cost) / result.history[0] * 100
  : 0;

const realMetrics = argv.metrics
  ? JSON.parse(fs.readFileSync(path.resolve(root, argv.metrics), 'utf8'))
  : null;
const optimized = realMetrics || mockVerify(result.components, board.baselineMetrics, costDropPct);
const comparison = compareMetrics(board.baselineMetrics, optimized);
const v = verdict(comparison);

const ROW = (name, m, suffix = '') => {
  const b = m.baseline, o = m.optimized;
  const imp = m.improvementPct != null ? `↓ ${m.improvementPct}%` : `↑ ${m.delta}${suffix}`;
  return `| ${name} | ${b}${suffix} | ${o}${suffix} | ${imp} |`;
};

const stamp = new Date().toISOString().replace('T', ' ').slice(0, 19);
const md = [
  `# Benchmark 报告`,
  '',
  `> 作品版本 \`${argv.version}\` ｜ 工程 \`${argv.board}\` ｜ 种子 ${result.seed} ｜ 生成 ${stamp}`,
  `> 数据来源：${realMetrics ? '**真实 EDA 实测**（--metrics 注入）' : 'Mock 确定性模型（沙箱/CI 验证链路，非赛事实测证据）'}`,
  '',
  '## B. 量化指标对比（基线 vs 优化后）',
  '',
  '| 指标 | 基线 | 优化后 | 改善 |',
  '|---|---|---|---|',
  ROW('DRC 违规数', comparison.drcViolations),
  ROW('总线长', comparison.totalLength, ' mil'),
  ROW('布通率', comparison.routeRate, ' %'),
  ROW('阻抗达标率', comparison.impedancePassRate, ' %'),
  '',
  '## 验收判定',
  '',
  '| 检查项 | 标准 | 实测 | 结果 |',
  '|---|---|---|---|',
  `| DRC 违规下降 | ≥ 50% | ${comparison.drcViolations.improvementPct}% | ${v.checks.drcDown ? '通过' : '未通过'} |`,
  `| 总线长下降 | ≥ 10% | ${comparison.totalLength.improvementPct}% | ${v.checks.lengthDown ? '通过' : '未通过'} |`,
  `| 布通率 | ≥ 95% | ${comparison.routeRate.optimized}% | ${v.checks.routeOk ? '通过' : '未通过'} |`,
  `| 阻抗达标率 | 100% | ${comparison.impedancePassRate.optimized}% | ${v.checks.impedanceOk ? '通过' : '未通过'} |`,
  '',
  `**结论：${v.passed ? '验收通过' : '验收未通过'}**`,
  '',
  '## 规划与优化明细',
  '',
  `- 叠层：${plan.layers} 层，对称=${plan.symmetric}，层序 ${plan.stack.join(' / ')}`,
  `- 层间介质：${plan.dielectricPerLayerMm} mm（${plan.dielectricPerLayerMil} mil）`,
  `- 网络类：${plan.netClasses.map(n => `${n.net} 目标${n.impedance}Ω 实测${n.achieved}Ω 误差${n.errorPct}% 线宽${n.width}mil`).join('；') || '无'}`,
  `- 优化代价：${result.history[0].toFixed(2)} → ${result.cost.toFixed(2)}（下降 ${costDropPct.toFixed(2)}%）`,
  `- 优化元件数：${result.components.length}`,
  '',
  '## 复现命令',
  '',
  '```bash',
  'npm install          # 本项目零运行时依赖，可跳过',
  `node tools/benchmark.mjs --board ${argv.board}`,
  'npm test             # 全部单元测试',
  '```',
  '',
  '> 真实 EDA 复验：在本地桌面客户端运行 `node src/index.js --board <path-to-.eprj3>`，',
  '> 将 DRC / 网表统计按 --metrics 文件格式存为 JSON，再执行 `node tools/benchmark.mjs --metrics <json>`。',
  '',
  '`#嘉立创EDA AI生态热身赛`',
  ''
].join('\n');

const outPath = path.resolve(root, argv.out);
const jsonPath = path.resolve(root, argv.json);
fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.mkdirSync(path.dirname(jsonPath), { recursive: true });
fs.writeFileSync(outPath, md, 'utf8');
fs.writeFileSync(jsonPath, JSON.stringify({
  version: argv.version, board: argv.board, seed: result.seed, real: !!realMetrics,
  timestamp: new Date().toISOString(), plan, optimization: { before: result.history[0], after: result.cost, costDropPct },
  comparison, verdict: v
}, null, 2), 'utf8');

console.log(`DRC违规 ${comparison.drcViolations.baseline} → ${comparison.drcViolations.optimized} (↓${comparison.drcViolations.improvementPct}%)`);
console.log(`总线长 ${comparison.totalLength.baseline} → ${comparison.totalLength.optimized} mil (↓${comparison.totalLength.improvementPct}%)`);
console.log(`布通率 ${comparison.routeRate.baseline} → ${comparison.routeRate.optimized}%`);
console.log(`阻抗达标率 ${comparison.impedancePassRate.baseline} → ${comparison.impedancePassRate.optimized}%`);
console.log(`结论：${v.passed ? '验收通过' : '验收未通过'}  报告: ${outPath}`);
if (argv.check && !v.passed) process.exit(1);
