#!/usr/bin/env node
/**
 * 生成 GitHub Pages 静态演示页。
 * 单一数据源：extension/dev/preview.html（真实面板 + mock 数据，完全自包含）。
 * 本脚本只做复制与轻量标注，避免维护两份页面导致漂移。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const src = path.join(root, 'extension', 'dev', 'preview.html');
const dstDir = path.join(root, 'site');
const dst = path.join(dstDir, 'index.html');

let html = fs.readFileSync(src, 'utf8');
const banner = `<!-- 在线演示页：由 extension/dev/preview.html 自动生成，数据为 mock，不代表真实 EDA 实测。 -->\n`;
if (!html.startsWith('<!-- 在线演示页')) html = banner + html;

fs.mkdirSync(dstDir, { recursive: true });
fs.writeFileSync(dst, html, 'utf8');
console.log(`已生成 ${path.relative(root, dst)}（${(Buffer.byteLength(html) / 1024).toFixed(1)} KB）`);
