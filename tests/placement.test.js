import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { placeAll, plPlacementIssues, isChipComponent, chipKeepoutIssues, planEdgeConnector, plNormRot } from '../src/placement.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function comp(id, des, x, y, hw, hh, extra = {}) {
  return { id, designator: des, x, y, hw, hh, hwL: hw, hwR: hw, hhB: hh, hhT: hh, padCount: 2, ...extra };
}
function applyPos(comps, res) {
  const byId = {};
  for (const p of res.positions) byId[p.id] = p;
  return comps.map((c) => (byId[c.id] ? { ...c, x: byId[c.id].x, y: byId[c.id].y } : c));
}

test('全局排布：芯片占地内不得放任何其他元件', () => {
  const chip = comp('u1', 'U1', 500, 400, 60, 35, { padCount: 8 });
  const r = comp('r1', 'R1', 505, 400, 14, 7);
  const c = comp('c1', 'C1', 620, 400, 12, 6);
  const bbox = { x0: 0, y0: 0, x1: 900, y1: 700, margin: 15 };
  const res = placeAll({ comps: [chip, r, c], obstacles: [], nets: [], bbox, gap: 12, grid: 10, chipExtra: 8, lockedIds: null });
  const placed = applyPos([chip, r, c], res);
  assert.equal(plPlacementIssues(placed, bbox, 12, 8).filter((x) => x.type === 'CHIP_UNDER').length, 0);
  const moved = placed.find((x) => x.designator === 'R1');
  assert.ok(Math.abs(moved.x - 505) + Math.abs(moved.y - 400) > 20, 'R1 必须离开芯片占地');
  assert.equal(chipKeepoutIssues(placed, 12, 8).length, 0);
});

test('全局排布：勾选不动的元件保持原位，其余元件绕开它并保持不重叠', () => {
  const comps = [
    comp('f1', 'R0', 200, 200, 18, 9),
    comp('f2', 'R2', 650, 450, 18, 9)
  ];
  for (let i = 0; i < 10; i++) comps.push(comp('r' + i, 'R' + (i + 3), 300 + (i % 3) * 8, 300 + (i % 2) * 6, 18, 9));
  const bbox = { x0: 0, y0: 0, x1: 900, y1: 700, margin: 15 };
  const lockedIds = { R0: true, R2: true };
  const res = placeAll({ comps, obstacles: [], nets: [], bbox, gap: 16, grid: 10, lockedIds });
  const placed = applyPos(comps, res);
  for (const id of ['R0', 'R2']) {
    const a = comps.find((x) => x.designator === id), b = placed.find((x) => x.designator === id);
    assert.equal(b.x, a.x);
    assert.equal(b.y, a.y);
  }
  assert.ok(!res.positions.some((p) => comps.find((c) => c.id === p.id && (c.designator === 'R0' || c.designator === 'R2'))),
    '固定件不应出现在写回坐标里');
  const issues = plPlacementIssues(placed, bbox, 16, 8);
  assert.equal(issues.filter((x) => x.type === 'OVERLAP').length, 0, JSON.stringify(issues));
  assert.equal(issues.filter((x) => x.type === 'OUT_OF_BOARD').length, 0);
});

test('全局排布：多元件密集堆叠能整体散开且保持全部在板内、互不重叠', () => {
  const comps = [];
  const extras = [];
  for (let i = 0; i < 24; i++) {
    const chip = i % 7 === 0;
    comps.push(comp('c' + i, (chip ? 'U' : 'R') + i, 500 + (i % 4) * 6, 400 + (i % 5) * 6,
      chip ? 55 : 22, chip ? 32 : 11, { padCount: chip ? 8 : 2 }));
    extras.push({ x: 500 + (i % 4) * 6, y: 400 + (i % 5) * 6 });
  }
  const bbox = { x0: 0, y0: 0, x1: 1400, y1: 1000, margin: 15 };
  const t0 = Date.now();
  const res = placeAll({ comps, obstacles: [], nets: [], bbox, gap: 18, grid: 10, lockedIds: null });
  const ms = Date.now() - t0;
  const placed = applyPos(comps, res);
  const issues = plPlacementIssues(placed, bbox, 18, 8);
  assert.equal(issues.length, 0, JSON.stringify(issues.slice(0, 5)));
  assert.ok(res.unresolved.length === 0, '不应有解不开的元件');
  assert.ok(ms < 4000, `24 件全局排布耗时 ${ms}ms 过慢`);
});

test('全局排布：连接紧密的网络会被放到更近的位置（HPWL 下降）', () => {
  const comps = [
    comp('u', 'U1', 300, 300, 40, 24, { padCount: 8 }),
    comp('r', 'R1', 800, 600, 14, 7), comp('c', 'C1', 800, 620, 14, 7),
    comp('d', 'D1', 300, 300, 14, 7)
  ];
  const nets = [{ net: 'N1', pins: ['u', 'r', 'c'] }, { net: 'N2', pins: ['u', 'd'] }];
  const bbox = { x0: 0, y0: 0, x1: 1000, y1: 800, margin: 15 };
  const res = placeAll({ comps, obstacles: [], nets, bbox, gap: 16, grid: 10, lockedIds: { D1: true } });
  const placed = applyPos(comps, res);
  const pos = Object.fromEntries(placed.map((c) => [c.designator, c]));
  const before = Math.abs(300 - 800) + Math.abs(300 - 800);
  const after = Math.abs(pos.U1.x - pos.R1.x) + Math.abs(pos.U1.y - pos.R1.y);
  assert.ok(after <= before, `R1 应被拉近，before=${before}, after=${after}`);
  assert.equal(plPlacementIssues(placed, bbox, 16, 8).length, 0);
});

