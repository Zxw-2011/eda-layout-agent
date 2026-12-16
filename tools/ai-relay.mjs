#!/usr/bin/env node
/**
 * AI 中转服务（零依赖，Node >= 18）
 *
 * 为什么需要它：
 *   1. 嘉立创 EDA 扩展里 `fetch` 被 pro-api 禁用，只能用 `eda.sys_ClientUrl.request`；
 *   2. 该接口受浏览器 CORS 约束，而多数大模型 API 不返回 Access-Control-Allow-Origin，
 *      浏览器直连会被拦；
 *   3. API Key 放在扩展里，截图、日志、分享都容易泄漏。
 *
 * 两种用法：
 *   A. 通用反代（推荐）：面板自己拼各家请求，把 URL/headers/body 交给 /proxy，relay 只做 CORS + 转发。
 *      —— 这样任何 OpenAI / Anthropic / Gemini / Ollama / 自建网关都能用，不用改 relay。
 *   B. 便捷转发：/ai/chat 走 OpenAI 兼容约定，key 存在 relay 端，扩展里不落 key。
 *
 * 用法：
 *   node tools/ai-relay.mjs                        # 通用反代模式，不需要任何 key
 *   node tools/ai-relay.mjs --key sk-xxx --base https://api.deepseek.com --model deepseek-chat
 *   node tools/ai-relay.mjs --mock                 # 离线演示：本地造一个方案，不请求外部
 *
 * 参数：--port 49620 | --host 127.0.0.1 | --base <url> | --model <name> | --key <sk-...>
 *       --timeout 120000 | --allow <host1,host2>   # 追加反代白名单
 *       反代默认只放行内置 AI 厂商与本地 Ollama；自定义/自建网关的 origin 用 --allow 添加
 *       （例：--allow api.example.com 或 --allow http://192.168.1.5:8000）。
 *
 * 接口：
 *   GET  /health                → { ok, mock, base, model, hasKey }
 *   POST /proxy                 → { status, body }  通用反代，body: { url, method, headers, body }
 *   POST /ai/chat               → { content, model, usage, ms }  OpenAI 兼容便捷通道
 *   POST /ai/models             → 透传 /models
 *   OPTIONS *                   → 204 + CORS
 */

import http from "node:http";
import { parseArgs } from "node:util";
import { PROVIDERS } from "./providers.mjs";

const { values: argv } = parseArgs({
  options: {
    port: { type: "string", default: "49620" },
    host: { type: "string", default: "127.0.0.1" },
    base: { type: "string", default: "https://api.deepseek.com" },
    model: { type: "string", default: "deepseek-chat" },
    key: { type: "string" },
    timeout: { type: "string", default: "120000" },
    allow: { type: "string", default: "" },
    mock: { type: "boolean", default: false }
  }
});

const PORT = Number(argv.port);
const HOST = argv.host;
const BASE = argv.base.replace(/\/+$/, "");
const MODEL = argv.model;
const KEY = argv.key || process.env.AI_API_KEY || "";
const TIMEOUT = Number(argv.timeout);
const MOCK = !!argv.mock;
const ALLOW = argv.allow ? argv.allow.split(",").map((s) => s.trim()).filter(Boolean) : [];

