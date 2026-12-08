/**
 * 多模型适配共享模块（Node 侧）
 * 与 extension/iframe/index.html 的 PROVIDERS + callModel() 保持一致：
 * 4 种协议风格 openai / anthropic / gemini / ollama，11 个预设。
 *
 * 安全约定：密钥只从环境变量读取，绝不写入代码、报告或仓库。
 */

export const PROVIDERS = [
  { id: 'deepseek',    name: 'DeepSeek',            vendor: '深度求索', style: 'openai',    base: 'https://api.deepseek.com',                          path: '/chat/completions', model: 'deepseek-chat',          envKey: 'DEEPSEEK_API_KEY' },
  { id: 'openai',      name: 'OpenAI',              vendor: 'OpenAI',    style: 'openai',    base: 'https://api.openai.com/v1',                         path: '/chat/completions', model: 'gpt-4o-mini',             envKey: 'OPENAI_API_KEY' },
  { id: 'moonshot',    name: 'Moonshot Kimi',       vendor: '月之暗面',   style: 'openai',    base: 'https://api.moonshot.cn/v1',                        path: '/chat/completions', model: 'moonshot-v1-8k',          envKey: 'MOONSHOT_API_KEY' },
  { id: 'zhipu',       name: '智谱 GLM',            vendor: '智谱 AI',    style: 'openai',    base: 'https://open.bigmodel.cn/api/paas/v4',              path: '/chat/completions', model: 'glm-4-flash',             envKey: 'ZHIPU_API_KEY' },
  { id: 'qwen',        name: '通义千问（兼容模式）', vendor: '阿里云',     style: 'openai',    base: 'https://dashscope.aliyuncs.com/compatible-mode/v1', path: '/chat/completions', model: 'qwen-plus',               envKey: 'QWEN_API_KEY' },
  { id: 'siliconflow', name: '硅基流动',            vendor: '硅基流动',   style: 'openai',    base: 'https://api.siliconflow.cn/v1',                     path: '/chat/completions', model: 'Qwen/Qwen2.5-72B-Instruct', envKey: 'SILICONFLOW_API_KEY' },
  { id: 'ark',         name: '火山方舟',            vendor: '字节跳动',   style: 'openai',    base: 'https://ark.cn-beijing.volces.com/api/v3',          path: '/chat/completions', model: 'doubao-pro-32k',          envKey: 'ARK_API_KEY' },
  { id: 'anthropic',   name: 'Anthropic Claude',    vendor: 'Anthropic', style: 'anthropic', base: 'https://api.anthropic.com',                         path: '/v1/messages',   model: 'claude-3-5-sonnet-latest', envKey: 'ANTHROPIC_API_KEY' },
  { id: 'gemini',      name: 'Google Gemini',       vendor: 'Google',    style: 'gemini',    base: 'https://generativelanguage.googleapis.com/v1beta',  path: '',               model: 'gemini-1.5-flash',        envKey: 'GEMINI_API_KEY' },
  { id: 'ollama',      name: '本地 Ollama',         vendor: '本地',       style: 'ollama',    base: 'http://127.0.0.1:11434',                            path: '/api/chat',     model: 'qwen2.5:14b',             envKey: 'OLLAMA_API_KEY' },
  { id: 'custom',      name: '自定义（OpenAI 兼容）', vendor: '自定义',    style: 'openai',    base: '',                                                  path: '/chat/completions', model: '',                        envKey: 'CUSTOM_API_KEY' },

  // ── v1.3 新增：赛事活动页列出的 Agent 宿主形态 ──
  // ⚠️ 计数规则（赛事原文）：同一作品版本 + 同一组样例，只统计实测通过的厂商，同一家厂商只计一次。
  // 下列平台大多与已有厂商"同厂"，实测通过也只计该厂一次；列出仅为方便接入，不虚增厂商数。
  { id: 'jlc-agent',   name: '嘉立创自有 Agent',     vendor: '嘉立创',     style: 'openai',    base: '',                                                  path: '/chat/completions', model: '',                        envKey: 'JLC_AGENT_API_KEY', official: true, pendingSince: '2026-12-20', note: '官方预告 12/20 前开放；base/model 待官方公布后填；属独立厂商，实测通过可新计一家' },
  { id: 'dshqoder',    name: 'DSHQoder',             vendor: '深度求索',   style: 'openai',    base: '',                                                  path: '/chat/completions', model: 'deepseek-chat',           envKey: 'DEEPSEEK_API_KEY',  sameVendorAs: 'deepseek', note: '与 deepseek 同厂，只计一次' },
  { id: 'qoder',       name: 'Qoder',                vendor: '阿里云',     style: 'openai',    base: '',                                                  path: '/chat/completions', model: 'qwen-plus',               envKey: 'QWEN_API_KEY',       sameVendorAs: 'qwen', note: '与 qwen 同厂，只计一次' },
  { id: 'trae',        name: 'Trae',                 vendor: '字节跳动',   style: 'openai',    base: '',                                                  path: '/chat/completions', model: 'doubao-pro-32k',          envKey: 'ARK_API_KEY',        sameVendorAs: 'ark', note: '与火山方舟同厂（字节），只计一次' },
  { id: 'codex',       name: 'OpenAI Codex',         vendor: 'OpenAI',     style: 'openai',    base: 'https://api.openai.com/v1',                         path: '/chat/completions', model: 'gpt-4o-mini',             envKey: 'OPENAI_API_KEY',     sameVendorAs: 'openai', note: '与 openai 同厂，只计一次' },
  { id: 'antigravity', name: 'Google Antigravity',   vendor: 'Google',     style: 'gemini',    base: 'https://generativelanguage.googleapis.com/v1beta',  path: '',                    model: 'gemini-1.5-flash',        envKey: 'GEMINI_API_KEY',     sameVendorAs: 'gemini', note: '与 gemini 同厂（Google），只计一次' }
];

