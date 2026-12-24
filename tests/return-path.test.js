import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  MM_TO_MIL, DEFAULT_THRESHOLDS, LIMITATIONS, isGroundNetM5, groundDomainOf,
  chooseReference, pointInPolygon, pointInGroundCopper, segmentCopperRuns,
  checkReturnCorridors, returnRiskVerdict, checkCoverageAndSplits, auditReturnPaths
} from '../src/return-path.js';

const MIL = MM_TO_MIL;

function stackup2() {
  return { totalThickness: 63, unit: 'mil', layers: [
    { layerId: 1, kind: 'copper', layerType: 'TOP', layerName: 'Top Layer', thickness: 1.38, zIndex: 1000 },
    { layerId: 361, kind: 'dielectric', layerType: 'SUBSTRATE', layerName: 'Dielectric1', thickness: 59.45, permittivity: 4.5, zIndex: 1001 },
    { layerId: 2, kind: 'copper', layerType: 'BOTTOM', layerName: 'Bottom Layer', thickness: 1.38, zIndex: 9000 }
  ] };
}
function stackup4BothPlanes() {
  return { totalThickness: 63, unit: 'mil', layers: [
    { layerId: 1, kind: 'copper', layerType: 'TOP', layerName: 'Top Layer', thickness: 1.38, zIndex: 1000 },
    { layerId: 361, kind: 'dielectric', layerType: 'SUBSTRATE', thickness: 20, zIndex: 1001 },
    { layerId: 2, kind: 'copper', layerType: 'GROUND_PLANE', layerName: 'GND Plane', thickness: 0.6, zIndex: 1002 },
    { layerId: 362, kind: 'dielectric', layerType: 'SUBSTRATE', thickness: 10, zIndex: 1003 },
    { layerId: 15, kind: 'copper', layerType: 'TOP', layerName: 'Mid Signal', thickness: 0.6, zIndex: 1004 },
    { layerId: 363, kind: 'dielectric', layerType: 'SUBSTRATE', thickness: 10, zIndex: 1005 },
    { layerId: 16, kind: 'copper', layerType: 'GROUND_PLANE', layerName: 'GND Plane 2', thickness: 0.6, zIndex: 1006 }
  ] };
}
const fullCopper = (layer, net = 'GND') => ({ layer, net, rects: [{ x0: 0, y0: 0, x1: 2000, y1: 2000 }] });

test('M5 第1层：两侧地铜按介质厚度选薄的一侧', () => {
  const st = stackup4BothPlanes();
  // 把信号层 15 上方介质加厚到 20mil，下方保持 10mil，应选下方第 16 层
  st.layers.find(L => L.layerId === 362).thickness = 20;
  const r = chooseReference({ signalLayer: 15, stackup: st,
    groundCopper: [{ layer: 2, net: 'GND' }, { layer: 16, net: 'GND' }], groundNets: ['GND'] });
  assert.equal(r.ok, true);
  assert.equal(r.layer, 16, '两侧都有地铜时选介质更薄的一侧');
  assert.equal(r.hMil, 10);
});

test('M5 第1层：两侧等厚不猜，判 UNKNOWN', () => {
  const st = stackup4BothPlanes();
  st.layers.find(L => L.layerId === 362).thickness = 10;
  st.layers.find(L => L.layerId === 363).thickness = 10;
  const r = chooseReference({ signalLayer: 15, stackup: st,
    groundCopper: [{ layer: 2, net: 'GND' }, { layer: 16, net: 'GND' }], groundNets: ['GND'] });
  assert.equal(r.ok, false);
  assert.equal(r.status, 'UNKNOWN');
  assert.match(r.reason, /等厚/);
});

test('M5 第1层：相邻层无地铜或非地平面角色时判 UNKNOWN', () => {
  const st = stackup2();
  const none = chooseReference({ signalLayer: 1, stackup: st, groundCopper: [{ layer: 2, net: 'GND' }], groundNets: ['GND'] });
  assert.equal(none.ok, false, 'layerType=BOTTOM 非地平面角色，不猜');
  assert.equal(none.status, 'UNKNOWN');
  const plane = chooseReference({ signalLayer: 1, stackup: st, groundCopper: [{ layer: 2, net: 'GND' }], groundNets: ['GND'],
    stackupRoles: undefined });
  assert.equal(plane.status, 'UNKNOWN');
});

test('M5 点在多边形与地铜割裂判定', () => {
  const poly = [0, 0, 100, 0, 100, 100, 0, 100];
  assert.equal(pointInPolygon(50, 50, poly), true);
  assert.equal(pointInPolygon(150, 50, poly), false);
  const ground = [{ layer: 2, net: 'GND', polygon: poly }];
  assert.equal(pointInGroundCopper(50, 50, 2, ground, [], 6), true);
  const cuts = [{ layer: 2, x0: 45, x1: 55, y0: 0, y1: 100, net: 'VCC', width: 10 }];
  assert.equal(pointInGroundCopper(50, 50, 2, ground, cuts, 6), false, '异网走线割裂地铜');
  assert.equal(pointInGroundCopper(50, 50, 2, ground, [{ ...cuts[0], net: 'GND' }], 6), true, '同网铜不割裂');
});

