/**
 * 平台适配扩展测试（v1.3）：同厂去重、嘉立创 Agent 预埋、测试可行性判断。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PROVIDERS, providerById, scorableVendors, isTestable, buildRequest, extractContent
} from '../tools/providers.mjs';

test('新增预设存在且元数据完整', () => {
  for (const id of ['jlc-agent', 'dshqoder', 'qoder', 'trae', 'codex', 'antigravity']) {
    const p = providerById(id);
    assert.ok(p, `${id} 应存在`);
    assert.ok(p.vendor && p.name, `${id} 应有 vendor/name`);
  }
});

test('嘉立创 Agent：标记官方、待 12/20 开放、当前不可测', () => {
  const p = providerById('jlc-agent');
  assert.equal(p.official, true);
  assert.equal(p.pendingSince, '2026-12-20');
  assert.equal(isTestable(p), false, '未公布 base 时不可测');
});

test('同厂别名标注 sameVendorAs', () => {
  assert.equal(providerById('dshqoder').sameVendorAs, 'deepseek');
  assert.equal(providerById('qoder').sameVendorAs, 'qwen');
  assert.equal(providerById('trae').sameVendorAs, 'ark');
  assert.equal(providerById('codex').sameVendorAs, 'openai');
  assert.equal(providerById('antigravity').sameVendorAs, 'gemini');
});

test('scorableVendors：同厂归一，别名不新增厂商键', () => {
  const v = scorableVendors();
  assert.ok(v.has('深度求索'));
  assert.ok(v.get('深度求索').includes('deepseek'));
  assert.ok(v.get('深度求索').includes('dshqoder'), 'DSHQoder 归到深度求索');
  assert.ok(v.get('阿里云').includes('qoder'), 'Qoder 归到阿里云');
  assert.ok(v.get('字节跳动').includes('trae'), 'Trae 归到字节');
  assert.ok(v.has('嘉立创'), '嘉立创为独立厂商');
  // 同厂别名不应产生新键
  assert.ok(![...v.keys()].some(k => k === 'OpenAI Codex'));
});

test('scorableVendors：厂商数不等于 provider 数（去重生效）', () => {
  const vendors = scorableVendors();
  assert.ok(vendors.size < PROVIDERS.length, '去重后厂商数应小于预设数');
});

test('isTestable：有 base/model 的预设可测，空 base 别名不可测', () => {
  assert.equal(isTestable(providerById('codex')), true, 'Codex 有完整 base/model');
  assert.equal(isTestable(providerById('dshqoder')), false, 'DSHQoder 空 base 需用户填');
});

test('嘉立创 Agent：填好 base/model 后可测', () => {
  const p = providerById('jlc-agent');
  assert.equal(isTestable({ ...p, base: 'https://jlc.example/v1', model: 'jlc-agent-1' }), true);
});

test('别名平台组包：沿用主协议风格（openai/gemini）', () => {
  const codex = buildRequest(providerById('codex'), { system: 's', user: 'u', key: 'k' });
  assert.ok(codex.url.includes('/chat/completions'));
  assert.equal(codex.headers.Authorization, 'Bearer k');
  const anti = buildRequest(providerById('antigravity'), { system: 's', user: 'u', key: 'k' });
  assert.ok(anti.url.includes(':generateContent'));
});

test('extractContent：别名平台沿用协议提取', () => {
  assert.equal(extractContent(providerById('codex'), { choices: [{ message: { content: 'hi' } }] }), 'hi');
  assert.equal(extractContent(providerById('antigravity'), { candidates: [{ content: { parts: [{ text: 'yo' }] } }] }), 'yo');
});
