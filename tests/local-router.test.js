import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { routeBoard, verifyRoutePlan, segmentHitsRect } from '../src/local-router.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const bbox = { x0: 0, y0: 0, x1: 800, y1: 600, margin: 15 };
const rules = { grid: 20, clearance: 8, width: 10, viaHole: 12, viaDia: 24 };

test('本地布线：两脚网络能连起来，线段不越界', () => {
  const r = routeBoard({
    bbox,
    nets: [{ net: 'N1', points: [{ x: 100, y: 100, layers: [1] }, { x: 500, y: 300, layers: [1] }] }],
    obstacles: [], rules
  });
  assert.equal(r.routed, 1);
  assert.equal(r.total, 1);
  assert.ok(r.segments.length >= 1);
  assert.ok(r.segments.every((s) => s.net === 'N1' && s.layer === 1));
  assert.equal(verifyRoutePlan({ segments: r.segments, vias: r.vias }, { bbox, obstacles: [], rules }).ok, true);
  // 起止点必须落在焊盘坐标
  const xs = r.segments.flatMap((s) => [s.x1, s.x2]);
  const ys = r.segments.flatMap((s) => [s.y1, s.y2]);
  assert.ok(Math.min(...xs) <= 101 && Math.max(...xs) >= 499);
  assert.ok(Math.min(...ys) <= 101 && Math.max(...ys) >= 299);
});

test('本地布线：避开其他网络焊盘障碍', () => {
  const obstacles = [{ x0: 260, y0: 180, x1: 420, y1: 320, net: 'OTHER' }];
  const r = routeBoard({
    bbox,
    nets: [{ net: 'SIG', points: [{ x: 100, y: 250, layers: [1] }, { x: 620, y: 250, layers: [1] }] }],
    obstacles, rules
  });
  assert.equal(r.routed, 1);
  for (const s of r.segments) {
    assert.equal(segmentHitsRect(s.x1, s.y1, s.x2, s.y2, { x0: 260 - 5, x1: 420 + 5, y0: 180 - 5, y1: 320 + 5 }), false,
      '走线不应穿过其他网络焊盘');
  }
});

test('本地布线：顶层障碍挡路时打过孔换到底层', () => {
  const obstacles = [{ x0: 280, y0: 40, x1: 320, y1: 360, net: 'WALL', layer: 1 }];
  const r = routeBoard({
    bbox: { x0: 0, y0: 0, x1: 600, y1: 400, margin: 15 },
    nets: [{ net: 'SIG', points: [{ x: 100, y: 200, layers: [1] }, { x: 500, y: 200, layers: [1] }] }],
    obstacles, rules
  });
  assert.equal(r.routed, 1);
  assert.ok(r.vias.length >= 2, `换层应至少两个过孔，实际 ${r.vias.length}`);
  assert.ok(r.segments.some((s) => s.layer === 2), '应有底层线段');
  assert.equal(verifyRoutePlan({ segments: r.segments, vias: r.vias }, { bbox: { x0: 0, y0: 0, x1: 600, y1: 400, margin: 15 }, obstacles, rules }).ok, true);
});

test('本地布线：多焊盘网络用 MST 连接全部引脚', () => {
  const pts = [{ x: 100, y: 100, layers: [1] }, { x: 300, y: 100, layers: [1] }, { x: 300, y: 300, layers: [1] }, { x: 500, y: 300, layers: [1] }];
  const r = routeBoard({ bbox, nets: [{ net: 'BUS', points: pts }], obstacles: [], rules });
  assert.equal(r.routed, 1);
  // 每个引脚坐标都应出现在某个线段端点上
  for (const p of pts) {
    const hit = r.segments.some((s) => (Math.abs(s.x1 - p.x) < 1 && Math.abs(s.y1 - p.y) < 1) || (Math.abs(s.x2 - p.x) < 1 && Math.abs(s.y2 - p.y) < 1));
    assert.ok(hit, `引脚 ${p.x},${p.y} 未被连接`);
  }
});

test('本地布线：两个网络各自连通且互不短路', () => {
  const obstacles = [
    { x0: 180, y0: 200, x1: 260, y1: 280, net: 'N2' },
    { x0: 340, y0: 160, x1: 400, y1: 240, net: 'N3' }
  ];
  const nets = [
    { net: 'N1', points: [{ x: 100, y: 100 }, { x: 600, y: 400 }] },
    { net: 'N2', points: [{ x: 100, y: 480 }, { x: 600, y: 120 }] },
    { net: 'N3', points: [{ x: 420, y: 400 }, { x: 540, y: 500 }] }
  ];
  const r = routeBoard({ bbox, nets, obstacles, rules });
  assert.equal(r.routed, 3);
  assert.equal(verifyRoutePlan({ segments: r.segments, vias: r.vias }, { bbox, obstacles, rules }).ok, true, JSON.stringify(verifyRoutePlan({ segments: r.segments, vias: r.vias }, { bbox, obstacles, rules })));
});

test('走线校验：越界 / 压障碍 / 异网重叠都能被拦下', () => {
  const obstacles = [{ x0: 300, y0: 200, x1: 400, y1: 300, net: 'X' }];
  const out = verifyRoutePlan({
    segments: [{ net: 'A', layer: 1, x1: -10, y1: 0, x2: 100, y2: 0 }],
    vias: []
  }, { bbox, obstacles, rules });
  assert.equal(out.ok, false);
  const hit = verifyRoutePlan({
    segments: [{ net: 'A', layer: 1, x1: 250, y1: 250, x2: 450, y2: 250 }],
    vias: []
  }, { bbox, obstacles, rules });
  assert.equal(hit.ok, false);
  const cross = verifyRoutePlan({
    segments: [
      { net: 'A', layer: 1, x1: 100, y1: 100, x2: 500, y2: 100 },
      { net: 'B', layer: 1, x1: 300, y1: 50, x2: 300, y2: 150 }
    ],
    vias: []
  }, { bbox, obstacles: [], rules });
  assert.equal(cross.ok, false, '同层异网交叉应报冲突');
});

