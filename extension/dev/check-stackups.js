/**
 * 校验：面板里内联的 JLC_STACKUPS 与 data/stackups.json 是否一致。
 *
 * 背景：iframe 面板必须单文件内联（内置扩展的 iframe 都是内联 script，不引外部 src），
 * 所以层叠数据在 data/stackups.json 与 iframe/index.html 里各有一份。
 * 本脚本用来防止两份漂移。
 *
 * 用法：node extension/dev/check-stackups.js
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");

const jsonPath = path.join(root, "data", "stackups.json");
const htmlPath = path.join(root, "iframe", "index.html");

const data = JSON.parse(fs.readFileSync(jsonPath, "utf8"));
const html = fs.readFileSync(htmlPath, "utf8");

// 从 HTML 里抠出 `var JLC_STACKUPS = [ ... ];` 的数组字面量
const marker = "var JLC_STACKUPS =";
const start = html.indexOf(marker);
if (start < 0) {
  console.error("✗ 面板里找不到 JLC_STACKUPS");
  process.exit(1);
}
const arrStart = html.indexOf("[", start);
let depth = 0;
let end = -1;
let inStr = false;
let quote = "";
for (let i = arrStart; i < html.length; i++) {
  const ch = html[i];
  const prev = html[i - 1];
  if (inStr) {
    if (ch === quote && prev !== "\\") inStr = false;
    continue;
  }
  if (ch === '"' || ch === "'") { inStr = true; quote = ch; continue; }
  if (ch === "[") depth++;
  else if (ch === "]") {
    depth--;
    if (depth === 0) { end = i; break; }
  }
}
if (end < 0) {
  console.error("✗ 面板里的 JLC_STACKUPS 数组未闭合");
  process.exit(1);
}

const literal = html.slice(arrStart, end + 1);
let embedded;
try {
  embedded = JSON.parse(literal.replace(/,\s*([\]}])/g, "$1"));
} catch (e) {
  // 允许 JS 字面量里有无引号 key 等，再兜底一次
  embedded = new Function("return " + literal)();
}

const problems = [];
const byId = new Map(embedded.map((s) => [s.id, s]));

if (embedded.length !== data.stackups.length) {
  problems.push(`数量不一致：JSON ${data.stackups.length} 条，面板 ${embedded.length} 条`);
}

for (const want of data.stackups) {
  const got = byId.get(want.id);
  if (!got) { problems.push(`面板缺少 ${want.id}`); continue; }
  for (const key of ["kind", "copperLayers", "finishedThicknessMm", "tolerance", "dk"]) {
    if (got[key] !== want[key]) problems.push(`${want.id}.${key}：JSON=${want[key]}，面板=${got[key]}`);
  }
  if (!Array.isArray(got.layers) || got.layers.length !== want.layers.length) {
    problems.push(`${want.id}.layers 层数不一致`);
    continue;
  }
  for (let i = 0; i < want.layers.length; i++) {
    const a = want.layers[i];
    const b = got.layers[i];
    if (a.kind !== b.kind) problems.push(`${want.id} 第 ${i} 层 kind：${a.kind} vs ${b.kind}`);
    if (Math.abs(a.mm - b.mm) > 1e-6) problems.push(`${want.id} 第 ${i} 层 mm：${a.mm} vs ${b.mm}`);
    if (a.label !== b.label) problems.push(`${want.id} 第 ${i} 层 label 不一致`);
  }
}

if (problems.length) {
  console.error("✗ 层叠数据不一致：");
  for (const p of problems) console.error("  -", p);
  process.exit(1);
}

console.log(`✓ 层叠数据一致：${data.stackups.length} 个结构，共 ${data.stackups.reduce((n, s) => n + s.layers.length, 0)} 层`);
for (const s of data.stackups) {
  const totalMm = s.layers.reduce((n, l) => n + l.mm, 0);
  console.log(`  ${s.id}  ${s.copperLayers} 层  成品 ${s.finishedThicknessMm}mm（叠层合计 ${totalMm.toFixed(3)}mm）  Er≈${s.dk}`);
}
