#!/usr/bin/env node
/**
 * 把 src/local-router.js 单向同步到扩展入口与面板内的 <<LOCAL_ROUTER>> 标记块。
 * 用法：node extension/dev/sync-router.js [--check]
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const src = path.join(root, 'src', 'local-router.js');
const targets = [
  path.join(root, 'extension', 'js', 'index.js'),
  path.join(root, 'extension', 'iframe', 'index.html')
];
const START = '  // <<LOCAL_ROUTER_START>>';
const END = '  // <<LOCAL_ROUTER_END>>';

function buildBlock() {
  const code = fs.readFileSync(src, 'utf8')
    .replace(/^export\s+/gm, '')
    .replace(/\r\n/g, '\n');
  const indented = code.split('\n').map((line) => (line ? '  ' + line : line)).join('\n');
  return START + '\n' + indented.trimEnd() + '\n' + END;
}

function replaceIn(file, block, check) {
  const text = fs.readFileSync(file, 'utf8');
  const a = text.indexOf(START);
  const b = text.indexOf(END);
  if (a < 0 || b < 0 || b < a) throw new Error(file + ': LOCAL_ROUTER 标记缺失');
  const next = text.slice(0, a) + block + text.slice(b + END.length);
  if (check) return next === text;
  fs.writeFileSync(file, next, 'utf8');
  return true;
}

const block = buildBlock();
const check = process.argv.includes('--check');
let ok = true;

// 全局排布器：同样单向同步，防止入口/面板/预览各自漂移
const placementSrc = path.join(root, 'src', 'placement.js');
const P_START = '  // <<PLACEMENT_START>>';
const P_END = '  // <<PLACEMENT_END>>';
function buildPlacementBlock() {
  const code = fs.readFileSync(placementSrc, 'utf8')
    .replace(/^export\s+/gm, '')
    .replace(/\r\n/g, '\n');
  const indented = code.split('\n').map((line) => (line ? '  ' + line : line)).join('\n');
  return P_START + '\n' + indented.trimEnd() + '\n' + P_END;
}
function replaceBlock(file, start, end, nextBlock, doCheck) {
  const text = fs.readFileSync(file, 'utf8');
  const a = text.indexOf(start);
  const b = text.indexOf(end);
  if (a < 0 || b < 0 || b < a) throw new Error(file + ': ' + start + ' 标记缺失');
  const next = text.slice(0, a) + nextBlock + text.slice(b + end.length);
  if (doCheck) return next === text;
  fs.writeFileSync(file, next, 'utf8');
  return true;
}

const pBlock = buildPlacementBlock();

// M5 地回流审查器：同样单向同步，保证入口/面板/预览/站点与 src/return-path.js 同源
const rpSrc = path.join(root, 'src', 'return-path.js');
const R_START = '  // <<RETURN_PATH_START>>';
const R_END = '  // <<RETURN_PATH_END>>';
function buildReturnPathBlock() {
  const code = fs.readFileSync(rpSrc, 'utf8')
    .replace(/^export\s+/gm, '')
    .replace(/\r\n/g, '\n');
  const indented = code.split('\n').map((line) => (line ? '  ' + line : line)).join('\n');
  return R_START + '\n' + indented.trimEnd() + '\n' + R_END;
}
const rBlock = buildReturnPathBlock();

for (const file of targets) {
  const sameRouter = replaceIn(file, block, check);
  const samePlace = replaceBlock(file, P_START, P_END, pBlock, check);
  const sameReturn = replaceBlock(file, R_START, R_END, rBlock, check);
  const same = sameRouter && samePlace && sameReturn;
  ok = ok && same;
  console.log((same ? '✓ ' : '✗ ') + path.relative(root, file));
}
if (check && !ok) process.exit(1);
console.log(check ? '本地布线器/全局排布器/地回流审查器与 src 一致' : '本地布线器/全局排布器/地回流审查器已同步到两端');
