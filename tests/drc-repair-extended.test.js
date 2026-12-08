/**
 * DRC 修复类型扩展测试（v1.3）
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { SUPPORTED_TYPES, EDGE_TYPES, parseViolation, pushInsideBoard, planRepairs, repairDrc } from '../src/drc-repair.js';

test('支持类型扩充：新增别名在集合内', () => {
  for (const t of ['pad_clearance', 'silk_overlap', 'courtyard_overlap', 'short_circuit', 'overlap']) {
    assert.ok(SUPPORTED_TYPES.has(t), `${t} 应支持`);
  }
});

test('parseViolation：宽容提取多样字段名', () => {
  const v = parseViolation({ rule: 'pad_clearance', primitiveId: 'U1', relatedId: 'R2' });
  assert.equal(v.type, 'pad_clearance');
  assert.equal(v.target, 'U1');
  assert.equal(v.other, 'R2');
});

test('pushInsideBoard：越界元件被推回板内', () => {
  const board = { x0: 0, y0: 0, x1: 1000, y1: 1000 };
  const c = { id: 'U1', x: -50, y: 500, hw: 10, hh: 10 };
  const next = pushInsideBoard(c, board, { margin: 15 });
  assert.ok(next, '应给出修正坐标');
  assert.ok(next.x >= 25, `x=${next.x} 应在板内`);
  assert.equal(next.y, 500);
});

test('pushInsideBoard：已在板内返回 null', () => {
  const board = { x0: 0, y0: 0, x1: 1000, y1: 1000 };
  const c = { id: 'U1', x: 500, y: 500, hw: 10, hh: 10 };
  assert.equal(pushInsideBoard(c, board, { margin: 15 }), null);
});

test('pushInsideBoard：板过小放不下返回 null', () => {
  const board = { x0: 0, y0: 0, x1: 10, y1: 10 };
  const c = { id: 'U1', x: 5, y: 5, hw: 20, hh: 20 };
  assert.equal(pushInsideBoard(c, board, { margin: 15 }), null);
});

test('planRepairs：单元件越界违规被修复（v1.3）', () => {
  const board = { x0: 0, y0: 0, x1: 1000, y1: 1000 };
  const comps = [{ id: 'U1', x: -20, y: 500, hw: 10, hh: 10 }];
  const violations = [{ type: 'edge_clearance', target: 'U1' }];
  const plan = planRepairs(violations, comps, { board, minGap: 10 });
  assert.equal(plan.operations.length, 1, '应产生一条回推操作');
  assert.ok(plan.operations[0].change.x >= 20);
  assert.ok(plan.operations[0].reason.includes('推回板内'));
});

test('planRepairs：越界但无板框时跳过并说明', () => {
  const comps = [{ id: 'U1', x: -20, y: 500, hw: 10, hh: 10 }];
  const violations = [{ type: 'edge_clearance', target: 'U1' }];
  const plan = planRepairs(violations, comps, {});
  assert.equal(plan.operations.length, 0);
  assert.ok(plan.skipped.some(s => s.reason.includes('板框')));
});

test('planRepairs：新增别名类型（pad_clearance）双元件分离仍生效', () => {
  const comps = [
    { id: 'A', x: 100, y: 100, hw: 10, hh: 10 },
    { id: 'B', x: 105, y: 100, hw: 10, hh: 10 }
  ];
  const violations = [{ type: 'pad_clearance', target: 'A', other: 'B' }];
  const plan = planRepairs(violations, comps, { minGap: 10 });
  assert.equal(plan.operations.length, 1);
});

test('repairDrc：透传 board 完成越界修复闭环', () => {
  const board = { x0: 0, y0: 0, x1: 1000, y1: 1000 };
  const comps = [{ id: 'U1', x: -20, y: 500, hw: 10, hh: 10 }];
  const violations = [{ type: 'edge_clearance', target: 'U1' }];
  const r = repairDrc({ violations, components: comps, board });
  assert.equal(r.ok, true);
  assert.equal(r.plan.operations.length, 1);
  assert.ok(r.afterComponents[0].x >= 20);
});
