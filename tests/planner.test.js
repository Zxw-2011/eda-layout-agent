import test from 'node:test';
import assert from 'node:assert/strict';
import { planStackup, solveWidth, microstripZ0, striplineZ0, isSymmetric } from '../src/planner.js';

test('planner: 阻抗反算误差 < 5%', () => {
  for (const nc of [
    { er: 4.5, h: 6, targetZ: 90, type: 'microstrip' },
    { er: 4.5, h: 10, targetZ: 50, type: 'stripline' }
  ]) {
    const w = solveWidth(nc);
    const fn = nc.type === 'stripline' ? striplineZ0 : microstripZ0;
    const z = fn({ ...nc, w });
    const err = Math.abs(z - nc.targetZ) / nc.targetZ;
    assert.ok(err < 0.05, `阻抗误差 ${(err * 100).toFixed(2)}% 应 < 5%`);
  }
});

test('planner: 叠层奇偶对称', () => {
  const plan = planStackup({ layers: 4, boardThickness: 1.6, er: 4.5, netClasses: [] });
  assert.equal(plan.layers, 4);
  assert.ok(isSymmetric(plan.stack), '叠层应镜像对称');
  assert.ok(plan.stack.includes('GND'), '应包含参考平面');
});

test('planner: 非法层数报错', () => {
  assert.throws(() => planStackup({ layers: 3, boardThickness: 1.6, er: 4.5 }), /偶数/);
});
