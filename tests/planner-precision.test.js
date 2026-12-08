/**
 * 传输线精度增强测试（v1.3）
 * 导体厚度修正 / Huray 粗糙度 / 传播延迟与损耗 / 高精度阻抗。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  thicknessCorrection, effectiveWidth, roughnessFactor,
  transmissionLineMetrics, z0ForPrecise, z0For, microstripZ0
} from '../src/planner.js';

test('导体厚度修正：零铜厚为 0，厚铜单调增大有效线宽', () => {
  assert.equal(thicknessCorrection(10, 0), 0);
  assert.equal(effectiveWidth(10, 0), 10);
  const d1 = thicknessCorrection(10, 0.7);
  const d2 = thicknessCorrection(10, 2);
  assert.ok(d1 > 0, '厚铜应有正的修正量');
  assert.ok(d2 > d1, '铜越厚修正越大');
  assert.ok(d2 < 3, '修正量应有界');
});

test('导体厚度修正：相同铜厚下细线修正比宽线更显著', () => {
  const narrow = thicknessCorrection(4, 1);
  const wide = thicknessCorrection(20, 1);
  assert.ok(narrow > wide, '细线受厚度影响更大');
});

test('Huray 粗糙度：零粗糙度无影响，粗糙度越大损耗倍率越高', () => {
  const smooth = roughnessFactor(0, 5);
  assert.equal(smooth.conductorLossMultiplier, 1);
  assert.equal(smooth.dkPerturbation, 0);
  const rough = roughnessFactor(0.5, 2); // 高频 + 明显粗糙度
  assert.ok(rough.conductorLossMultiplier > 1);
  assert.ok(rough.dkPerturbation > 0);
});

test('传播延迟：量级正确（FR4 约 150~180 ps/inch）', () => {
  const m = transmissionLineMetrics({ er: 4.5, h: 60, w: 100, t: 0.7 });
  assert.ok(m.delayPsPerInch > 130 && m.delayPsPerInch < 200, `延迟 ${m.delayPsPerInch} 应在合理区间`);
  assert.ok(m.erEff > 2 && m.erEff < 4.5);
});

test('传播延迟：带状线有效 Dk 等于介质 Dk，延迟更慢', () => {
  const micro = transmissionLineMetrics({ er: 4.5, h: 10, w: 6, type: 'microstrip' });
  const strip = transmissionLineMetrics({ er: 4.5, h: 10, w: 6, type: 'stripline' });
  assert.ok(Math.abs(strip.erEff - 4.5) < 1e-9);
  assert.ok(strip.delayPsPerInch > micro.delayPsPerInch);
});

test('介质损耗：随频率与损耗角正切线性增长', () => {
  const low = transmissionLineMetrics({ er: 4.5, h: 10, w: 6, freqGHz: 1, lossTangent: 0.02 });
  const high = transmissionLineMetrics({ er: 4.5, h: 10, w: 6, freqGHz: 5, lossTangent: 0.02 });
  const highTan = transmissionLineMetrics({ er: 4.5, h: 10, w: 6, freqGHz: 1, lossTangent: 0.04 });
  assert.ok(Math.abs(high.dielectricLossDbPerInch / low.dielectricLossDbPerInch - 5) < 0.1);
  assert.ok(Math.abs(highTan.dielectricLossDbPerInch / low.dielectricLossDbPerInch - 2) < 0.1);
});

test('粗糙度提升总损耗，且总损耗 = 介质 + 导体', () => {
  const smooth = transmissionLineMetrics({ er: 4.5, h: 10, w: 6, freqGHz: 5, rmsMil: 0 });
  const rough = transmissionLineMetrics({ er: 4.5, h: 10, w: 6, freqGHz: 5, rmsMil: 0.5 });
  assert.ok(rough.totalLossDbPerInch > smooth.totalLossDbPerInch);
  assert.ok(Math.abs(rough.totalLossDbPerInch - (rough.dielectricLossDbPerInch + rough.conductorLossDbPerInch)) < 1e-6);
});

test('高精度阻抗：厚铜下 Z0 低于基础模型（有效线宽变大）', () => {
  const params = { er: 4.5, h: 10, w: 6, t: 2 };
  const base = z0For('microstrip', params);
  const precise = z0ForPrecise('microstrip', params);
  assert.ok(precise < base, `厚铜应降低阻抗: precise=${precise} base=${base}`);
  // 无铜厚时两模型一致
  assert.ok(Math.abs(z0ForPrecise('microstrip', { ...params, t: 0 }) - microstripZ0({ er: 4.5, h: 10, w: 6, t: 0 })) < 1e-9);
});

test('参数校验：非法输入抛错', () => {
  assert.throws(() => thicknessCorrection(-1, 1));
  assert.throws(() => roughnessFactor(-0.1, 1));
  assert.throws(() => transmissionLineMetrics({ er: 0, h: 1, w: 1 }));
});