// 反代白名单：默认仅内置 AI 厂商 + 本地 Ollama；--allow 可追加 host 或完整 origin。
const ALLOWED_ORIGINS = new Map();
function allowOrigin(origin) {
  if (typeof origin === "string" && /^https?:\/\//.test(origin)) ALLOWED_ORIGINS.set(origin, origin);
}
for (const p of PROVIDERS) {
  if (!p.base) continue;
  try { allowOrigin(new URL(p.base).origin); } catch (e) { /* 忽略无效内置地址 */ }
}
allowOrigin("http://localhost:11434");
for (const entry of ALLOW) {
  const hasScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(entry);
  try {
    const u = new URL(hasScheme ? entry : "https://" + entry);
    if (!/^https?:$/.test(u.protocol)) continue;
    allowOrigin(u.origin);
    if (!hasScheme) allowOrigin(u.origin.replace(/^https:/, "http:"));
  } catch (e) { /* 忽略无效白名单项 */ }
}

/** 按 origin 在白名单里精确匹配，返回白名单中的原始值（不直接使用请求里的字符串） */
function matchAllowedOrigin(origin) {
  for (const allowed of ALLOWED_ORIGINS.keys()) {
    if (allowed === origin) return allowed;
  }
  return null;
}

/** 只回传异常消息文本，不序列化异常对象或堆栈 */
function safeErrorText(e) {
  if (e && typeof e.message === "string" && e.message) return e.message.slice(0, 400);
  return "未知错误";
}

/** 路径逐段重编码，阻断向白名单 origin 之外注入路径 */
function safePath(pathname) {
  const segs = String(pathname || "/").split("/").map(function (seg) {
    let raw = seg;
    try { raw = decodeURIComponent(seg); } catch (e) { /* 保留原段 */ }
    return encodeURIComponent(raw);
  });
  const out = segs.join("/");
  return out.charAt(0) === "/" ? out : "/" + out;
}

/** 查询串重新编码，键和值都走 encodeURIComponent */
function safeQuery(searchParams) {
  const pairs = [];
  for (const [k, v] of searchParams.entries()) {
    pairs.push(encodeURIComponent(k) + "=" + encodeURIComponent(v));
  }
  return pairs.length ? "?" + pairs.join("&") : "";
}

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Api-Key, Anthropic-Version, X-AI-Headers",
  "Access-Control-Max-Age": "86400"
};

function json(res, code, obj) {
  const body = Buffer.from(JSON.stringify(obj), "utf8");
  res.writeHead(code, { ...CORS, "Content-Type": "application/json; charset=utf-8", "Content-Length": body.length });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (c) => {
      size += c.length;
      if (size > 2_000_000) { reject(new Error("请求体超过 2MB")); req.destroy(); return; }
      chunks.push(c);
    });
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8");
      if (!raw) return resolve({});
      try { resolve(JSON.parse(raw)); } catch (e) { reject(new Error("请求体不是合法 JSON")); }
    });
    req.on("error", reject);
  });
}

