#!/usr/bin/env node
/**
 * 多模型兼容性实测脚本
 *
 * 赛事规则：同一作品版本 + 同一组测试样例；实测通过的厂商数决定加分。
 * 本脚本把「实测证据」变成可复现产物：自动跑 3 个固定样例，逐条校验结果，
 * 生成验收表 C 节 Markdown + 机器可读 JSON。
 *
 * 用法：
 *   node tools/compat-check.mjs --mock                      # 离线自测（不联网，不计分）
 *   node tools/compat-check.mjs --only deepseek,anthropic   # 跑指定厂商
 *   node tools/compat-check.mjs --out docs/模型兼容性实测.md
 *
 * 密钥只从环境变量读取（DEEPSEEK_API_KEY / ANTHROPIC_API_KEY / ...），
 * 未配置的厂商标记为「未实测」，绝不写入报告。
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { PROVIDERS, providerById, callModel } from './providers.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));

const { values: argv } = parseArgs({
  options: {
    mock: { type: 'boolean', default: false },
    out: { type: 'string', default: 'docs/模型兼容性实测.md' },
    json: { type: 'string', default: 'reports/compat-results.json' },
    only: { type: 'string', default: '' },
    timeout: { type: 'string', default: '60000' },
    version: { type: 'string', default: pkg.version }
  }
});

const SYSTEM = '你是嘉立创 EDA 布局助手的判定模块。只输出 JSON，不要 Markdown 代码块，不要解释。';

/** 固定样例：同一作品版本、同一组输入，所有厂商一致。 */
const CASES = [
  {
    id: 'case1',
    name: '叠层阻抗规划',
    user: 'er=4.5，板厚1.6mm，4层板，微带线目标90Ω。输出 {"net":"USB_DP","type":"microstrip","targetZ":90,"achieved":<实测Ω>,"errorPct":<百分数>}。achieved 用微带线公式算，误差需<5%。',
    expect: 'JSON 含 net/type/targetZ/errorPct，且 errorPct < 5',
    check(obj) {
      return obj?.net === 'USB_DP' && typeof obj.achieved === 'number' &&
        typeof obj.errorPct === 'number' && obj.errorPct < 5;
    },
    mockAnswer: { net: 'USB_DP', type: 'microstrip', targetZ: 90, achieved: 89.6, errorPct: 0.44 }
  },
  {
    id: 'case2',
    name: 'DRC 修复决策',
    user: '元件R1中心(100,100)、R2中心(110,100)，半宽20mil、半高10mil，最小间距5mil，检测到pad_overlap。输出 {"mover":"R1或R2","x":<新x>,"y":<新y>,"reason":"..."} 给出修复位置。',
    expect: 'JSON 含 mover/x/y，且新位置与另一元件满足 5mil 间距',
    check(obj) {
      const mover = obj?.mover;
      const x = Number(obj?.x), y = Number(obj?.y);
      if (!['R1', 'R2'].includes(mover) || !Number.isFinite(x) || !Number.isFinite(y)) return false;
      const other = mover === 'R2' ? { x: 100, y: 100 } : { x: 110, y: 100 };
      return Math.abs(x - other.x) >= 45 || Math.abs(y - other.y) >= 25;
    },
    mockAnswer: { mover: 'R2', x: 110, y: 125, reason: '沿 y 轴分离 25mil，代价最小' }
  },
  {
    id: 'case3',
    name: '事务失败回滚',
    user: '一批3个修改，第3个引用了不存在的器件导致失败。输出 {"state":"<事务最终状态>","discarded":<丢弃操作数>,"restored":<是否恢复基线boolean>}。',
    expect: 'state=ROLLED_BACK，discarded=3，restored=true',
    check(obj) {
      return obj?.state === 'ROLLED_BACK' && Number(obj?.discarded) === 3 && obj?.restored === true;
    },
    mockAnswer: { state: 'ROLLED_BACK', discarded: 3, restored: true }
  }
];

function stripFence(text) {
  return String(text).trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
}

function parseJson(text) {
  const raw = stripFence(text);
  try { return JSON.parse(raw); } catch { /* 再试截取首尾花括号 */ }
  const a = raw.indexOf('{'), b = raw.lastIndexOf('}');
  if (a < 0 || b <= a) throw new Error('响应不是 JSON');
  return JSON.parse(raw.slice(a, b + 1));
}

