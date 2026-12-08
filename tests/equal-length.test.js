/**
 * 等长线蛇形规划器测试（v1.3）
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { polylineLength, serpentine, planEqualLength, equalLengthReport } from '../src/equal-length.js';

test('折线长度：直线与直角折线', () => {
  assert.equal(polylineLength([{ x: 0, y: 0 }, { x: 100, y: 0 }]), 100);
  assert.equal(polylineLength([{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 50 }]), 150);
});

test('serpentine：无需补偿时直接返回两点', () => {
  const r = serpentine({ start: { x: 0, y: 0 }, end: { x: 100, y: 0 }, targetLength: 100 });
  assert.equal(r.added, 0);
  assert.equal(r.turns, 0);
  assert.equal(r.feasible, true);
  assert.equal(r.points.length, 2);
});

test('serpentine：凸回增加长度且可行', () => {
  const r = serpentine({ start: { x: 0, y: 0 }, end: { x: 100, y: 0 }, amp: 20, pitch: 10, targetLength: 200, maxTurns: 40 });
  assert.ok(r.added > 0, '应增加长度');
  assert.ok(r.turns > 0, '应有凸回');
  assert.ok(r.feasible, '40 凸回应能补到 200mil');
  assert.equal(r.length, polylineLength(r.points));
});

test('serpentine：maxTurns 限制时如实报告不可行', () => {
  const r = serpentine({ start: { x: 0, y: 0 }, end: { x: 100, y: 0 }, amp: 5, pitch: 10, targetLength: 1000, maxTurns: 2 });
  assert.equal(r.turns, 2);
  assert.equal(r.feasible, false);
});

test('serpentine：负向走廊（end 在 start 左侧）', () => {
  const r = serpentine({ start: { x: 100, y: 0 }, end: { x: 0, y: 0 }, amp: 15, pitch: 10, targetLength: 150 });
  assert.ok(r.added > 0);
  assert.ok(r.feasible);
});

test('planEqualLength：以最长线为基准，短线补足', () => {
  const nets = [
    { id: 'D0', points: [{ x: 0, y: 0 }, { x: 100, y: 0 }] },
    { id: 'D1', points: [{ x: 0, y: 10 }, { x: 60, y: 10 }] },
    { id: 'D2', points: [{ x: 0, y: 20 }, { x: 80, y: 20 }] }
  ];
  const plan = planEqualLength(nets, { amp: 20, pitch: 10, tolerance: 5, maxTurns: 40 });
  assert.equal(plan.target, 100);
  assert.equal(plan.results[0].added, 0, '最长线不动');
  assert.ok(plan.results[1].added > 0, 'D1 应补长');
  assert.ok(plan.results[2].added > 0, 'D2 应补长');
  assert.equal(plan.allWithin, true);
  assert.ok(plan.maxDeviation <= 5);
});

test('planEqualLength：容差内不补', () => {
  const nets = [
    { id: 'A', points: [{ x: 0, y: 0 }, { x: 100, y: 0 }] },
    { id: 'B', points: [{ x: 0, y: 10 }, { x: 97, y: 10 }] }
  ];
  const plan = planEqualLength(nets, { tolerance: 5 });
  assert.equal(plan.results[1].added, 0);
  assert.ok(plan.allWithin);
});

test('planEqualLength：缺走廊时如实标记不可行', () => {
  const nets = [
    { id: 'A', points: [{ x: 0, y: 0 }, { x: 100, y: 0 }] },
    { id: 'B', points: [] }
  ];
  const plan = planEqualLength(nets, { tolerance: 5 });
  assert.equal(plan.results[1].feasible, false);
  assert.equal(plan.allWithin, false);
});

test('equalLengthReport：含目标、结论与逐网络表格', () => {
  const nets = [
    { id: 'D0', points: [{ x: 0, y: 0 }, { x: 100, y: 0 }] },
    { id: 'D1', points: [{ x: 0, y: 10 }, { x: 60, y: 10 }] }
  ];
  const plan = planEqualLength(nets, { amp: 20, pitch: 10, tolerance: 5 });
  const report = equalLengthReport(plan);
  assert.ok(report.includes('等长线规划报告'));
  assert.ok(report.includes('目标长度'));
  assert.ok(report.includes('D0'));
  assert.ok(report.includes('D1'));
  assert.ok(report.includes('全部网络在容差内'));
});

test('空输入返回空计划', () => {
  const plan = planEqualLength([]);
  assert.equal(plan.target, 0);
  assert.equal(plan.allWithin, true);
});
