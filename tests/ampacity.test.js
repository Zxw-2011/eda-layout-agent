import test from 'node:test';
import assert from 'node:assert/strict';
import { currentCapacity, minWidthForCurrent, checkTraces, copperMil, OZ_TO_MIL } from '../src/ampacity.js';

function close(a, b, rel = 1e-9) {
  assert.ok(Math.abs(a - b) <= rel * Math.max(1, Math.abs(b)), `${a} 与 ${b} 不接近`);
}

test('ampacity: 铜厚换算 1oz ≈ 1.378mil', () => {
  close(copperMil(1), 1.378);
  close(copperMil(2), 2 * OZ_TO_MIL);
});

test('ampacity: IPC-2221 公式正算与工程经验一致', () => {
  // 10℃ 温升、外层 1oz：约 1A 需要 ~10mil 线宽（IPC-2221 典型值）
  const w = minWidthForCurrent(1, { oz: 1, deltaT: 10, layer: 'outer' });
  assert.ok(w > 8 && w < 15, `1A/10℃/外层1oz 最小线宽应在 8~15mil，实际 ${w}`);
  // 回代载流应回到 1A
  close(currentCapacity(w, { oz: 1, deltaT: 10, layer: 'outer' }), 1, 1e-6);
});

test('ampacity: 内层载流约为外层一半，所需线宽更大', () => {
  const outer = minWidthForCurrent(2, { oz: 1, deltaT: 10, layer: 'outer' });
  const inner = minWidthForCurrent(2, { oz: 1, deltaT: 10, layer: 'inner' });
  assert.ok(inner > outer, '内层散热差，同电流需更宽');
  close(inner / outer, Math.pow(2, 1 / 0.725), 1e-6); // k 相差 2 倍
});

test('ampacity: 温升越高所需线宽越窄', () => {
  const w10 = minWidthForCurrent(1, { deltaT: 10 });
  const w20 = minWidthForCurrent(1, { deltaT: 20 });
  assert.ok(w20 < w10, '允许温升高，线宽可更窄');
});

test('ampacity: 反算往返精度 < 1e-6', () => {
  for (const i of [0.5, 1, 2, 5, 10]) {
    for (const layer of ['outer', 'inner']) {
      const w = minWidthForCurrent(i, { oz: 1, deltaT: 10, layer });
      close(currentCapacity(w, { oz: 1, deltaT: 10, layer }), i, 1e-6);
    }
  }
});

test('ampacity: checkTraces 检出细颈并给出短缺量', () => {
  const traces = [
    { id: 'NET_5V', widthMil: 40, currentA: 2, layer: 'outer', oz: 1 },
    { id: 'NET_3V3', widthMil: 6, currentA: 3, layer: 'inner', oz: 0.5 } // 明显细颈
  ];
  const r = checkTraces(traces);
  assert.equal(r.checked, 2);
  assert.equal(r.ok, false);
  assert.equal(r.necks.length, 1);
  assert.equal(r.necks[0].id, 'NET_3V3');
  assert.ok(r.necks[0].shortfallMil > 0);
  assert.ok(r.necks[0].capacityA < r.necks[0].needA);
});

test('ampacity: 全部达标时 ok=true', () => {
  const r = checkTraces([
    { id: 'A', widthMil: 100, currentA: 1 },
    { id: 'B', widthMil: 100, currentA: 2 }
  ]);
  assert.equal(r.ok, true);
  assert.equal(r.necks.length, 0);
});

test('ampacity: 非法参数抛错', () => {
  assert.throws(() => minWidthForCurrent(0));
  assert.throws(() => currentCapacity(-1));
  assert.throws(() => minWidthForCurrent(1, { layer: 'bad' }));
});
