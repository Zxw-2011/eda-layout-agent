/**
 * 生成 dev/preview.html：把 iframe/index.html 原样搬过来，只在 <body> 后塞一段 mock eda。
 *
 * 为什么生成而不是手写：面板改一次就得同步一次，手抄必然漂移。
 * 这样预览页永远等于真实面板 + 假数据。
 *
 * 用法：node extension/dev/make-preview.js
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");

const panelPath = path.join(root, "iframe", "index.html");
const mockPath = path.join(here, "mock-eda.js");
const outPath = path.join(here, "preview.html");

const panel = fs.readFileSync(panelPath, "utf8");
const mock = fs.readFileSync(mockPath, "utf8");

const anchor = "<body>";
const at = panel.indexOf(anchor);
if (at < 0) throw new Error("iframe/index.html 里找不到 <body>");

const banner =
  "<!-- 由 dev/make-preview.js 生成，请勿手改；改面板请改 iframe/index.html -->\n" +
  '<div style="position:fixed;right:10px;bottom:10px;z-index:99;font:11px/1.4 -apple-system,Segoe UI,sans-serif;' +
  'color:#8a5a1a;background:#fdf6ec;border:1px solid #eddfc6;border-radius:6px;padding:3px 7px">预览用 mock 数据</div>\n';

const merged =
  panel.slice(0, at + anchor.length) +
  "\n" + banner +
  "<script>\n" + mock + "\n</script>\n" +
  panel.slice(at + anchor.length);

fs.writeFileSync(outPath, merged, "utf8");
console.log(`✓ 已生成 ${path.relative(root, outPath)}（${(merged.length / 1024).toFixed(1)} KB）`);