async function timedFetch(url, init) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } catch (e) {
    if (e.name === "AbortError") throw new Error(`上游超过 ${TIMEOUT}ms 未响应`);
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

/** 通用反代：按面板给的 URL/headers/body 原样转发 */
async function proxy(payload) {
  let target;
  try { target = new URL(payload.url); } catch (e) { throw new Error("url 非法：" + String(payload.url).slice(0, 200)); }
  if (!/^https?:$/.test(target.protocol)) throw new Error("只允许 http/https");
  const origin = matchAllowedOrigin(target.origin);
  if (!origin) {
    throw new Error(`目标 ${target.origin} 不在白名单内；自定义端点请启动 relay 时用 --allow 添加`);
  }

  const method = (payload.method || "POST").toUpperCase();
  const headers = { ...(payload.headers || {}) };
  const init = { method, headers };
  if (payload.body != null) init.body = typeof payload.body === "string" ? payload.body : JSON.stringify(payload.body);

  // 只由白名单 origin + 重编码后的 path/query 拼目标 URL，不直接透传用户给的整条 URL
  const safeUrl = origin + safePath(target.pathname) + safeQuery(target.searchParams);
  const t0 = Date.now();
  const r = await timedFetch(safeUrl, init);
  const text = await r.text();
  return { status: r.status, ok: r.ok, body: text, ms: Date.now() - t0 };
}

/** OpenAI 兼容便捷通道 */
async function chat(messages, opts) {
  const body = {
    model: opts.model || MODEL,
    messages,
    temperature: opts.temperature ?? 0.2,
    max_tokens: opts.max_tokens ?? 1600,
    stream: false
  };
  if (opts.json) body.response_format = { type: "json_object" };

  const r = await timedFetch(`${BASE}/chat/completions`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${KEY}` },
    body: JSON.stringify(body)
  });
  const text = await r.text();
  if (!r.ok) throw new Error(`上游 ${r.status}: ${text.slice(0, 400)}`);
  const data = JSON.parse(text);
  return {
    content: data?.choices?.[0]?.message?.content ?? "",
    model: data.model || body.model,
    usage: data.usage || null
  };
}

/** 离线 mock：只按板框做栅格，验证链路；也提供"审核"语气的结果 */
function mockPlan(board) {
  const b = board?.board || {};
  const W = b.x1 && b.x0 ? b.x1 - b.x0 : 1600;
  const H = b.y1 && b.y0 ? b.y1 - b.y0 : 1000;
  const comps = (board?.components || []).filter((c) => !c.locked);
  const placements = [];
  let x = 40, y = 40, rowH = 0;
  for (const c of comps) {
    const w = c.hw * 2 + 30, h = c.hh * 2 + 30;
    if (x + w > W - 40) { x = 40; y += rowH + 30; rowH = 0; }
    placements.push({ designator: c.designator, x: Math.round(x + w / 2), y: Math.round(y + h / 2), rotation: 0, reason: "mock 栅格" });
    x += w;
    rowH = Math.max(rowH, h);
  }
  return { summary: `[mock] 栅格排布 ${placements.length} 个元件`, placements, risks: ["mock 不做电气优化"] };
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${HOST}:${PORT}`);

  if (req.method === "OPTIONS") { res.writeHead(204, CORS); res.end(); return; }

  if (req.method === "GET" && url.pathname === "/health") {
    return json(res, 200, { ok: true, mock: MOCK, base: MOCK ? "mock" : BASE, model: MODEL, hasKey: !!KEY, proxy: true, allow: [...ALLOWED_ORIGINS.keys()] });
  }

  // 通用反代
  if (req.method === "POST" && url.pathname === "/proxy") {
    try {
      const body = await readBody(req);
      if (!body.url) return json(res, 400, { error: "缺少 url" });
      const r = await proxy(body);
      return json(res, 200, r);
    } catch (e) {
      return json(res, 502, { error: safeErrorText(e) });
    }
  }

  if (req.method === "POST" && url.pathname === "/ai/chat") {
    const t0 = Date.now();
    try {
      const body = await readBody(req);
      if (!Array.isArray(body.messages) || !body.messages.length) return json(res, 400, { error: "messages 必须是非空数组" });
      const out = MOCK
        ? { content: JSON.stringify(mockPlan(body.board || {})), model: "mock", usage: null }
        : await chat(body.messages, body);
      return json(res, 200, { ...out, ms: Date.now() - t0 });
    } catch (e) {
      return json(res, 502, { error: safeErrorText(e) });
    }
  }

  if (req.method === "POST" && url.pathname === "/ai/models") {
    if (MOCK) return json(res, 200, { data: [{ id: "mock" }] });
    try {
      const r = await timedFetch(`${BASE}/models`, { headers: { Authorization: `Bearer ${KEY}` } });
      const t = await r.text();
      res.writeHead(r.status, { ...CORS, "Content-Type": "application/json; charset=utf-8" });
      res.end(t);
    } catch (e) {
      json(res, 502, { error: String((e && e.message) || e) });
    }
    return;
  }

  json(res, 404, { error: "unknown path" });
});

server.listen(PORT, HOST, () => {
  console.log(`AI relay 已启动：http://${HOST}:${PORT}`);
  console.log(`  通用反代 : POST /proxy（仅白名单 origin 内转发，面板自己拼请求）`);
  console.log(`  便捷通道 : POST /ai/chat（OpenAI 兼容，Key 放 relay 端）${KEY ? " · 已配置 Key" : " · 未配置 Key"}`);
  console.log(`  模式     : ${MOCK ? "离线 mock" : "转发到 " + BASE}`);
  console.log(`  健康检查 : http://${HOST}:${PORT}/health`);
});
