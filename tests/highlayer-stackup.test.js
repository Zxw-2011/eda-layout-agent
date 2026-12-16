import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildStackup, layerAdvisory, PP_DK, CORE_MATERIAL_HI, CORE_MATERIAL_MID,
  CU_OUTER_MM, CU_INNER_MM
} from '../src/highlayer-stackup.js';

test('高多层：10~48 层对称叠层生成，铜层与介质层数量正确', () => {
  for (const n of [10, 12, 16, 20, 24, 32, 40, 48]) {
    const st = buildStackup({ layers: n, thicknessMm: 2.0, ppType: '1080' });
    const coppers = st.layers.filter(l => l.kind === 'copper');
    const dies = st.layers.filter(l => l.kind === 'pp');
    assert.equal(coppers.length, n, `${n} 层应有 ${n} 个铜层`);
    assert.equal(dies.length, n - 1, `${n} 层应有 ${n - 1} 个介质间隙`);
    assert.equal(st.signalLayers.length, n);
    assert.equal(coppers[0].mm, CU_OUTER_MM);
    assert.equal(coppers[coppers.length - 1].mm, CU_OUTER_MM);
    assert.equal(coppers[1].mm, CU_INNER_MM, '内层铜按 0.5oz 实际厚度');
  }
});

test('高多层：成品厚度守恒（铜厚 + 介质 = 设定板厚）', () => {
  const st = buildStackup({ layers: 16, thicknessMm: 2.0, ppType: '3313' });
  assert.ok(Math.abs(st.finishedMm - 2.0) < 0.001, `成品厚应回到 2.0mm，实际 ${st.finishedMm}`);
  const sum = st.layers.reduce((a, l) => a + l.mm, 0);
  assert.ok(Math.abs(sum - 2.0) < 0.01, `逐层厚度和应≈2.0mm，实际 ${sum}`);
});

test('高多层：10 层以上用生益 S1000-2M，以下用 NP-155F', () => {
  assert.equal(buildStackup({ layers: 8, thicknessMm: 1.6 }).material, CORE_MATERIAL_MID);
  assert.equal(buildStackup({ layers: 10, thicknessMm: 1.6 }).material, CORE_MATERIAL_HI);
  assert.equal(buildStackup({ layers: 32, thicknessMm: 3.2 }).material, CORE_MATERIAL_HI);
});

test('高多层：表层微带/内层带状线模型与 dk 正确', () => {
  const st = buildStackup({ layers: 16, thicknessMm: 2.0, ppType: '7628' });
  assert.equal(st.signalLayers[0].model, 'microstrip');
  assert.equal(st.signalLayers[0].dk, PP_DK['7628']);
  const inner = st.signalLayers.find(s => !s.isOuter);
  assert.equal(inner.model, 'stripline');
  assert.equal(inner.dk, 4.6);
  assert.equal(st.signalLayers[st.signalLayers.length - 1].model, 'microstrip');
});

test('高多层：代号含层数与板厚，标记参数化非官方', () => {
  const st = buildStackup({ layers: 32, thicknessMm: 2.0, ppType: '1080' });
  assert.equal(st.id, 'JLC3220H-1080');
  assert.equal(st.generated, true);
  assert.ok(st.note.includes('非嘉立创下单代号'));
  assert.ok(st.note.includes('复核'));
});

test('高多层：非法参数被拒绝', () => {
  assert.throws(() => buildStackup({ layers: 10, thicknessMm: 0 }), /板厚/);
  assert.throws(() => buildStackup({ layers: 9 }), /偶数/);
  assert.throws(() => buildStackup({ layers: 48, thicknessMm: 0.1 }), /不足以容纳/);
});

test('高多层：层数建议口径正确', () => {
  assert.ok(layerAdvisory(8).includes('NP-155F'));
  assert.ok(layerAdvisory(16).includes('S1000-2M'));
  assert.ok(layerAdvisory(32).includes('S1000-2M'));
  assert.ok(layerAdvisory(48).includes('客服'));
});