/**
 * 赛事计分视角的厂商去重列表：每个厂商只出现一次，返回可用于实测计分的厂商集合。
 * 嘉立创自有 Agent 作为独立厂商计入（若已实测通过）。
 */
export function scorableVendors() {
  const vendors = new Map();
  for (const p of PROVIDERS) {
    if (!p.vendor || p.vendor === '自定义' || p.vendor === '本地') continue;
    // 同厂别名：用 sameVendorAs 指向的主厂商归一
    const key = p.sameVendorAs ? (providerById(p.sameVendorAs)?.vendor || p.vendor) : p.vendor;
    if (!vendors.has(key)) vendors.set(key, []);
    vendors.get(key).push(p.id);
  }
  return vendors; // Map<vendor, providerId[]>
}

/** 判断某 provider 是否能在当前配置下实测（base/model 齐全且非待开放）。 */
export function isTestable(p, { env = process.env } = {}) {
  if (p.pendingSince && !p.base) return false;
  if (!p.base && p.id !== 'custom') return false; // 别名平台需用户填 base
  if (!p.model) return false;
  return true;
}

export function providerById(id) {
  return PROVIDERS.find(p => p.id === id) || null;
}

/** 组包：返回 {url, headers, body}，与面板 callModel 逐字对齐。 */
export function buildRequest(p, { system, user, key = '', base, model, headers = {} } = {}) {
  const b = (base ?? p.base).replace(/\/+$/, '');
  const m = model ?? p.model;
  if (!b) throw new Error(`${p.id}: 未配置 base`);
  if (!m) throw new Error(`${p.id}: 未配置 model`);

  let url, reqHeaders, body;
  if (p.style === 'openai') {
    url = b + (p.path || '/chat/completions');
    reqHeaders = { 'Content-Type': 'application/json', Authorization: `Bearer ${key}`, ...headers };
    body = {
      model: m,
      messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
      response_format: { type: 'json_object' }
    };
  } else if (p.style === 'anthropic') {
    url = b + (p.path || '/v1/messages');
    reqHeaders = { 'Content-Type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01', ...headers };
    body = {
      model: m,
      max_tokens: 4096, // Messages API 必填
      system,
      messages: [{ role: 'user', content: user }]
    };
  } else if (p.style === 'gemini') {
    url = `${b}/models/${encodeURIComponent(m)}:generateContent${key ? '?key=' + encodeURIComponent(key) : ''}`;
    reqHeaders = { 'Content-Type': 'application/json', ...headers };
    body = {
      systemInstruction: { parts: [{ text: system }] },
      contents: [{ role: 'user', parts: [{ text: user }] }],
      generationConfig: { responseMimeType: 'application/json' }
    };
  } else if (p.style === 'ollama') {
    url = b + (p.path || '/api/chat');
    reqHeaders = { 'Content-Type': 'application/json', ...headers };
    body = { model: m, stream: false, format: 'json', messages: [{ role: 'system', content: system }, { role: 'user', content: user }] };
  } else {
    throw new Error(`${p.id}: 未知协议风格 ${p.style}`);
  }
  return { url, headers: reqHeaders, body };
}

/** 从各家响应中提取文本内容。 */
export function extractContent(p, raw) {
  if (p.style === 'openai') return raw?.choices?.[0]?.message?.content || '';
  if (p.style === 'anthropic') return (raw?.content || []).map(c => c.text || '').join('');
  if (p.style === 'gemini') {
    const cand = (raw?.candidates || [])[0];
    return cand?.content?.parts?.map(x => x.text || '').join('') || '';
  }
  if (p.style === 'ollama') return raw?.message?.content || '';
  return '';
}

async function post(url, headers, body, timeout) {
  const res = await fetch(url, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeout)
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${text.slice(0, 200)}`);
  try { return JSON.parse(text); } catch { throw new Error(`返回不是 JSON: ${text.slice(0, 160)}`); }
}

/**
 * 调用一个模型，返回 {content, model, ms}。
 * 部分 OpenAI 兼容网关不认 response_format，去掉后重试一次（与面板一致）。
 */
export async function callModel(p, { system, user, key = '', base, model, headers = {}, timeout = 60000 } = {}) {
  const req = buildRequest(p, { system, user, key, base, model, headers });
  let raw;
  try {
    raw = await post(req.url, req.headers, req.body, timeout);
  } catch (err) {
    const msg = String(err?.message || err);
    if (p.style === 'openai' && req.body.response_format && /response_format|json_object|HTTP 4\d\d/i.test(msg)) {
      delete req.body.response_format;
      raw = await post(req.url, req.headers, req.body, timeout);
    } else throw err;
  }
  const content = extractContent(p, raw);
  if (!content) throw new Error(`模型没有返回内容（${p.style}）`);
  return { content, model: raw?.model || model || p.model, ms: 0 };
}
