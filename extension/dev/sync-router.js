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
for (const file of targets) {
  const same = replaceIn(file, block, check);
  ok = ok && same;
  console.log((same ? '✓ ' : '✗ ') + path.relative(root, file));
}
if (check && !ok) process.exit(1);
console.log(check ? '本地布线器与 src 一致' : '本地布线器已同步到两端');
