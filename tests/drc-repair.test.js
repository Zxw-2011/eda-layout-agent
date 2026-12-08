import test from 'node:test';
import assert from 'node:assert/strict';
import {
  separate, overlaps, countGeometricConflicts, planRepairs, repairDrc, parseViolation
} from '../src/drc-repair.js';

const pair = () => [
  { id: 'R1', x: 100, y: 100, hw: 20, hh: 10 },
  { id: 'R2', x: 110, y: 100, hw: 20, hh: 10 }
];
const violation = (type = 'pad_overlap') => [
  { id: 'v1', type, target: 'R1', other: 'R2' }
];

test('drc: 几何分离求最小位移', () => {
  const [a, b] = pair();
  const next = separate(a, b, 5);
  // y 轴分离只需 25mil（10+10+5），比 x 轴 35mil 更省，故沿 y 移动
  assert.equal(next.x, 110);
  assert.equal(next.y, 125);
  assert.ok(!overlaps(a, { ...b, ...next }, 5));

  const [a2, b2] = [{ id: 'a', x: 0, y: 0, hw: 10, hh: 10 }, { id: 'b', x: 30, y: 0, hw: 10, hh: 10 }];
  assert.equal(separate(a2, b2, 5), null, '原本不冲突应返回 null');
});

test('drc: 修复闭环使违规数下降', () => {
  const components = pair();
  const r = repairDrc({ violations: violation(), components, minGap: 5 });
  assert.equal(r.ok, true);
  assert.equal(r.state, 'COMMITTED');
  assert.equal(r.before, 1);
  assert.equal(r.violationsAfter, 0);
  assert.equal(r.afterComponents[1].y, 125);
  assert.equal(r.plan.operations.length, 1);
  assert.ok(r.report.operations[0].reason.includes('pad_overlap'));
});

test('drc: 位移超上限时跳过而不改动', () => {
  const components = pair();
  const r = repairDrc({ violations: violation(), components, minGap: 5, maxShift: 2 });
  assert.equal(r.ok, true);
  assert.equal(r.state, 'NOOP');
  assert.equal(r.plan.operations.length, 0);
  assert.equal(r.plan.skipped.length, 1);
  assert.match(r.plan.skipped[0].reason, /超过上限/);
  assert.equal(r.afterComponents, undefined);
});

test('drc: 移动后会引入新冲突时跳过', () => {
  // 高元件：y 轴分离代价 65mil > x 轴 35mil，算法会沿 x 移到 145，正好撞上 R3
  const components = [
    { id: 'R1', x: 100, y: 100, hw: 20, hh: 30 },
    { id: 'R2', x: 110, y: 100, hw: 20, hh: 30 },
    { id: 'R3', x: 150, y: 100, hw: 20, hh: 30 }
  ];
  const plan = planRepairs(violation(), components, { minGap: 5 });
  assert.equal(plan.operations.length, 0);
  assert.match(plan.skipped[0].reason, /R3/);
});

test('drc: 锁定元件时移动可动的一方', () => {
  const components = [
    { id: 'R1', x: 100, y: 100, hw: 20, hh: 10, locked: true },
    { id: 'R2', x: 110, y: 100, hw: 20, hh: 10 }
  ];
  const plan = planRepairs(violation(), components, { minGap: 5 });
  assert.equal(plan.operations[0].target, 'R2');
});

test('drc: 注入失败时事务整体回滚', () => {
  const components = pair();
  const r = repairDrc({ violations: violation(), components, minGap: 5, failInject: true });
  assert.equal(r.ok, false);
  assert.equal(r.state, 'ROLLED_BACK');
  assert.match(r.error, /注入失败/);
  assert.equal(r.report.status, 'rolled_back');
  assert.equal(r.violationsAfter, r.violationsBefore);
});

test('drc: 不支持的违规类型只报告不强改', () => {
  const components = pair();
  const r = repairDrc({ violations: violation('unroutable_trace'), components });
  assert.equal(r.ok, true);
  assert.equal(r.state, 'NOOP');
  assert.equal(r.plan.skipped[0].reason, '不支持自动修复');
});

test('drc: 宽容解析 checkDetailed 字段', () => {
  const v = parseViolation({ rule: 'Pad Overlap', primitiveId: 'U1', otherId: 'C3' });
  assert.equal(v.type, 'pad overlap');
  assert.equal(v.target, 'U1');
  assert.equal(v.other, 'C3');
});