test('M5 走廊 5mil 采样检出无地铜空缺与中点', () => {
  // 参考层地铜分成两块，中间 x=[100,160] 缺口 60mil ≈ 1.52mm > 1.2mm
  const ground = [{ layer: 2, net: 'GND', rects: [
    { x0: 0, y0: 0, x1: 100, y1: 200 }, { x0: 160, y0: 0, x1: 300, y1: 200 }
  ] }];
  const r = segmentCopperRuns({ x: 40, y: 100 }, { x: 240, y: 100 }, 2, ground, [], { stepMil: 5 });
  assert.equal(r.step, 5);
  assert.equal(r.gaps.length, 1);
  assert.ok(Math.abs(r.gaps[0].length - 60) <= 6, '缺口长度约 60mil，实测 ' + r.gaps[0].length);
  assert.ok(Math.abs(r.gaps[0].mid.x - 130) <= 4, '缺口中点约 130，实测 ' + r.gaps[0].mid.x);
});

test('M5 第2层：电容地网与芯片地网不一致 → RETURN_PATH_BROKEN（ERROR）', () => {
  const out = checkReturnCorridors({ reference: { ok: true, layer: 2 }, groundCopper: [fullCopper(2)],
    modules: [{ name: 'U1-BUCK', type: 'DCDC',
      cinPads: [{ x: 100, y: 100, net: 'PGND' }], icPads: [{ x: 300, y: 100, net: 'GND' }],
      coutPads: [{ x: 500, y: 100, net: 'GND' }] }] });
  assert.equal(out.halves[0].issue, 'RETURN_PATH_BROKEN');
  assert.equal(out.findings[0].code, 'RETURN_PATH_BROKEN');
  assert.equal(out.findings[0].severity, 'ERROR');
});

test('M5 第2层：参考层 ≥1.2mm 空缺且表层未补 → RETURN_PATH_SPLIT（DCDC ERROR / LDO WARN）', () => {
  const ground = [
    { layer: 2, net: 'GND', rects: [ { x0: 0, y0: 0, x1: 200, y1: 300 }, { x0: 300, y0: 0, x1: 600, y1: 300 } ] },
    { layer: 1, net: 'GND', rects: [ { x0: 0, y0: 0, x1: 600, y1: 80 } ] } // 表层铜只在 y<80，走廊 y=150 处补不上
  ];
  for (const [type, sev] of [['DCDC', 'ERROR'], ['LDO', 'WARN']]) {
    const out = checkReturnCorridors({ reference: { ok: true, layer: 2 }, topLayer: 1,
      groundCopper: ground, modules: [{ name: 'U1', type,
        cinPads: [{ x: 100, y: 150, net: 'GND' }], icPads: [{ x: 400, y: 150, net: 'GND' }],
        coutPads: [{ x: 500, y: 150, net: 'GND' }] }] });
    const split = out.findings.find(f => f.code === 'RETURN_PATH_SPLIT' && f.type === type);
    assert.ok(split, type + ' 应报 RETURN_PATH_SPLIT');
    assert.equal(split.severity, sev);
    assert.ok(split.gapMm >= 1.2);
    assert.ok(split.gapMid);
  }
});

test('M5 第2层：表层同位置有地铜补上则不算 SPLIT', () => {
  const ground = [
    { layer: 2, net: 'GND', rects: [ { x0: 0, y0: 0, x1: 200, y1: 300 }, { x0: 300, y0: 0, x1: 600, y1: 300 } ] },
    fullCopper(1)
  ];
  const out = checkReturnCorridors({ reference: { ok: true, layer: 2 }, topLayer: 1,
    groundCopper: ground, modules: [{ name: 'U1', type: 'DCDC',
      cinPads: [{ x: 100, y: 150, net: 'GND' }], icPads: [{ x: 400, y: 150, net: 'GND' }],
      coutPads: [{ x: 500, y: 150, net: 'GND' }] }] });
  assert.equal(out.findings.some(f => f.code === 'RETURN_PATH_SPLIT'), false);
});

test('M5 第2层：没断但间距超阈值 → LONG_GND_RETURN_LOOP（WARN）', () => {
  const out = checkReturnCorridors({ reference: { ok: true, layer: 2 }, groundCopper: [fullCopper(2)],
    modules: [{ name: 'U1', type: 'DCDC',
      cinPads: [{ x: 100, y: 150, net: 'GND' }], icPads: [{ x: 100 + 13 * MIL, y: 150, net: 'GND' }],
      coutPads: [{ x: 100 + 26 * MIL, y: 150, net: 'GND' }] }] });
  assert.equal(out.findings.filter(f => f.code === 'LONG_GND_RETURN_LOOP').length, 2);
});