test('契约：本地布线器在扩展入口与面板中逐字同源', () => {
  const core = fs.readFileSync(path.join(root, 'src/local-router.js'), 'utf8');
  const idx = fs.readFileSync(path.join(root, 'extension/js/index.js'), 'utf8');
  const frm = fs.readFileSync(path.join(root, 'extension/iframe/index.html'), 'utf8');
  function extract(src, name) {
    const m = new RegExp('function ' + name + '\\s*\\(', 'm').exec(src);
    if (!m) return null;
    const open = src.indexOf('{', m.index);
    let d = 0;
    for (let p = open; p < src.length; p++) {
      if (src[p] === '{') d++;
      else if (src[p] === '}') { d--; if (d === 0) return src.slice(m.index, p + 1); }
    }
    return null;
  }
  const norm = (s) => s.replace(/\s+/g, ' ').trim();
  for (const name of ['routeBoard', 'verifyRoutePlan', 'segmentHitsRect', 'segDist']) {
    const a = extract(core, name), b = extract(idx, name), c = extract(frm, name);
    assert.ok(a && b && c, `${name} 缺失`);
    assert.equal(norm(a), norm(b), `${name} 入口与 src 漂移`);
    assert.equal(norm(a), norm(c), `${name} 面板与 src 漂移`);
  }
});

test('扩展入口：本地布线直接调 API 建线，不调用 autoRouting', async () => {
  const src = fs.readFileSync(path.join(root, 'extension/js/index.js'), 'utf8');
  const api = new Function(src + '\n;return edaEsbuildExportName;')();
  const I = api._internal;
  assert.equal(typeof I.applyLocalRouting, 'function');
  assert.equal(typeof I.readRouteGeometry, 'function');
  assert.equal(typeof I.routeBoard, 'function');

  const createdLines = [], createdVias = [], deletedLines = [];
  const pads = [
    { x: 500, y: 300, net: 'SIG' },
    { x: 700, y: 300, net: 'SIG' }
  ];
  const comp = {
    getState_PrimitiveId: () => 'p_u1',
    getState_Designator: () => 'U1',
    getState_X: () => 600, getState_Y: () => 300,
    _pins: pads.map((p) => ({
      getState_X: () => p.x, getState_Y: () => p.y,
      getState_Net: () => p.net, getState_Rotation: () => 0,
      getState_Layer: () => 1,
      getState_Pad: () => ['RECT', 20, 20, 0]
    }))
  };
  const oldLine = {
    getState_PrimitiveId: () => 'old_l1', getState_Net: () => 'SIG', getState_Layer: () => 1,
    getState_StartX: () => 400, getState_StartY: () => 100, getState_EndX: () => 420, getState_EndY: () => 100,
    getState_LineWidth: () => 10
  };
  globalThis.eda = {
    pcb_PrimitiveComponent: { getAll: async () => [comp], getAllPinsByPrimitiveId: async () => comp._pins },
    pcb_PrimitiveLine: {
      getAll: async () => [oldLine],
      create: async (net, layer, x1, y1, x2, y2, w) => { createdLines.push({ net, layer, x1, y1, x2, y2, w }); return {}; },
      delete: async (ids) => { deletedLines.push(...ids); return true; }
    },
    pcb_PrimitiveArc: { getAll: async () => [], delete: async () => true },
    pcb_PrimitiveVia: {
      getAll: async () => [],
      create: async (net, x, y, hole, dia) => { createdVias.push({ net, x, y, hole, dia }); return {}; },
      delete: async () => true
    },
    pcb_PrimitivePad: { getAll: async () => [] },
    pcb_Document: {
      autoRouting: async () => { throw new Error('不应调用自动布线'); },
      beginCommandGroup: async () => ({ groupId: 'g1' }),
      commitCommandGroup: async () => true,
      rollbackCommandGroup: async () => true,
      save: async () => true
    }
  };
  try {
    const geom = await I.readRouteGeometry();
    assert.equal(geom.pinNets.SIG.length, 2);
    const res = await I.applyLocalRouting(geom, ['SIG'], { bbox: { x0: 420, y0: 60, x1: 900, y1: 540, margin: 15 }, width: 10, clearance: 8, grid: 20, groupName: '测试布线' });
    assert.equal(res.routed, 1);
    assert.ok(res.segments >= 1);
    assert.ok(createdLines.length >= 1, '应调用 pcb_PrimitiveLine.create');
    assert.deepEqual(deletedLines, ['old_l1'], '应删除该网络旧走线');
    assert.ok(createdLines.every((l) => l.net === 'SIG' && l.layer >= 1 && l.layer <= 2));
  } finally {
    delete globalThis.eda;
  }
});

test('布局代价：位移惩罚让元件倾向留在原位', async () => {
  const src = fs.readFileSync(path.join(root, 'extension/js/index.js'), 'utf8');
  const api = new Function(src + '\n;return edaEsbuildExportName;')();
  const I = api._internal;
  const base = { id: 'a', x: 0, y: 0, hw: 20, hh: 20, ox: 0, oy: 0 };
  const moved = { id: 'a', x: 100, y: 0, hw: 20, hh: 20, ox: 0, oy: 0 };
  const c0 = I.costOf([base], [], null, 10);
  const c1 = I.costOf([moved], [], null, 10);
  assert.ok(c1.total > c0.total, '同样的线长，移动更远代价值应更高');
  assert.ok(c1.disp >= 99);
});
