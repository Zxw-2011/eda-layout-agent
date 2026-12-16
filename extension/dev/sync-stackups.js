/**
 * 把 data/stackups.json 单向同步进扩展的两个消费端：
 *   · js/index.js       —— 菜单弹窗用
 *   · iframe/index.html —— 面板用
 * 并重算 extension.json 里 files 的 md5。
 *
 * 为什么不用 fetch：扩展的 iframe 在安装时被塞进 IndexedDB，相对路径 fetch 不可靠；
 * 内置扩展的 iframe 也一律内联 script。所以数据复制两份，由本脚本保证不漂移。
 *
 * 用法：node extension/dev/sync-stackups.js [--check]
 *   --check  只校验不写盘（CI 用）
 */

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const checkOnly = process.argv.includes("--check");

const jsonPath = path.join(root, "data", "stackups.json");
const targets = [
  { file: path.join(root, "js", "index.js"), label: "菜单" },
  { file: path.join(root, "iframe", "index.html"), label: "面板" }
];

const START = "/* <<STACKUPS>> */";
const END = "/* <</STACKUPS>> */";

const data = JSON.parse(fs.readFileSync(jsonPath, "utf8"));

// 只保留运行时需要的字段，避免把 _readme 之类塞进产物
const slim = {
  dkTable: data.dkTable,
  copper: data.copper,
  stackups: data.stackups.map((s) => ({
    id: s.id,
    group: s.group,
    note: s.note,
    copperLayers: s.copperLayers,
    nominalMm: s.nominalMm,
    finishedMm: s.finishedMm,
    tolerance: s.tolerance,
    layers: s.layers.map((l) => {
      const out = { name: l.name, kind: l.kind, label: l.label, mm: l.mm };
      if (l.dk != null) out.dk = l.dk;
      return out;
    })
  }))
};

const literal = "var JLC_LIB = " + JSON.stringify(slim, null, 2).replace(/\n/g, "\n  ") + ";";

function inject(source, fileLabel) {
  const startAt = source.indexOf(START);
  const endAt = source.indexOf(END);
  if (startAt < 0 || endAt < 0 || endAt < startAt) {
    throw new Error(`${fileLabel} 缺少 <<STACKUPS>> 标记`);
  }
  const head = source.slice(0, startAt + START.length);
  const tail = source.slice(endAt);
  return head + "\n  " + literal + "\n  " + tail;
}

let drift = 0;
for (const t of targets) {
  const src = fs.readFileSync(t.file, "utf8");
  const next = inject(src, t.label);
  if (next === src) {
    console.log(`✓ ${t.label} 已是最新（${path.relative(root, t.file)}）`);
  } else if (checkOnly) {
    console.error(`✗ ${t.label} 与 JSON 不一致：${path.relative(root, t.file)}`);
    drift++;
  } else {
    fs.writeFileSync(t.file, next, "utf8");
    console.log(`↻ 已写入 ${path.relative(root, t.file)}`);
  }
}

// 同步 extension.json 的 md5
const extPath = path.join(root, "extension.json");
const ext = JSON.parse(fs.readFileSync(extPath, "utf8"));
const declared = Object.keys(ext.files || {});
let md5Changed = false;
for (const rel of declared) {
  const abs = path.join(root, rel.replace(/^\//, ""));
  if (!fs.existsSync(abs)) {
    console.warn(`! 声明了但文件不存在：${rel}`);
    continue;
  }
  // 行尾归一成 LF 再算 md5：Windows 工作区 CRLF 与 CI/仓库 LF 必须得到同一哈希
  const norm = fs.readFileSync(abs, "utf8").replace(/\r\n/g, "\n");
  const md5 = crypto.createHash("md5").update(Buffer.from(norm, "utf8")).digest("hex");
  if (ext.files[rel] !== md5) {
    if (checkOnly) {
      console.error(`✗ md5 过期：${rel}`);
      drift++;
    } else {
      ext.files[rel] = md5;
      md5Changed = true;
    }
  }
}
if (md5Changed) {
  fs.writeFileSync(extPath, JSON.stringify(ext, null, 4) + "\n", "utf8");
  console.log("↻ 已更新 extension.json 的 files md5");
} else {
  console.log("✓ extension.json md5 一致");
}

if (drift) {
  console.error(`共 ${drift} 处不一致`);
  process.exit(1);
}
console.log(`✓ 层压库同步完成：${slim.stackups.length} 个结构`);
