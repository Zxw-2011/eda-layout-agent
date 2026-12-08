import test from 'node:test';
import assert from 'node:assert/strict';
import { ellipticK, cpwZ0, solveWidth, planStackup, z0For } from '../src/planner.js';

const close = (a, b, rel, msg) =>
  assert.ok(Math.abs(a - b) / Math.abs(b) < rel, `${msg}: ${a} vs ${b} 相对误差 > ${rel}`);

test('planner: 完全椭圆积分 AGM 精度', () => {
  close(ellipticK(0), Math.PI / 2, 1e-12, 'K(0)');
  close(ellipticK(0.9), 2.280549138, 1e-6, 'K(0.9)');
  close(ellipticK(0.5), 1.685750355, 1e-6, 'K(0.5)');
});

test('planner: 带地 CPW 厚基板退化为无带地 CPW', () => {
  // 背面地足够远时，导体背衬模型应收敛到同面地模型（k3 → k0）
  const p = { er: 4.5, h: 1e6, w: 10, s: 5 };
  const grounded = cpwZ0({ ...p, grounded: true });
  const ungrounded = cpwZ0({ ...p, grounded: false });
  close(grounded, ungrounded, 0.01, '厚基板带地/无带地 CPW');
});

test('planner: 带地 CPW 背面地靠近时阻抗下降', () => {
  const p = { er: 4.5, w: 10, s: 5 };
  const far = cpwZ0({ ...p, h: 500 });
  const near = cpwZ0({ ...p, h: 5 });
  assert.ok(near < far * 0.8, `背面地靠近应显著降低阻抗：${near} < ${far}*0.8`);
});

test('planner: 无带地 CPW 有效介电常数落在 1~er 之间', () => {
  // εeff∈(1,er) 等价于 Z0 落在两基准阻抗之间：Z0(er_eff=1) > Z0 > Z0(er_eff=er)
  const p = { h: 20, w: 10, s: 6, er: 4.5 };
  const k0 = 5 / 11;
  const k1 = Math.sinh(Math.PI * 5 / (2 * 20)) / Math.sinh(Math.PI * 11 / (2 * 20));
  const ratio = ellipticK(Math.sqrt(1 - k0 * k0)) / ellipticK(k0);
  const air = 30 * Math.PI * ratio;                 // εeff=1
  const substrate = air / Math.sqrt(4.5);           // εeff=er
  const z = cpwZ0({ ...p, grounded: false });
  assert.ok(z > substrate && z < air, `Z0=${z} 应介于 ${substrate.toFixed(1)} 与 ${air.toFixed(1)} 之间`);
});

test('planner: CPW 线宽反算误差 < 2%', () => {
  // 往返验证：先由已知线宽算阻抗，再反算线宽。
  // 固定缝隙比例下阻抗可达区间有限（如无带地 CPW 在 gapRatio=0.2 时最低约 56Ω），
  // 往返构造保证目标必然落在物理可达区间内，避免测试参数不可实现。
  for (const [type, gapRatio] of [['cpw', 0.2], ['cpwg', 0.3], ['cpw-ungrounded', 0.1]]) {
    const p = { er: 4.5, h: 12, gapRatio };
    const targetZ = z0For(type, { ...p, w: 8 });
    const w = solveWidth({ ...p, targetZ, type });
    close(w, 8, 0.02, `${type} 反算`);
  }
});

test('planner: 叠层规划支持 CPW 网络类', () => {
  const plan = planStackup({
    layers: 6, boardThickness: 1.6, er: 4.5,
    netClasses: [
      { net: 'RF_IN', targetZ: 50, type: 'cpwg', h: 12, gapRatio: 0.2 },
      { net: 'RF_OUT', targetZ: 50, type: 'cpw-ungrounded', h: 12, gapRatio: 0.1 }
    ]
  });
  assert.equal(plan.netClasses.length, 2);
  for (const nc of plan.netClasses) assert.ok(nc.errorPct < 2, `${nc.net} 误差 ${nc.errorPct}%`);
  assert.ok(plan.symmetric);
});