async function runProvider(p, { mock, timeout }) {
  const key = process.env[p.envKey] || '';
  if (!mock && p.id !== 'ollama' && !key) {
    return { id: p.id, vendor: p.vendor, name: p.name, model: p.model, status: 'NOT_TESTED', reason: `未配置 ${p.envKey}`, cases: [] };
  }
  const results = [];
  for (const c of CASES) {
    if (mock) {
      results.push({ id: c.id, passed: c.check(c.mockAnswer), ms: 0 });
      continue;
    }
    const t0 = Date.now();
    try {
      const out = await callModel(p, { system: SYSTEM, user: c.user, key, timeout });
      // 报告只落本地可验证的结论（通过/失败），模型返回的文本与错误详情不写入产物
      const passed = c.check(parseJson(out.content)) === true;
      results.push({ id: c.id, passed, ms: Date.now() - t0 });
    } catch (e) {
      console.error(`[compat-check] ${p.id}/${c.id} 调用失败：`, e?.message || e);
      results.push({ id: c.id, passed: false, ms: Date.now() - t0, error: 'CALL_FAILED' });
    }
  }
  const passed = results.every(r => r.passed);
  return {
    id: p.id, vendor: p.vendor, name: p.name, model: p.model,
    status: passed ? 'PASS' : 'FAIL', keyConfigured: !!key, cases: results
  };
}

function renderMarkdown(results, { mock, version }) {
  const stamp = new Date().toISOString().replace('T', ' ').slice(0, 19);
  const lines = [
    '## C. 模型兼容性（实测通过才计）',
    '',
    `> 作品版本 \`${version}\` ｜ 测试样例 case1-3（同一组输入）｜ 生成 ${stamp}`,
    mock
      ? '> ⚠️ **离线自测模式**：结果由本地桩生成，仅验证脚本链路，**不计入赛事加分**。真实实测请勿加 `--mock`。'
      : '> 未配置密钥的厂商标记为「未实测」；仅 `通过=☑` 计入赛事加分，每家只计一次。',
    '',
    '| 厂商 | 模型名称 | 版本 | 运行命令 | 样例 | 预期结果 | 通过 |',
    '|---|---|---|---|---|---|---|'
  ];
  for (const r of results) {
    const cmd = `node tools/compat-check.mjs --only ${r.id}`;
    const pass = mock ? '（mock）' : r.status === 'PASS' ? '☑' : r.status === 'NOT_TESTED' ? '未实测' : '☐';
    const detail = r.cases.map(c => `${c.id}:${c.passed ? '✓' : '✗'}`).join(' ');
    lines.push(`| ${r.vendor} | ${r.name} | ${r.model} | \`${cmd}\` | ${detail || 'case1-3'} | 3/3 全绿 | ${pass} |`);
  }
  const vendors = new Set(results.filter(r => r.status === 'PASS').map(r => r.vendor));
  lines.push('', `实测通过厂商数：**${vendors.size}**（${[...vendors].join('、') || '无'}）`, '',
    '`#嘉立创EDA AI生态热身赛`', '');
  return lines.join('\n');
}

const only = argv.only ? argv.only.split(',').map(s => s.trim()).filter(Boolean) : null;
const selected = only ? only.map(providerById).filter(Boolean) : PROVIDERS;
if (!selected.length) { console.error('没有选中的厂商'); process.exit(1); }

const results = [];
for (const p of selected) {
  const r = await runProvider(p, { mock: argv.mock, timeout: Number(argv.timeout) });
  results.push(r);
  const tag = argv.mock ? 'MOCK' : r.status;
  console.log(`${p.id.padEnd(12)} ${tag.padEnd(12)} ${r.cases.map(c => c.passed ? '✓' : '✗').join('')}`);
}

const md = renderMarkdown(results, { mock: argv.mock, version: argv.version });
const outPath = path.resolve(root, argv.out);
const jsonPath = path.resolve(root, argv.json);
fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.mkdirSync(path.dirname(jsonPath), { recursive: true });
fs.writeFileSync(outPath, md, 'utf8');
fs.writeFileSync(jsonPath, JSON.stringify({ version: argv.version, mock: argv.mock, timestamp: new Date().toISOString(), results }, null, 2), 'utf8');
console.log(`\n报告: ${outPath}\n结果: ${jsonPath}`);
