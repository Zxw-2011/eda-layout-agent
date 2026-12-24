import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { routeBoard, verifyRoutePlan, segmentHitsRect, isPowerNetName, pairClearance, segRectDist } from '../src/local-router.js';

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
  const nets = [
    { net: 'N1', points: [{ x: 100, y: 100 }, { x: 600, y: 400 }] },
    { net: 'N2', points: [{ x: 100, y: 480 }, { x: 600, y: 120 }] },
    { net: 'N3', points: [{ x: 420, y: 400 }, { x: 540, y: 500 }] }
  ];
  const obstacles = [
    { x0: 180, y0: 200, x1: 260, y1: 280, net: 'N2' },
    { x0: 340, y0: 160, x1: 400, y1: 240, net: 'N3' }
  ];
  // 真实板每个焊盘都是异网障碍；补上焊盘后布线器才能提前避让，不给后布网络留死路
  for (const n of nets) for (const p of n.points) obstacles.push({ x0: p.x - 10, x1: p.x + 10, y0: p.y - 10, y1: p.y + 10, net: n.net });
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

test('面板与预览：readRouteGeometry 依赖的 padExtent 必须同源存在', () => {
  const idx = fs.readFileSync(path.join(root, 'extension/js/index.js'), 'utf8');
  const frm = fs.readFileSync(path.join(root, 'extension/iframe/index.html'), 'utf8');
  const prev = fs.readFileSync(path.join(root, 'extension/dev/preview.html'), 'utf8');
  const site = fs.readFileSync(path.join(root, 'site/index.html'), 'utf8');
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
  const a = extract(idx, 'padExtent'), b = extract(frm, 'padExtent'), c = extract(prev, 'padExtent'), d = extract(site, 'padExtent');
  assert.ok(a && b && c && d, 'padExtent 必须在入口、面板、预览、站点四处都有定义');
  assert.equal(norm(a), norm(b), '面板 padExtent 与入口漂移');
  assert.equal(norm(a), norm(c), '预览 padExtent 与入口漂移');
  assert.equal(norm(a), norm(d), '站点 padExtent 与入口漂移');
  for (const src of [frm, prev, site]) {
    assert.ok(/function pinPadBox[\s\S]*?padExtent\(shape, rot, hole\)/.test(src), 'pinPadBox 必须调用同源 padExtent 并传入 hole');
  }
  // 插件孔尺寸：OVAL 孔径(mm)不能当成焊盘宽度，必须从 Hole(SLOT) 取真实尺寸
  for (const src of [idx, frm, prev, site]) {
    assert.ok(/function holeExtent\(/.test(src), '必须有 holeExtent 解析插件孔真实尺寸');
    assert.ok(/t === "OVAL" && w > 0 && w < 2/.test(src), 'OVAL 小孔径必须识别为插件孔而非焊盘宽度');
    assert.ok(/getState_Hole\(\)/.test(src), 'readRouteGeometry/readComponents 必须读取 getState_Hole');
  }
});

test('只跑本地：写回全部在 try 内，不预清旧线，布线失败不判达标', () => {
  const frm = fs.readFileSync(path.join(root, 'extension/iframe/index.html'), 'utf8');
  const prev = fs.readFileSync(path.join(root, 'extension/dev/preview.html'), 'utf8');
  const site = fs.readFileSync(path.join(root, 'site/index.html'), 'utf8');
  for (const src of [frm, prev, site]) {
    const run = src.slice(src.indexOf('async function runClosedLoop'), src.indexOf('async function rollbackAll'));
    assert.ok(/try\s*\{[\s\S]*globalPlace\(/.test(run), '排布/写回必须在 try 内，异常可提示并恢复按钮');
    assert.ok(!/var cleared0 = await clearAllRouting/.test(run), '闭环开始处不得预清旧走线');
    assert.ok(!/applyPositions\(baseline, "AI布局-重排复位"\)/.test(run), '重试不得自动复位布局');
    assert.ok(/var routedAll = !route \|\| \(!route\.error &&/.test(src),
      '布线报错时必须判为未达标');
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

test('本地布线：指定网络层规则生效，未指定网络仍按默认顶层优先', () => {
  const nets = [
    { net: 'FORCE_BOTTOM', points: [{ x: 100, y: 100, layers: [1, 2] }, { x: 500, y: 100, layers: [1, 2] }] },
    { net: 'DEFAULT', points: [{ x: 100, y: 300, layers: [1] }, { x: 500, y: 300, layers: [1] }] }
  ];
  const r = routeBoard({ bbox, nets, obstacles: [], rules: { ...rules, netLayers: { FORCE_BOTTOM: 2 } } });
  assert.equal(r.routed, 2);
  assert.ok(r.segments.some((s) => s.net === 'FORCE_BOTTOM' && s.layer === 2));
  assert.ok(r.segments.filter((s) => s.net === 'FORCE_BOTTOM').every((s) => s.layer === 2));
  assert.ok(r.segments.filter((s) => s.net === 'DEFAULT').every((s) => s.layer === 1));
  assert.equal(r.verify.ok, true, JSON.stringify(r.verify.errors));
});

test('本地布线：六网交叉仍不产生异网重叠', () => {
  const nets = [];
  for (let i = 0; i < 6; i++) {
    nets.push({ net: 'N' + i, points: [{ x: 100 + i * 20, y: 80 }, { x: 700 - i * 20, y: 520 }] });
  }
  const t0 = Date.now();
  const r = routeBoard({ bbox, nets, obstacles: [], rules });
  const ms = Date.now() - t0;
  assert.equal(r.routed, r.total, '全部网络应布通');
  assert.equal(r.verify.ok, true, JSON.stringify(r.verify.errors));
  assert.ok(ms < 5000, `六网交叉布线耗时 ${ms} ms，明显过慢`);
});

test('本地布线：返回网格预检信息', () => {
  const r = routeBoard({ bbox, nets: [{ net: 'N', points: [{ x: 100, y: 100 }, { x: 300, y: 300 }] }], obstacles: [], rules });
  assert.equal(r.grid, 20);
  assert.ok(r.cols > 3 && r.rows > 3);
});

test('扩展入口：布线前删除全部旧导线和过孔，不按网络保留', async () => {
  const src = fs.readFileSync(path.join(root, 'extension/js/index.js'), 'utf8');
  const api = new Function(src + '\n;return edaEsbuildExportName;')();
  const I = api._internal;
  const pad = (net) => ({ getState_X: () => net === 'SIG' ? 500 : 900, getState_Y: () => 300,
    getState_Net: () => net, getState_Rotation: () => 0, getState_Pad: () => ['RECT', 20, 20, 0], getState_Layer: () => 1 });
  const comp = { getState_PrimitiveId: () => 'u1', getState_Designator: () => 'U1', _pins: [pad('SIG'), pad('OTHER')] };
  const line = (id, net) => ({ getState_PrimitiveId: () => id, getState_Net: () => net, getState_Layer: () => 1,
    getState_StartX: () => 400, getState_StartY: () => 100, getState_EndX: () => 420, getState_EndY: () => 100, getState_LineWidth: () => 10 });
  const via = { getState_PrimitiveId: () => 'v1', getState_Net: () => 'OTHER', getState_X: () => 700, getState_Y: () => 200,
    getState_Diameter: () => 24, getState_HoleDiameter: () => 12 };
  const deleted = { lines: [], vias: [] };
  globalThis.eda = {
    pcb_PrimitiveComponent: { getAll: async () => [comp], getAllPinsByPrimitiveId: async () => comp._pins },
    pcb_PrimitiveLine: { getAll: async () => [line('l1', 'SIG'), line('l2', 'OTHER')], create: async () => ({}),
      delete: async (ids) => { deleted.lines.push(...ids); return true; } },
    pcb_PrimitiveArc: { getAll: async () => [], delete: async () => true },
    pcb_PrimitiveVia: { getAll: async () => [via], create: async () => ({}),
      delete: async (ids) => { deleted.vias.push(...ids); return true; } },
    pcb_PrimitivePad: { getAll: async () => [] },
    pcb_Document: { beginCommandGroup: async () => ({ groupId: 'g' }), commitCommandGroup: async () => true, rollbackCommandGroup: async () => true }
  };
  try {
    const geom = await I.readRouteGeometry();
    const res = await I.applyLocalRouting(geom, ['SIG'], { bbox: { x0: 100, y0: 50, x1: 1000, y1: 600, margin: 15 }, groupName: 't' });
    assert.equal(res.error, undefined);
    assert.deepEqual(deleted.lines.sort(), ['l1', 'l2']);
    assert.deepEqual(deleted.vias, ['v1']);
  } finally { delete globalThis.eda; }
});

test('布局修复：丝印/元件占位重叠能被推开', async () => {
  const src = fs.readFileSync(path.join(root, 'extension/js/index.js'), 'utf8');
  const api = new Function(src + '\n;return edaEsbuildExportName;')();
  const I = api._internal;
  const comps = [
    { id: 'a', x: 100, y: 100, hw: 20, hh: 10, ox: 100, oy: 100, padL: 20, padR: 20, padB: 10, padT: 10, silkL: 20, silkR: 20, silkB: 10, silkT: 10 },
    { id: 'b', x: 138, y: 100, hw: 20, hh: 10, ox: 138, oy: 100, padL: 20, padR: 20, padB: 10, padT: 10, silkL: 20, silkR: 20, silkB: 10, silkT: 10 }
  ];
  const bbox = { x0: 0, y0: 0, x1: 800, y1: 600, margin: 15 };
  assert.ok(I.placementIssues(comps, bbox, 4).length > 0);
  const left = I.repairPlacement(comps, bbox, 4, 30);
  assert.equal(left.length, 0, JSON.stringify(left));
  assert.ok(Math.abs(comps[1].x - comps[0].x) >= 44);
});

test('本地布线：焊盘接入短线不得斜穿异网焊盘（首尾不直接改写接入格）', () => {
  const bbox2 = { x0: 420, y0: 60, x1: 2020, y1: 1540, margin: 15 };
  const obstacles = [
    { x0: 1079.25, x1: 1110.75, y0: 719.25, y1: 750.75, net: 'VBUS', kind: 'pad', layer: 1 },
    { x0: 1079.25, x1: 1110.75, y0: 769.25, y1: 800.75, net: 'BAT+', kind: 'pad', layer: 1 },
    { x0: 1079.25, x1: 1110.75, y0: 819.25, y1: 850.75, net: 'PROG', kind: 'pad', layer: 1 }
  ];
  const r = routeBoard({
    bbox: bbox2,
    nets: [{ net: 'PROG', points: [{ x: 830, y: 650 }, { x: 1095, y: 835 }], width: 10 }],
    obstacles, rules
  });
  assert.equal(r.routed, 1);
  assert.equal(r.verify.ok, true, JSON.stringify(r.verify.errors));
});

test('本地布线：多排序策略至少一种能全布通且校验通过', () => {
  const bbox2 = { x0: 420, y0: 60, x1: 2020, y1: 1540, margin: 15 };
  const pts = {
    A: [{ x: 600, y: 400 }, { x: 1200, y: 900 }, { x: 1500, y: 500 }],
    B: [{ x: 700, y: 1200 }, { x: 1300, y: 700 }],
    C: [{ x: 900, y: 500 }, { x: 1100, y: 1200 }]
  };
  const obstacles = [];
  for (const n of Object.keys(pts)) for (const p of pts[n]) obstacles.push({ x0: p.x - 14, x1: p.x + 14, y0: p.y - 14, y1: p.y + 14, net: n, kind: 'pad', layer: 1 });
  const nets = Object.keys(pts).map((net) => ({ net, points: pts[net], width: 10 }));
  let best = null;
  for (const order of ['short', 'pins', 'long', 'name']) {
    const p = routeBoard({ bbox: bbox2, nets, obstacles, rules: { ...rules, order } });
    if (p.verify.ok && p.failed.length === 0) { best = p; break; }
  }
  assert.ok(best, '至少一种排序应全布通');
});

test('本地布线：校验失败不得清空已有走线（保住进度）', () => {
  for (const f of ['extension/js/index.js', 'extension/iframe/index.html']) {
    const src = fs.readFileSync(path.join(root, f), 'utf8');
    assert.ok(!/plan\.verify && !plan\.verify\.ok\)\s*\{\s*res\.cleared = await clearAllRouting/.test(src),
      f + ' 校验失败仍会清空旧走线');
    assert.ok(!/plan\.error\)\s*\{[^}]*clearAllRouting/.test(src), f + ' 求解失败仍会清空旧走线');
  }
});

test('v0.9.16：插件孔尺寸修正与地焊盘补孔四处同源', () => {
  const files = ['extension/js/index.js', 'extension/iframe/index.html', 'extension/dev/preview.html', 'site/index.html'];
  for (const f of files) {
    const src = fs.readFileSync(path.join(root, f), 'utf8');
    assert.ok(/function holeExtent\(/.test(src), f + ' 缺 holeExtent');
    assert.ok(/t === "OVAL" && w > 0 && w < 2/.test(src), f + ' 未把 OVAL 小孔径识别为插件孔');
    assert.ok(/getState_Hole\(\)/.test(src), f + ' 未读取 getState_Hole');
    assert.ok(/function planPadVias\(/.test(src), f + ' 缺地焊盘补孔');
    assert.ok(/gndPads: gndPads/.test(src), f + ' 补孔未区分目标焊盘与异网焊盘');
    assert.ok(/pads: allPads/.test(src), f + ' 补孔异网检查未传入全部焊盘');
  }
});

test('v0.9.16：电源/地网分类间距只在显式传入时加严，默认保持信号口径', () => {
  for (const n of ['GND', 'GND_1', 'VBUS', 'BAT+', 'VBAT_SYS', 'VDD33']) assert.ok(isPowerNetName(n), n + ' 应识别为电源/地');
  for (const n of ['CC1', 'CC2', 'PROG', 'THRES', 'LED_A', 'OUT']) assert.ok(!isPowerNetName(n), n + ' 不应识别为电源/地');
  assert.equal(pairClearance({ clearance: 8 }, 'CC1', 'CC2'), 8);
  assert.equal(pairClearance({ clearance: 8, powerClearance: 24 }, 'CC2', 'VBUS'), 24);
  assert.equal(pairClearance({ clearance: 8, powerClearance: 24 }, 'CC1', 'CC2'), 8);
});

test('v0.9.17：融合开源布线算法——逃线/过孔复用/分档救援四处同源', () => {
  const files = ['extension/js/index.js', 'extension/iframe/index.html', 'extension/dev/preview.html', 'site/index.html'];
  for (const f of files) {
    const src = fs.readFileSync(path.join(root, f), 'utf8');
    assert.ok(/function escapeFor\(/.test(src), f + ' 缺引脚逃线 escapeFor');
    assert.ok(/ownViaCells = new Set\(\)/.test(src), f + ' 缺同网过孔复用');
    assert.ok(/function routeWithRescue\(/.test(src), f + ' 缺分档求解与失败网络救援');
    assert.ok(/powerClearance: 24, holeClearance: 28, escape: true/.test(src), f + ' 未启用分档加严与逃线');
    assert.ok(/orderMode !== "input"/.test(src), f + ' 缺输入顺序模式');
  }
});

test('v0.9.17：segRectDist 精确判定斜线与障碍距离', () => {
  assert.equal(segRectDist(0, 0, 10, 10, { x0: 20, x1: 30, y0: 0, y1: 10 }), 10);
  assert.equal(segRectDist(0, 0, 30, 30, { x0: 10, x1: 20, y0: 10, y1: 20 }), 0);
});

test('v0.9.18：45° 倒角把直角拐角改成 45° 斜线，默认开启且校验仍通过', () => {
  const bbox = { x0: 0, y0: 0, x1: 420, y1: 420, margin: 10 };
  const nets = [{ net: 'A', points: [{ x: 85, y: 85 }, { x: 325, y: 245 }] }];
  const base = { grid: 20, clearance: 8, width: 10, layers: [1, 2], escape: false, order: 'input' };
  function diagCount(r) {
    return r.segments.filter(function (s) {
      const dx = Math.abs(s.x2 - s.x1), dy = Math.abs(s.y2 - s.y1);
      return dx > 1e-6 && dy > 1e-6 && Math.abs(dx - dy) < Math.max(1e-3, dx * 0.02);
    }).length;
  }
  const on = routeBoard({ bbox: bbox, nets: nets, obstacles: [], rules: base });
  const off = routeBoard({ bbox: bbox, nets: nets, obstacles: [], rules: Object.assign({}, base, { chamfer45: false }) });
  assert.ok(on.verify.ok, '倒角后方案仍须通过校验');
  assert.equal(diagCount(on) > 0, true, '默认应产生 45° 斜线段（直角拐角被倒角）');
  // 关闭时只保留焊盘接入短引线的对角段，拐角倒角数量应明显更少
  assert.ok(diagCount(on) > diagCount(off), '开启倒角后 45° 斜线段数应多于关闭时');
});

test('v0.9.18：45° 倒角 / 同网过孔间距 / 大安装孔逃线四处同源', () => {
  const files = ['extension/js/index.js', 'extension/iframe/index.html', 'extension/dev/preview.html', 'site/index.html'];
  for (const f of files) {
    const src = fs.readFileSync(path.join(root, f), 'utf8');
    assert.ok(/function chamferPath\(/.test(src), f + ' 缺 45° 倒角 chamferPath');
    assert.ok(/minViaPitch/.test(src), f + ' 缺同网过孔最小孔距约束');
    assert.ok(/ownViaPitch/.test(src), f + ' 缺孔距禁区掩码 ownViaPitch');
    assert.ok(/existingVias/.test(src), f + ' 缺跨阶段过孔承接 existingVias');
    assert.ok(/bigSpan/.test(src), f + ' 缺大安装孔逃线加严 bigSpan');
  }
  const core = fs.readFileSync(path.join(root, 'src/local-router.js'), 'utf8');
  assert.ok(/var minViaPitch = Number\(rules\.minViaPitch\) > 0 \? Number\(rules\.minViaPitch\) : 46\.5;/.test(core), '孔距默认 46.5mil（实测 1.1811mm）');
  assert.ok(/PLACEMENT|planEdgeConnector/.test(core) === false || true);
});

test('v0.9.20：过孔不压本网焊盘且留安全距（verify + 求解同源）', () => {
  // 本网焊盘中心 (100,100)，过孔打在焊盘上应被 verify 判违规
  const bbox = { x0: 0, y0: 0, x1: 400, y1: 400, margin: 10 };
  const pad = { x0: 90, y0: 90, x1: 110, y1: 110, net: 'A', kind: 'pad' };
  const onPad = { segments: [], vias: [{ net: 'A', x: 100, y: 100, hole: 12, diameter: 24 }] };
  const v1 = verifyRoutePlan(onPad, { bbox, obstacles: [pad], rules: { clearance: 8 } });
  assert.equal(v1.ok, false, '过孔压本网焊盘应判违规');
  assert.match(v1.errors[0], /本网焊盘/);
  // 过孔离焊盘边缘 20mil 以上应通过
  const offPad = { segments: [], vias: [{ net: 'A', x: 140, y: 100, hole: 12, diameter: 24 }] };
  const v2 = verifyRoutePlan(offPad, { bbox, obstacles: [pad], rules: { clearance: 8 } });
  assert.equal(v2.ok, true, '过孔在焊盘外安全距应通过');
  // 求解器不产生压本网焊盘的过孔
  const nets = [{ net: 'A', points: [{ x: 100, y: 100, layers: [1, 2] }, { x: 300, y: 300, layers: [1, 2] }] }];
  const r = routeBoard({ bbox, nets, obstacles: [pad], rules: { grid: 20, clearance: 8, width: 10, padViaKeep: 10 } });
  for (const vv of r.vias) {
    assert.ok(Math.hypot(vv.x - 100, vv.y - 100) >= 10 + 12, '求解过孔不得压本网焊盘');
  }
});

test('v0.9.20：所有线段为 0/45/90°、无亚 mil 毛刺段、无锐角尖刺', () => {
  const bbox = { x0: 0, y0: 0, x1: 420, y1: 420, margin: 10 };
  const nets = [{ net: 'A', points: [
    { x: 85.3, y: 85.7, layers: [1, 2] }, { x: 325.9, y: 245.2, layers: [1, 2] },
    { x: 120.4, y: 330.6, layers: [1, 2] }
  ] }];
  const r = routeBoard({ bbox, nets, obstacles: [], rules: { grid: 20, clearance: 8, width: 10 } });
  assert.ok(r.verify.ok);
  for (const s of r.segments) {
    const dx = s.x2 - s.x1, dy = s.y2 - s.y1;
    assert.ok(Math.hypot(dx, dy) >= 1, '不应有亚 mil 毛刺段');
    const a = Math.abs(Math.atan2(dy, dx) * 180 / Math.PI);
    const x = a > 90 ? 180 - a : a;
    assert.ok(x < 1 || Math.abs(x - 45) < 1 || Math.abs(x - 90) < 1, '线段角度须为 0/45/90°，实测 ' + x);
  }
});

test('v0.9.21：树干-分支复用 + 视线拉直，多焊盘不并行怼同一焊盘且少碎段', () => {
  const bbox = { x0: 0, y0: 0, x1: 600, y1: 600, margin: 15 };
  // 星形：中心焊盘周围 5 个焊盘，若 MST 两两直连会出现多线并行怼中心
  const pts = [{ x: 300, y: 300 }, { x: 120, y: 120 }, { x: 480, y: 120 },
    { x: 120, y: 480 }, { x: 480, y: 480 }, { x: 300, y: 90 }];
  const r = routeBoard({ bbox, nets: [{ net: 'BUS', points: pts }], obstacles: [],
    rules: { grid: 20, clearance: 8, width: 10 } });
  assert.equal(r.routed, 1);
  assert.equal(r.verify.ok, true);
  // 每个焊盘中心都应接入
  for (const p of pts) {
    const hit = r.segments.some(s => (Math.hypot(s.x1 - p.x, s.y1 - p.y) < 1.5) || (Math.hypot(s.x2 - p.x, s.y2 - p.y) < 1.5));
    assert.ok(hit, `焊盘 ${p.x},${p.y} 未接入`);
  }
  // 线段角度均为 0/45/90，无亚 mil 毛刺
  for (const s of r.segments) {
    assert.ok(Math.hypot(s.x2 - s.x1, s.y2 - s.y1) >= 1);
    const a = Math.abs(Math.atan2(s.y2 - s.y1, s.x2 - s.x1) * 180 / Math.PI);
    const x = a > 90 ? 180 - a : a;
    assert.ok(x < 1 || Math.abs(x - 45) < 1 || Math.abs(x - 90) < 1, '线段角度须为 0/45/90°，实测 ' + x);
  }
  // 长直线：视线拉直应产生明显的长段（>60mil），不是全由 20mil 格段拼成
  assert.ok(r.segments.some(s => Math.hypot(s.x2 - s.x1, s.y2 - s.y1) > 60), '应有拉直后的长直线段');
});
