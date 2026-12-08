/**
 * 校验层压库数据本身（代码副本一致性由 dev/sync-stackups.js --check 负责）。
 *
 * 逐条检查：
 *   1. 各层厚度合计 == finishedMm（±0.002mm，官方标称值有两位小数舍入）
 *   2. 铜层数与 kind=copper 的层数一致
 *   3. 每层介质都带 dk，且落在 FR4 合理区间
 *   4. 外层参考介质厚度 > 0 且 < 40mil（太厚就没法用微带控阻抗）
 *
 * 用法：node extension/dev/check-stackups.js
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const data = JSON.parse(fs.readFileSync(path.join(root, "data", "stackups.json"), "utf8"));

const MM2MIL = 39.370078740157;
const problems = [];
const warnings = [];
const ids = new Set();
const rows = [];

for (const s of data.stackups) {
  if (ids.has(s.id)) problems.push(`${s.id}：id 重复`);
  ids.add(s.id);

  const total = s.layers.reduce((n, l) => n + l.mm, 0);
  if (Math.abs(total - s.finishedMm) > 0.002) {
    problems.push(`${s.id}：层厚合计 ${total.toFixed(4)}mm 与 finishedMm ${s.finishedMm} 不符（差 ${(total - s.finishedMm).toFixed(4)}mm）`);
  }

  const copper = s.layers.filter((l) => l.kind === "copper").length;
  if (copper !== s.copperLayers) problems.push(`${s.id}：copperLayers=${s.copperLayers} 但铜层有 ${copper} 层`);

  for (const l of s.layers) {
    if (l.kind === "copper") continue;
    if (l.dk == null) problems.push(`${s.id}：${l.label} 缺 dk`);
    else if (l.dk < 3 || l.dk > 5.5) problems.push(`${s.id}：${l.label} 的 dk=${l.dk} 不在 FR4 合理区间`);
  }

  let seen = 0;
  let hMm = 0;
  for (const l of s.layers) {
    if (l.kind === "copper") { seen++; continue; }
    if (seen === 1) hMm += l.mm;
  }
  const hMil = hMm * MM2MIL;
  if (hMil <= 0) problems.push(`${s.id}：外层参考介质厚度为 0`);
  if (hMil > 40) warnings.push(`${s.id}：外层参考介质 ${hMil.toFixed(1)}mil 偏厚，50Ω 线宽会宽到不好布线`);

  rows.push({ id: s.id, layers: s.copperLayers, total, hMil, group: s.group });
}

if (warnings.length) {
  console.warn("△ 提醒（不影响校验通过）：");
  for (const w of warnings) console.warn("  -", w);
}

if (problems.length) {
  console.error("✗ 层压库数据有问题：");
  for (const p of problems) console.error("  -", p);
  process.exit(1);
}

console.log(`✓ 层压库数据自洽：${data.stackups.length} 个结构 / ${data.stackups.reduce((n, s) => n + s.layers.length, 0)} 层`);
const groups = {};
for (const s of data.stackups) groups[s.group] = (groups[s.group] || 0) + 1;
for (const g of Object.keys(groups)) console.log(`  ${g}：${groups[g]} 个`);
console.log("");
for (const r of rows) {
  console.log(`  ${r.id.padEnd(22)} ${r.layers}L  合计 ${r.total.toFixed(3)}mm  外层介质 ${r.hMil.toFixed(2)}mil`);
}
