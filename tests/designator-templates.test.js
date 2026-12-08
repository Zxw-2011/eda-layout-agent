import test from 'node:test';
import assert from 'node:assert/strict';
import { PRESETS, DIRECTIONS_8, DIRECTIONS_4, getTemplate, listTemplates, resolveTemplate, ringOffsets, planTemplate } from '../src/designator-templates.js';

test('templates: 四个预设齐全', () => {
  assert.deepEqual(listTemplates().sort(), ['compact', 'hidden', 'relaxed', 'standard']);
  for (const k of listTemplates()) assert.ok(PRESETS[k].label);
});

test('templates: standard 与 0.9.0 内置口径一致', () => {
  const t = getTemplate('standard');
  assert.equal(t.clearance, 12);
  assert.equal(t.padGap, 6);
  assert.equal(t.edge, 15);
  assert.deepEqual(t.directions, DIRECTIONS_8);
});

test('templates: getTemplate 返回深拷贝，改写不污染预设', () => {
  const a = getTemplate('standard');
  a.clearance = 999;
  assert.equal(getTemplate('standard').clearance, 12);
});

test('templates: resolveTemplate 覆盖项生效且校验', () => {
  const t = resolveTemplate('compact', { clearance: 20, directions: DIRECTIONS_4 });
  assert.equal(t.clearance, 20);
  assert.deepEqual(t.directions, DIRECTIONS_4);
  assert.throws(() => resolveTemplate('standard', { clearance: 'x' }));
  assert.throws(() => resolveTemplate('standard', { directions: ['bad-dir'] }));
  assert.throws(() => getTemplate('不存在的模板'));
});

test('templates: ringOffsets 三环递增，hidden 无候选', () => {
  const t = resolveTemplate('standard');
  const [r1, r2, r3] = ringOffsets(t, 30);
  assert.ok(r1 < r2 && r2 < r3);
  assert.equal(r1, 12);
  assert.equal(r2, 12 + 30 + 20);
  assert.deepEqual(ringOffsets(resolveTemplate('hidden'), 30), []);
});

test('templates: planTemplate 大件优先，隐藏模式不排布', () => {
  const comps = [
    { id: 'R1', hw: 20, hh: 10 },
    { id: 'U1', hw: 60, hh: 60, padL: 60, padR: 60, padB: 60, padT: 60 },
    { id: 'C1', hw: 15, hh: 15 }
  ];
  const plan = planTemplate(comps, resolveTemplate('standard'));
  assert.equal(plan[0].id, 'U1'); // 大件先占
  assert.equal(plan.length, 3);
  assert.deepEqual(planTemplate(comps, resolveTemplate('hidden')), []);
});