test('入口/面板/预览/站点四处排布器逐字同源', () => {
  const core = fs.readFileSync(path.join(root, 'src/placement.js'), 'utf8');
  const files = ['extension/js/index.js', 'extension/iframe/index.html', 'extension/dev/preview.html', 'site/index.html'];
  const norm = (s) => s.replace(/\s+/g, ' ').trim();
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
  for (const name of ['placeAll', 'plPlacementIssues', 'chipKeepoutIssues', 'isChipComponent']) {
    const a = extract(core, name);
    assert.ok(a, 'src 缺少 ' + name);
    for (const f of files) {
      const b = extract(fs.readFileSync(path.join(root, f), 'utf8'), name);
      assert.ok(b, f + ' 缺少 ' + name);
      assert.equal(norm(a), norm(b), f + ' 的 ' + name + ' 与 src 漂移');
    }
  }
});

test('闭环：只跑本地不再自动复位布局，也不预清旧走线', () => {
  const frm = fs.readFileSync(path.join(root, 'extension/iframe/index.html'), 'utf8');
  assert.ok(!/applyPositions\(baseline, "AI布局-重排复位"\)/.test(frm), '重试不得复位基线');
  assert.ok(!/restoreDesignators\(desBase\)/.test(frm), '重试不得恢复旧位号');
  const run = frm.slice(frm.indexOf('async function runClosedLoop'));
  assert.ok(!/var cleared0 = await clearAllRouting/.test(run.slice(0, 6000)), '闭环开始处不得预清旧走线');
  assert.ok(/force: localOnly/.test(run), '只跑本地必须强制布线');
});

test('面板：固定元件与指定网络层改用勾选列表，不再用输入框', () => {
  const frm = fs.readFileSync(path.join(root, 'extension/iframe/index.html'), 'utf8');
  assert.ok(frm.includes('id="fixedCompList"'), '缺少固定元件勾选列表');
  assert.ok(frm.includes('id="routeNetList"'), '缺少网络层勾选列表');
  assert.ok(!/id="routeLayerRules"/.test(frm), '网络层规则不应再使用文本输入框');
  assert.ok(frm.includes('renderFixedList') && frm.includes('renderNetLayerList'), '缺少勾选列表渲染');
  assert.ok(frm.includes('collectNetLayers'), '缺少勾选结果收集');
});

test('v0.9.18：USB 连接器开口朝最近板边并贴边（按信号脚排反推开口方向）', () => {
  const bbox = { x0: 530, x1: 1790, y0: 350, y1: 1255, margin: 15 };
  const J1 = {
    id: 'j1', designator: 'J1', x: 870, y: 500, rotation: 180, connector: true,
    footprint: 'TYPE-C-SMD_TYPE-C-6P',
    padPins: [
      { x: 976.3, y: 425.2, hw: 15.75, hh: 23.6, hole: false, padType: 'RECT' },
      { x: 929.1, y: 425.2, hw: 13.8, hh: 23.6, hole: false, padType: 'RECT' },
      { x: 889.7, y: 425.2, hw: 13.8, hh: 23.6, hole: false, padType: 'RECT' },
      { x: 850.3, y: 425.2, hw: 13.8, hh: 23.6, hole: false, padType: 'RECT' },
      { x: 810.9, y: 425.2, hw: 13.8, hh: 23.6, hole: false, padType: 'RECT' },
      { x: 763.7, y: 425.2, hw: 15.75, hh: 23.6, hole: false, padType: 'RECT' },
      { x: 699.9, y: 425.2, hw: 13.8, hh: 29.55, hole: true, padType: 'OVAL' },
      { x: 1040.1, y: 425.2, hw: 13.8, hh: 29.55, hole: true, padType: 'OVAL' },
      { x: 699.9, y: 574.8, hw: 13.8, hh: 29.55, hole: true, padType: 'OVAL' },
      { x: 1040.1, y: 574.8, hw: 13.8, hh: 29.55, hole: true, padType: 'OVAL' }
    ]
  };
  const p = planEdgeConnector(J1, bbox, 20);
  assert.ok(p, 'USB 连接器应生成贴边朝向方案');
  assert.equal(p.edge, 'top', '距上边最近，应朝上');
  assert.equal(p.rotation, 0, '旋转 180° 让开口朝板外');
  assert.ok(p.y < 500 && p.y >= 350, '贴边放置');
  // 非 USB 连接器不处理
  assert.equal(planEdgeConnector(Object.assign({}, J1, { designator: 'P1', footprint: 'HDR-2P' }), bbox, 20), null);
  assert.equal(plNormRot(-90), 270);
});

test('v0.9.18：placeAll 中连接器即使传了 lockedIds 也保持固定并为焊接留间距', () => {
  const bbox = { x0: 0, y0: 0, x1: 800, y1: 600, margin: 15 };
  const usb = comp('j1', 'J1', 300, 300, 60, 40, { connector: true });
  const r1 = comp('r1', 'R1', 300, 360, 30, 10);
  const res = placeAll({ comps: [usb, r1], obstacles: [], nets: [], bbox, gap: 10, lockedIds: {} });
  assert.ok(!res.moves.some(m => m.id === 'j1'), '连接器不得被全局排布挪动');
  const pos = res.positions.find(p => p.id === 'r1');
  assert.ok(pos, '普通元件应被安排位置');
  assert.ok(Math.abs(pos.x - 300) > 60 || Math.abs(pos.y - 300) > 60, 'R1 应与连接器保持焊接操作间距');
});