test('M5 第4层：A/B/C 风险裁决与四态映射', () => {
  assert.equal(returnRiskVerdict([{ certainty: 'A', severity: 'OK' }, { certainty: 'A', severity: 'ERROR' }]).state, 'FAIL');
  assert.equal(returnRiskVerdict([{ certainty: 'A', severity: 'OK' }, { certainty: 'C', severity: 'UNKNOWN' }]).state, 'UNKNOWN');
  assert.equal(returnRiskVerdict([{ certainty: 'A', severity: 'OK' }, { certainty: 'B', severity: 'WARN' }]).state, 'WARN');
  const pass = returnRiskVerdict([{ certainty: 'A', severity: 'OK' }, { certainty: 'A', severity: 'OK' }]);
  assert.equal(pass.state, 'PASS');
  assert.equal(pass.confirmedIssue, false);
});

test('M5 第3层：覆盖率低于阈值与信号/开关节点跨分割', () => {
  const ground = [{ layer: 2, net: 'GND', rects: [
    { x0: 0, y0: 0, x1: 100, y1: 400 }, { x0: 220, y0: 0, x1: 400, y1: 400 }
  ] }];
  const out = checkCoverageAndSplits({ reference: { ok: true, layer: 2 }, signalLayer: 1,
    groundCopper: ground,
    coverageBoxes: [{ name: 'U1', box: { x0: 120, y0: 100, x1: 200, y1: 200 } }], // 完全在缺口内 → 0%
    traces: [
      { net: 'SIG', layer: 1, x1: 40, y1: 250, x2: 300, y2: 250, width: 10 },
      { net: 'SW', layer: 1, x1: 40, y1: 300, x2: 300, y2: 300, width: 10, swNet: true }
    ] });
  assert.ok(out.coverage[0].pct < 50);
  assert.ok(out.findings.some(f => f.code === 'REF_COVERAGE_LOW' && f.severity === 'ERROR'));
  assert.ok(out.findings.some(f => f.code === 'REF_PLANE_SLOT_CROSSING'));
  assert.ok(out.findings.some(f => f.code === 'SW_NODE_SPLIT_CROSSING' && f.severity === 'ERROR'));
});

test('M5 第3层：多地系统只统计提示，不自动判不同地名是错', () => {
  const out = checkCoverageAndSplits({ reference: { ok: false }, groundNets: ['AGND', 'DGND', 'PGND'],
    bridges: ['R10'] });
  const md = out.findings.find(f => f.code === 'MULTI_GROUND_DOMAIN');
  assert.ok(md);
  assert.equal(md.severity, 'REVIEW');
  assert.equal(out.findings.some(f => f.code === 'CROSS_GROUND_DOMAIN'), false, '有桥接元件不报跨地域警告');
  assert.deepEqual(groundDomainOf('AGND'), 'AGND');
  assert.equal(isGroundNetM5('PGND'), true);
  assert.equal(isGroundNetM5('VBUS'), false);
});

test('M5 顶层 auditReturnPaths：输出四态、局限与阈值', () => {
  const st = stackup4BothPlanes();
  st.layers.find(L => L.layerId === 362).thickness = 20; // 两侧不等厚才能定参考层
  const inp = {
    signalLayer: 15, topLayer: 15, stackup: st,
    groundNets: ['GND'],
    groundCopper: [{ layer: 2, net: 'GND', rects: [{ x0: 0, y0: 0, x1: 3000, y1: 3000 }] },
                   { layer: 16, net: 'GND', rects: [{ x0: 0, y0: 0, x1: 3000, y1: 3000 }] }],
    modules: [{ name: 'U1', type: 'DCDC',
      cinPads: [{ x: 500, y: 500, net: 'GND' }], icPads: [{ x: 800, y: 500, net: 'GND' }],
      coutPads: [{ x: 1100, y: 500, net: 'GND' }] }]
  };
  const r = auditReturnPaths(inp);
  assert.equal(r.reference.ok, true);
  assert.equal(r.verdict.state, 'PASS');
  assert.equal(r.verdict.confirmedIssue, false);
  assert.ok(r.limitations.length >= 4);
  assert.deepEqual(r.thresholds, DEFAULT_THRESHOLDS);
  assert.ok(LIMITATIONS.includes(r.limitations[0]));
});

test('M5 契约：四处同源标记所需的关键函数名齐全', () => {
  const src = fs.readFileSync('src/return-path.js', 'utf8');
  for (const key of ['export function chooseReference', 'export function segmentCopperRuns',
    'export function checkReturnCorridors', 'export function returnRiskVerdict',
    'export function checkCoverageAndSplits', 'export function auditReturnPaths',
    'RETURN_PATH_BROKEN', 'RETURN_PATH_SPLIT', 'LONG_GND_RETURN_LOOP']) {
    assert.ok(src.includes(key), '缺少 ' + key);
  }
});
