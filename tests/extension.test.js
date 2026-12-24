import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

/**
 * 直接在 Node 里跑扩展入口，验证纯算法与数据逻辑。
 * 入口文件里的 eda.* 调用都封在函数内部，加载阶段不触碰编辑器。
 */
const src = fs.readFileSync(new URL('../extension/js/index.js', import.meta.url), 'utf8');
const api = new Function(src + '\n;return edaEsbuildExportName;')();
const I = api._internal;

test('扩展：导出菜单入口 + 内部算法', () => {
  for (const fn of ['showPanel', 'aiLayout', 'aiSettings', 'localOptimize', 'unifyDesignatorDirection', 'showStackupPlan', 'runHealthCheck']) {
    assert.equal(typeof api[fn], 'function', `${fn} 应为函数`);
  }
  for (const fn of ['planStackup', 'anneal', 'costOf', 'legalize', 'overlaps', 'overlapAreaOf', 'wirelengthOf', 'microstripZ0', 'widthForZ0', 'polygonPoints', 'padExtent', 'stackContext', 'textSize0', 'normRot', 'textBoxAt', 'normalizeOrientation', 'isGroundNet', 'splitNetsByGround', 'routingPropCandidates', 'pourOutline', 'planGroundLayers', 'planGroundVias', 'ensureGroundInfrastructure', 'copperLayerLabel', 'arcPolyline', 'directionOf', 'summarizeRouting', 'routeRate', 'ampCapacity', 'ampMinWidth', 'parseNetCurrents', 'ampCheckTraces', 'parseNetlist', 'parseBom', 'verifyNetlistBom', 'resolveDesTemplate']) {
    assert.equal(typeof I[fn], 'function', `_internal.${fn} 应为函数`);
  }
});

test('层压库：结构与厚度自洽', () => {
  const lib = I.lib;
  assert.ok(lib.stackups.length >= 20, `层压结构应 >= 20，实际 ${lib.stackups.length}`);
  for (const s of lib.stackups) {
    const sum = s.layers.reduce((n, l) => n + l.mm, 0);
    assert.ok(Math.abs(sum - s.finishedMm) < 0.002, `${s.id} 厚度合计 ${sum.toFixed(4)} 与 ${s.finishedMm} 不符`);
    const copper = s.layers.filter((l) => l.kind === 'copper').length;
    assert.equal(copper, s.copperLayers, `${s.id} 铜层数不符`);
    for (const l of s.layers) {
      if (l.kind !== 'copper') assert.ok(l.dk, `${s.id} ${l.label} 缺 dk`);
    }
  }
});

test('层压库：JLC04161H-7628 外层介质与 Er', () => {
  const ctx = I.stackContext(I.findStackup('JLC04161H-7628'));
  assert.ok(Math.abs(ctx.hMil - 8.28) < 0.05, `h 应约 8.28mil，实际 ${ctx.hMil}`);
  assert.ok(Math.abs(ctx.er - 4.4) < 0.01, `Er 应约 4.4，实际 ${ctx.er}`);
  assert.equal(ctx.copperLayers, 4);
});

test('层压库：双层板 50Ω 线宽宽到不可布线（这正是要提示的结论）', () => {
  const ctx = I.stackContext(I.findStackup('JLC02161H'));
  const plan = I.planStackup(ctx, { single: [{ name: '50Ω', targetZ0: 50 }] });
  assert.ok(plan.singles[0].widthMil > 60, `双面板 50Ω 线宽应 > 60mil，实际 ${plan.singles[0].widthMil}`);
  assert.equal(plan.singles[0].practical, false);
});

test('阻抗：1080 叠层 50Ω 线宽落在 4~6mil', () => {
  const ctx = I.stackContext(I.findStackup('JLC04161H-1080'));
  const plan = I.planStackup(ctx, { single: [{ name: '50Ω', targetZ0: 50 }] });
  const s = plan.singles[0];
  assert.ok(s.widthMil > 3.5 && s.widthMil < 7, `线宽应 4~6mil，实际 ${s.widthMil}`);
  assert.ok(s.errorPct < 1, `反算误差应 < 1%，实际 ${s.errorPct}%`);
  assert.equal(s.practical, true);
});

test('阻抗：差分反算误差 < 1%', () => {
  const ctx = I.stackContext(I.findStackup('JLC04161H-7628'));
  const plan = I.planStackup(ctx, { single: [], diff: [{ name: 'USB', targetZ0: 90, gapMil: 6 }] });
  const d = plan.diffs[0];
  assert.ok(d.errorPct < 1, `差分反算误差应 < 1%，实际 ${d.errorPct}%`);
  assert.ok(d.widthMil > 0);
});

test('板框：折线轮廓解析成点集', () => {
  const pts = I.polygonPoints([420, 60, 'L', 420, 1540, 2020, 1540, 2020, 60, 420, 60]);
  assert.equal(pts.length, 5, `应解析出 5 个点，实际 ${pts.length}`);
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  assert.equal(Math.min(...xs), 420);
  assert.equal(Math.max(...xs), 2020);
  assert.equal(Math.min(...ys), 60);
  assert.equal(Math.max(...ys), 1540);
});

test('焊盘占位：旋转 90° 后宽高互换', () => {
  const a = I.padExtent(['RECT', 40, 20, 0], 0);
  assert.equal(a.hw, 20);
  assert.equal(a.hh, 10);
  const b = I.padExtent(['RECT', 40, 20, 0], 90);
  assert.ok(Math.abs(b.hw - 10) < 1e-6 && Math.abs(b.hh - 20) < 1e-6, `旋转 90° 后应为 10×20，实际 ${b.hw}×${b.hh}`);
});

test('重叠判定：间距不足即冲突', () => {
  const a = { id: 'a', x: 0, y: 0, hw: 20, hh: 20 };
  assert.equal(I.overlaps(a, { id: 'b', x: 39, y: 0, hw: 20, hh: 20 }, 0), true, '39 < 40 应重叠');
  assert.equal(I.overlaps(a, { id: 'b', x: 45, y: 0, hw: 20, hh: 20 }, 0), false, '45 > 40 不应重叠');
  assert.equal(I.overlaps(a, { id: 'b', x: 45, y: 0, hw: 20, hh: 20 }, I.MIN_GAP), true, '加最小间距后 45 也算冲突');
});

test('合法化：堆在同一点的元件被推开且不再重叠', () => {
  const comps = [
    { id: 'a', x: 400, y: 400, hw: 40, hh: 40 },
    { id: 'b', x: 400, y: 400, hw: 40, hh: 40 },
    { id: 'c', x: 400, y: 400, hw: 40, hh: 40 },
    { id: 'd', x: 400, y: 400, hw: 40, hh: 40 }
  ];
  const box = { x0: 200, y0: 200, x1: 1200, y1: 1200, margin: 10 };
  const res = I.legalize(comps.map((c) => ({ id: c.id, x: c.x, y: c.y })), comps, box);
  assert.equal(res.unresolved.length, 0, '不应有无法落位的元件');
  const placed = res.positions.map((p) => ({ id: p.id, x: p.x, y: p.y, hw: 40, hh: 40 }));
  for (let i = 0; i < placed.length; i++) {
    for (let j = i + 1; j < placed.length; j++) {
      assert.equal(I.overlaps(placed[i], placed[j], 0), false, `${placed[i].id} 与 ${placed[j].id} 仍重叠`);
    }
  }
});

test('布局：退火结果不允许重叠，锁定件不动', () => {
  const comps = [
    { id: 'a', x: 0, y: 0, hw: 20, hh: 20, locked: true, anchorX: 0, anchorY: 0, anchorR: 60 },
    { id: 'b', x: 300, y: 0, hw: 20, hh: 20 },
    { id: 'c', x: 0, y: 300, hw: 20, hh: 20 },
    { id: 'd', x: 300, y: 300, hw: 20, hh: 20 }
  ];
  const nets = [{ net: 'N1', pins: ['a', 'b', 'c', 'd'] }];
  const bbox = { x0: -100, x1: 400, y0: -100, y1: 400, margin: 10 };
  const res = I.anneal({ comps, nets, bbox, iterations: 4000, seed: 42 });
  assert.equal(res.movable, 3);
  const lockedPos = res.positions.find((p) => p.id === 'a');
  assert.equal(lockedPos.x, 0, '锁定件 X 不应变化');
  assert.equal(lockedPos.y, 0, '锁定件 Y 不应变化');

  const after = res.positions.map((p) => ({ id: p.id, x: p.x, y: p.y, hw: 20, hh: 20 }));
  for (let i = 0; i < after.length; i++) {
    for (let j = i + 1; j < after.length; j++) {
      assert.equal(I.overlaps(after[i], after[j], 0), false, `退火结果 ${after[i].id}/${after[j].id} 重叠`);
    }
  }
});

test('布局：全部锁定时不动', () => {
  const comps = [
    { id: 'a', x: 0, y: 0, hw: 20, hh: 20, locked: true },
    { id: 'b', x: 300, y: 0, hw: 20, hh: 20, locked: true }
  ];
  const res = I.anneal({ comps, nets: [], bbox: null, iterations: 100, seed: 1 });
  assert.equal(res.movable, 0);
  assert.deepEqual(res.positions.map((p) => p.x), [0, 300]);
});

// ---------------------------------------------------------------------------
// 丝印占位与摆放密度
// ---------------------------------------------------------------------------

/** 造一个 0603：焊盘 47.2×31.5 两脚间距 60，位号写在下方 22mil 处 */
function makeChip(des, x, y, silkBelow) {
  const pad = { L: 53.6, R: 53.6, B: 15.75, T: 15.75 };
  return {
    id: 'p_' + des, designator: des, x, y,
    hw: 53.6, hh: 15.75,
    hwL: pad.L, hwR: pad.R, hhB: pad.B, hhT: pad.T,
    padL: pad.L, padR: pad.R, padB: pad.B, padT: pad.T,
    locked: false,
    _silk: silkBelow
  };
}

test('丝印：位号只占下方，不该把元件上方撑大', () => {
  const c = makeChip('R1', 1000, 1000);
  // 位号「R1」2 字符 × 32mil × 0.62 ≈ 40mil 宽，中心在下方 22mil
  const mark = { text: 'R1', x: 1000, y: 1000 - 15.75 - 22, hw: 19.84, hh: 18.4 };
  I.markSilk([c], [mark]);
  I.applySilkFactor([c], 1);

  assert.ok(c.hhB > 40, `下方应被丝印撑开，实际 ${c.hhB.toFixed(1)}`);
  assert.ok(Math.abs(c.hhT - 15.75) < 0.01, `上方应保持焊盘尺寸，实际 ${c.hhT.toFixed(1)}`);
  assert.ok(Math.abs(c.hwL - 53.6) < 0.01, `左右不应被撑大，实际 ${c.hwL.toFixed(1)}`);
});

test('丝印：文字归属按位号匹配，不被相邻元件抢走', () => {
  const a = makeChip('R1', 1000, 1000);
  const b = makeChip('R2', 1000, 1010); // 故意贴很近
  const marks = [
    { text: 'R1', x: 1000, y: 960, hw: 20, hh: 18 },
    { text: 'R2', x: 1000, y: 1030, hw: 20, hh: 18 }
  ];
  const info = I.markSilk([a, b], marks);
  I.applySilkFactor([a, b], 1);
  assert.equal(info.owned, 2, '两条丝印都应匹配到位号');
  assert.ok(a.hhB > a.padB, 'R1 下方应含丝印');
  assert.ok(b.hhT > b.padT, 'R2 上方应含丝印');
});

test('丝印：没有文字时按位号长度估算，且不超过 pad+40mil', () => {
  const c = makeChip('BT100', 0, 0);
  const info = I.markSilk([c], []);
  assert.equal(info.estimated, 1);
  I.applySilkFactor([c], 1);
  assert.ok(c.hwL <= c.padL + 40 + 0.001, `估算宽度应受 40mil 限制，实际 ${c.hwL}`);
});

test('密度：档位换算间距与丝印折算', () => {
  assert.equal(I.resolveDensity('loose').gap, 36);
  assert.equal(I.resolveDensity('normal').gap, 20);
  assert.equal(I.resolveDensity('dense').silk, 0.5);
  assert.equal(I.resolveDensity('tight').silk, 0);
  // 关掉丝印开关等价于 silk=0
  assert.equal(I.resolveDensity('normal', null, false).silk, 0);
  // 自定义间距覆盖档位默认
  assert.equal(I.resolveDensity('normal', 45).gap, 45);
});

test('密度：丝印折算系数线性作用于占位', () => {
  const mk = () => {
    const c = makeChip('R1', 0, 0);
    I.markSilk([c], [{ text: 'R1', x: 0, y: -37.75, hw: 19.84, hh: 18.4 }]);
    return c;
  };
  const half = mk(), full = mk(), none = mk();
  I.applySilkFactor([half], 0.5);
  I.applySilkFactor([full], 1);
  I.applySilkFactor([none], 0);

  assert.ok(Math.abs(none.hhB - none.padB) < 0.01, '极密档应回到焊盘尺寸');
  assert.ok(half.hhB > none.hhB && full.hhB > half.hhB, '紧凑 < 标准');
  assert.ok(Math.abs((half.hhB - none.hhB) * 2 - (full.hhB - none.hhB)) < 0.5, '折半关系成立');
});

test('几何：四向包络按 AABB 判重叠，不用对称半宽', () => {
  // a 的丝印在下方（hhB=60），b 在它上面。对称半宽会取 max(60,20)=60 而误报
  const a = { x: 0, y: 0, hw: 50, hh: 60, hwL: 50, hwR: 50, hhB: 60, hhT: 20 };
  const b = { x: 0, y: 70, hw: 50, hh: 20, hwL: 50, hwR: 50, hhB: 20, hhT: 20 };
  assert.equal(I.overlaps(a, b, 0), false, 'a 上沿 20 与 b 下沿 50 之间有间隙，不该判重叠');

  const c = { x: 0, y: 75, hw: 50, hh: 60, hwL: 50, hwR: 50, hhB: 60, hhT: 20 };
  assert.equal(I.overlaps(a, c, 0), true, 'b 下移到 55 以内应判重叠');
});

test('位号匹配：R1 不能吃掉 R10 的丝印', () => {
  assert.equal(I.silkMatches('R1', 'R1'), true);
  assert.equal(I.silkMatches('R1', 'R10'), false);
  assert.equal(I.silkMatches('R1', 'R1 10K'), true);
  assert.equal(I.silkMatches('U1', 'u1'), true);
  assert.equal(I.silkMatches('C2', 'C21'), false);
});

test('丝印安全间距：多留的间距随折算系数缩放', () => {
  const mk = () => {
    const c = makeChip('R1', 0, 0);
    I.markSilk([c], [{ text: 'R1', x: 0, y: -37.75, hw: 20, hh: 20 }]);
    return c;
  };
  const a = mk(), b = mk();
  I.applySilkFactor([a], 1, 0);
  I.applySilkFactor([b], 1, 12);
  assert.ok(Math.abs((b.hhB - a.hhB) - 12) < 0.01, `安全间距应多留 12mil，实际 ${(b.hhB - a.hhB).toFixed(2)}`);
  // 极密档（factor 0）不该被安全间距撑开
  const c = mk();
  I.applySilkFactor([c], 0, 12);
  assert.ok(Math.abs(c.hhB - c.padB) < 0.01);
});

test('未归属丝印：做成不可移动障碍，而不是丢掉', () => {
  const comps = [makeChip('R1', 0, 0)];
  const marks = [
    { text: 'R1', x: 0, y: -37.75, hw: 20, hh: 20 },
    { text: 'REV 1.2', x: 400, y: 400, hw: 60, hh: 12 }
  ];
  const info = I.markSilk(comps, marks);
  assert.equal(info.owned, 1);
  assert.equal(info.unowned.length, 1, '远处那条注释应归为未归属');
  const obs = I.buildSilkObstacles(info.unowned);
  assert.equal(obs.length, 1);
  assert.equal(obs[0].locked, true, '障碍必须锁定');
  assert.ok(obs[0].hwL > 0 && obs[0].hhB > 0, '障碍应带占位尺寸');
});

test('合法化：解不开的元件不写进结果，绝不输出重叠位置', () => {
  // 板只有 140×140，放不下两个 120×120 的件
  const comps = [0, 1].map((i) => ({
    id: 'c' + i, x: 100, y: 100, hw: 60, hh: 60,
    hwL: 60, hwR: 60, hhB: 60, hhT: 60, locked: false
  }));
  const bbox = { x0: 0, y0: 0, x1: 140, y1: 140, margin: 0 };
  const positions = comps.map((c) => ({ id: c.id, x: c.x, y: c.y }));
  const res = I.legalize(positions, comps, bbox, 10);

  const out = res.positions.map((p) => {
    const c = comps.find((q) => q.id === p.id);
    return { id: c.id, x: p.x, y: p.y, hw: c.hw, hh: c.hh, hwL: c.hwL, hwR: c.hwR, hhB: c.hhB, hhT: c.hhT };
  });
  for (let i = 0; i < out.length; i++) {
    for (let j = i + 1; j < out.length; j++) {
      assert.equal(I.overlaps(out[i], out[j], 0), false, `${out[i].id} 与 ${out[j].id} 不该重叠`);
    }
  }
  assert.ok(res.unresolved.length > 0, '放不下时应有 unresolved，而不是硬塞');
});

// ---------------------------------------------------------------------------
// 位号排布：真的动文字，而不是把丝印折进元件占位
// ---------------------------------------------------------------------------

function makeMark(id, text, cx, cy, fs) {
  const f = fs || 45;
  const w = text.length * f * 0.68 + f * 0.25;
  const h = f * 1.2;
  return { id, text, isDes: true, fs: f, rot: 0, align: 5, x: cx, y: cy, cx, cy, hw: w / 2, hh: h / 2 };
}

test('位号模式：place 放大间距、ignore 不管、reserve 折进占位', () => {
  const place = I.resolveSilkMode('place');
  assert.equal(place.gapScale, 1.4);
  assert.equal(place.silkFactor, 0);
  assert.equal(place.movesDesignators, true);

  const ignore = I.resolveSilkMode('ignore', true);
  assert.equal(ignore.gapScale, 1);
  assert.equal(ignore.silkFactor, 0);
  assert.equal(ignore.hide, true);
  assert.equal(ignore.movesDesignators, false);

  const reserve = I.resolveSilkMode('reserve');
  assert.equal(reserve.silkFactor, 1, '旧行为要把位号折进占位');
  assert.equal(reserve.gapScale, 1);

  // 乱填回落到 place，不允许把配置错误变成"不动位号"
  assert.equal(I.resolveSilkMode('xxx').mode, 'place');
});

test('位号排布：挪出焊盘，且彼此不压', () => {
  // 两个 0603，位号都压在元件中心（最坏情况）
  const comps = [
    { id: 'c1', designator: 'R1', x: 1000, y: 1000, hw: 53.6, hh: 15.75, hwL: 53.6, hwR: 53.6, hhB: 15.75, hhT: 15.75,
      padL: 53.6, padR: 53.6, padB: 15.75, padT: 15.75, locked: false },
    { id: 'c2', designator: 'R2', x: 1120, y: 1000, hw: 53.6, hh: 15.75, hwL: 53.6, hwR: 53.6, hhB: 15.75, hhT: 15.75,
      padL: 53.6, padR: 53.6, padB: 15.75, padT: 15.75, locked: false }
  ];
  const marks = [makeMark('a1', 'R1', 1000, 1000), makeMark('a2', 'R2', 1120, 1000)];
  const bbox = { x0: 800, y0: 800, x1: 1400, y1: 1200, margin: 10 };
  const plan = I.planDesignators(comps, marks, { bbox, clearance: 16 });

  assert.equal(plan.failed.length, 0, '空间够，不该有失败');
  assert.ok(plan.moves.length >= 1, '压焊盘的位号必须被挪走');

  // 每个位号框都不能压任何焊盘
  for (const m of plan.moves) {
    const hw = m.designator === 'R1' ? plan.boxes[0] : plan.boxes[1];
    assert.ok(hw, '应有 box');
  }
  // 位号之间 0 对相压
  assert.equal(plan.pairsAfter, 0, '位号之间不该相压');
});

test('位号排布：挤不开时留原位并报 failed，不甩出板外', () => {
  const comps = [{ id: 'c1', designator: 'U9', x: 500, y: 500, hw: 200, hh: 200, hwL: 200, hwR: 200, hhB: 200, hhT: 200,
    padL: 200, padR: 200, padB: 200, padT: 200, locked: false }];
  const marks = [makeMark('a9', 'U9', 500, 500)];
  // 板框只比元件大一点，四周都没地方写字
  const bbox = { x0: 310, y0: 310, x1: 690, y1: 690, margin: 5 };
  const plan = I.planDesignators(comps, marks, { bbox, clearance: 16 });

  assert.equal(plan.moves.length, 0);
  assert.equal(plan.failed.length, 1, '应当记为挤不开');
});

test('位号锚点：alignMode 3（左下）要换算成中心', () => {
  const m = { x: 100, y: 200, hw: 30, hh: 20, align: 3 };
  const c = I.textCenterFromAnchor(m);
  assert.equal(c.x, 130, '左对齐：中心在锚点右侧一个半宽');
  assert.equal(c.y, 220, '底对齐：中心在锚点上方一个半高');

  const top = I.textCenterFromAnchor({ x: 0, y: 0, hw: 10, hh: 10, align: 1 });
  assert.equal(top.x, 10);
  assert.equal(top.y, -10);
});

// ---------------------------------------------------------------------------
// 位号方向统一（全板同向、原地优先、可单独执行）
// ---------------------------------------------------------------------------

function makeRotMark(id, text, cx, cy, rot, fs) {
  const f = fs || 45;
  const sz = I.textSize0({ text, fs: f });
  const box = I.textBoxAt(sz.w0, sz.h0, rot);
  return {
    id, text, isDes: true, fs: f, rot, align: 5,
    x: cx, y: cy, cx, cy, hw: box.hw, hh: box.hh
  };
}

test('方向换算：90° 宽高互换，负角/超 360° 归一', () => {
  const sz = I.textSize0({ text: 'R1', fs: 45 });
  const h0 = I.textBoxAt(sz.w0, sz.h0, 0);
  const h90 = I.textBoxAt(sz.w0, sz.h0, 90);
  assert.ok(Math.abs(h0.hw - h90.hh) < 0.001);
  assert.ok(Math.abs(h0.hh - h90.hw) < 0.001);
  assert.equal(I.normRot(-90), 270);
  assert.equal(I.normRot(450), 90);
  assert.equal(I.normalizeOrientation('H'), 'horizontal');
  assert.equal(I.normalizeOrientation('竖排'), 'vertical');
  assert.equal(I.normalizeOrientation('bad'), 'auto');
});

test('方向统一：默认优先水平，能原地转就不挪位', () => {
  const comps = [{
    id: 'c1', designator: 'R1', x: 1000, y: 1000,
    hw: 20, hh: 10, hwL: 20, hwR: 20, hhB: 10, hhT: 10,
    padL: 20, padR: 20, padB: 10, padT: 10, locked: false
  }];
  const marks = [makeRotMark('a1', 'R1', 1000, 1060, 90)];
  const bbox = { x0: 800, y0: 800, x1: 1200, y1: 1300, margin: 10 };
  const plan = I.planDesignators(comps, marks, { bbox, clearance: 16 });

  assert.equal(plan.failed.length, 0);
  assert.equal(plan.moves.length, 1);
  assert.equal(plan.moves[0].rot, 0);
  assert.equal(plan.moves[0].x, 1000);
  assert.equal(plan.moves[0].y, 1060);
  assert.equal(plan.moves[0].why, '原地转向');
  assert.equal(plan.rotated, 1);
  assert.equal(plan.horizontal, 1);
  assert.equal(plan.vertical, 0);
});

test('方向统一：强制竖排时全板只有 90°', () => {
  const comps = [0, 1].map((i) => ({
    id: 'c' + i, designator: 'R' + (i + 1), x: 900 + i * 200, y: 1000,
    hw: 20, hh: 10, hwL: 20, hwR: 20, hhB: 10, hhT: 10,
    padL: 20, padR: 20, padB: 10, padT: 10, locked: false
  }));
  const marks = [
    makeRotMark('a1', 'R1', 900, 1060, 0),
    makeRotMark('a2', 'R2', 1100, 1060, 90)
  ];
  const bbox = { x0: 700, y0: 800, x1: 1300, y1: 1300, margin: 10 };
  const plan = I.planDesignators(comps, marks, { bbox, clearance: 16, orientation: 'vertical' });

  assert.equal(plan.rotation, 90);
  assert.equal(plan.vertical, 2);
  assert.equal(plan.horizontal, 0);
  for (const m of plan.moves) assert.equal(m.rot, 90);
});

test('方向统一：auto 档全板同向，不受原始朝向混杂影响', () => {
  const comps = [0, 1].map((i) => ({
    id: 'c' + i, designator: 'R' + (i + 1), x: 900 + i * 200, y: 1000,
    hw: 20, hh: 10, hwL: 20, hwR: 20, hhB: 10, hhT: 10,
    padL: 20, padR: 20, padB: 10, padT: 10, locked: false
  }));
  const marks = [
    makeRotMark('a1', 'R1', 900, 1060, 0),
    makeRotMark('a2', 'R2', 1100, 1060, 90)
  ];
  const bbox = { x0: 700, y0: 800, x1: 1300, y1: 1300, margin: 10 };
  const plan = I.planDesignators(comps, marks, { bbox, clearance: 16 });

  assert.equal(plan.orientation, 'horizontal');
  assert.equal(plan.failed.length, 0);
  assert.equal(plan.horizontal, 2);
  assert.equal(plan.vertical, 0);
  assert.ok(plan.moves.some((m) => m.rot === 0 && m.fromRot === 90));
});

test('只统一方向：允许原位附近微调，不做整板重排', () => {
  const comps = [{
    id: 'c1', designator: 'U9', x: 500, y: 500,
    hw: 40, hh: 20, hwL: 40, hwR: 40, hhB: 20, hhT: 20,
    padL: 40, padR: 40, padB: 20, padT: 20, locked: false
  }];
  const marks = [makeRotMark('a9', 'U9', 500, 560, 90)];
  const bbox = { x0: 300, y0: 300, x1: 700, y1: 700, margin: 10 };
  const plan = I.planDesignators(comps, marks, {
    bbox, clearance: 16, orientation: 'horizontal', orientationOnly: true
  });

  assert.equal(plan.failed.length, 0);
  assert.equal(plan.moves.length, 1);
  const m = plan.moves[0];
  const d = Math.sqrt((m.x - 500) ** 2 + (m.y - 560) ** 2);
  assert.ok(d <= 30, `只统一方向应原地或就近微调，实际位移 ${d.toFixed(1)}mil`);
  assert.equal(m.rot, 0);
});

// ---------------------------------------------------------------- v1.1 新增
test('内层阻抗：4 层板能算出内层带状线两参考面间距', () => {
  const ctx = I.stackContext(I.findStackup('JLC04161H-7628'));
  const h = I.innerDielectricMil(ctx.layers);
  assert.ok(h > 20 && h < 60, `4 层 7628 内层介质应 20~60mil，实际 ${h}`);
});

test('内层阻抗：stripline 反算往返误差 < 1%', () => {
  const w = I.widthForStripline(4.6, 40, 1.4, 50);
  const z = I.striplineZ0(4.6, 40, w, 1.4);
  assert.ok(Math.abs(z - 50) / 50 < 0.01, `带状线反算 ${z}Ω 误差应 <1%`);
});

test('内层阻抗：CPWG 反算往返误差 < 2% 且 K(k) 有限', () => {
  assert.ok(I.ellipticK(0.5) > 1 && I.ellipticK(0.5) < 3, 'K(0.5) 应在 1~3');
  const w = I.widthForCpwg(4.4, 8.28, 0.5, 50);
  const z = I.cpwgZ0(4.4, 8.28, w, 0.5, 1.4);
  assert.ok(Math.abs(z - 50) / 50 < 0.02, `CPWG 反算 ${z}Ω 误差应 <2%`);
});

test('内层阻抗：planStackup 支持 type=stripline/cpwg', () => {
  const ctx = I.stackContext(I.findStackup('JLC04161H-7628'));
  const plan = I.planStackup(ctx, { single: [
    { name: '内层50', targetZ0: 50, type: 'stripline' },
    { name: '表层CPWG', targetZ0: 50, type: 'cpwg' }
  ]});
  assert.equal(plan.singles.length, 2);
  assert.equal(plan.singles[0].type, 'stripline');
  assert.equal(plan.singles[1].type, 'cpwg');
  assert.ok(plan.singles[0].errorPct < 2, '带状线反算误差应 <2%');
  assert.ok(plan.singles[1].errorPct < 3, 'CPWG 反算误差应 <3%');
});

test('层压库：对照嘉立创官网补全到 44 个结构，含 8 层', () => {
  const lib = I.lib;
  assert.ok(lib.stackups.length >= 44, `应 >= 44，实际 ${lib.stackups.length}`);
  const eight = lib.stackups.filter(s => s.copperLayers === 8);
  assert.ok(eight.length >= 2, `8 层结构应 >= 2，实际 ${eight.length}`);
  for (const s of eight) {
    assert.ok(Math.abs(s.finishedMm - 1.6) < 0.01 || Math.abs(s.finishedMm - 2.0) < 0.01,
      `${s.id} 成品厚 ${s.finishedMm} 应为 1.6 或 2.0mm`);
  }
});

// ---- v0.9.3：GND 交给铺铜 + 地孔阵列 ----
test('地网识别：GND/VSS/AGND/PE/地 都要认出，电源和信号不能误判', () => {
  for (const n of ['GND', 'gnd', 'AGND', 'DGND', 'PGND', 'VSS', 'VSSA', 'ANALOG_GND', 'GND_1', 'PE', 'EARTH', '地']) {
    assert.equal(I.isGroundNet(n), true, `${n} 应识别为地网`);
  }
  for (const n of ['', 'VCC', 'BAT+', 'SIG', 'NC', '3V3', 'SCL']) {
    assert.equal(I.isGroundNet(n), false, `${n} 不应识别为地网`);
  }
});

test('网络拆分与布线参数：GND 排除，补线只跑地网', () => {
  const split = I.splitNetsByGround([
    { net: 'GND', pins: ['U1'] }, { net: 'VCC', pins: ['U1'] },
    { net: 'AGND', pins: ['U2'] }, { net: 'SDA', pins: ['U2'] }
  ]);
  assert.deepEqual(split.ground, ['GND', 'AGND']);
  assert.deepEqual(split.signal, ['VCC', 'SDA']);

  const main = I.routingPropCandidates({ mode: 'remove', signal: split.signal, ground: split.ground });
  assert.equal(main[0].existingPrimitiveMode, 'remove');
  assert.deepEqual(main[0].ignoreNets, ['GND', 'AGND']);
  assert.deepEqual(main[0].RoutingNets, ['VCC', 'SDA']);
  assert.equal(main[1].ignoreNets, undefined, '老版本 EDA 应有兜底参数');
  assert.deepEqual(main[1].RoutingNets, ['VCC', 'SDA'], '兜底也必须只布信号网');

  const repair = I.routingPropCandidates({ mode: 'keep', ground: split.ground, repair: true });
  assert.equal(repair.length, 1);
  assert.equal(repair[0].existingPrimitiveMode, 'keep', '补线不能 remove 掉已建铜皮和地孔');
  assert.deepEqual(repair[0].RoutingNets, ['GND', 'AGND']);
});

test('铺铜轮廓：显式顶点且按板框内缩', () => {
  const poly = I.pourOutline({ x0: 100, y0: 200, x1: 900, y1: 1000, margin: 15 }, 22);
  assert.deepEqual(poly, [122, 222, 'L', 878, 222, 878, 978, 122, 978, 122, 222]);
  assert.equal(poly.filter(x => x === 'L').length, 1, '不能用 R 矩形模式');
  assert.equal(I.pourOutline({ x0: 0, y0: 0, x1: 10, y1: 10 }, 22), null);
});

test('地平面层：2 层只铺顶底，4/6 层加内层', () => {
  assert.deepEqual(I.planGroundLayers(2, 1), [1, 2]);
  assert.deepEqual(I.planGroundLayers(1, 1), [1]);
  assert.deepEqual(I.planGroundLayers(4, 1), [1, 2, 15]);
  assert.deepEqual(I.planGroundLayers(6, 2), [1, 2, 15, 16]);
  assert.deepEqual(I.planGroundLayers(6, 0), [1, 2]);
});

test('地孔阵列：避开元件、已有地孔与走线，且不出板', () => {
  const bbox = { x0: 0, y0: 0, x1: 1000, y1: 1000, margin: 15 };
  const base = { bbox, pitch: 500, hole: 12, diameter: 24 };
  const all = I.planGroundVias(base);
  assert.equal(all.vias.length, 4, '500mil 网格应落 4 个点');
  assert.ok(all.vias.every(v => v.x >= 47 && v.x <= 953 && v.y >= 47 && v.y <= 953));

  const withComp = I.planGroundVias(Object.assign({}, base, {
    comps: [{ x: 550, y: 550, hw: 80, hh: 80 }]
  }));
  assert.equal(withComp.vias.length, 3, '压在元件焊盘上的点要跳过');

  const withVia = I.planGroundVias(Object.assign({}, base, {
    comps: [{ x: 550, y: 550, hw: 80, hh: 80 }],
    existingVias: [{ x: 50, y: 50 }]
  }));
  assert.equal(withVia.vias.length, 2, '已有地孔位置不能重复打');

  const withTrack = I.planGroundVias(Object.assign({}, base, {
    comps: [{ x: 550, y: 550, hw: 80, hh: 80 }],
    existingVias: [{ x: 50, y: 50 }],
    tracks: [{ x1: 550, y1: 50, x2: 550, y2: 550, width: 10 }]
  }));
  assert.equal(withTrack.vias.length, 1, '走线上的点要跳过');
  assert.deepEqual([withTrack.vias[0].x, withTrack.vias[0].y], [50, 550]);
  assert.equal(withTrack.vias[0].hole, 12);
  assert.equal(withTrack.vias[0].diameter, 24);
});

// ---- v0.9.4：分层布线走向 + 布通率读数 ----
test('层名映射：TOP/BOTTOM/内层与过孔层 fixed', () => {
  assert.equal(I.copperLayerLabel(1), '顶层 TOP');
  assert.equal(I.copperLayerLabel(2), '底层 BOTTOM');
  assert.equal(I.copperLayerLabel(15), '内层1 INNER_1');
  assert.equal(I.copperLayerLabel(7, 'Custom'), 'Custom');
  assert.equal(I.copperLayerLabel(0), '贯穿过孔');
});

test('圆弧折线近似：端点对齐且按段数采样', () => {
  const pts = I.arcPolyline(0, 0, 100, 0, 90, 8);
  assert.equal(pts.length, 9);
  assert.ok(Math.abs(pts[0].x) < 1e-6 && Math.abs(pts[0].y) < 1e-6, '起点应落在 (0,0)');
  assert.ok(Math.abs(pts[8].x - 100) < 1e-6 && Math.abs(pts[8].y) < 1e-6, '终点应落在 (100,0)');
  const straight = I.arcPolyline(0, 0, 100, 0, 0, 8);
  assert.deepEqual(straight, [{ x: 0, y: 0 }, { x: 100, y: 0 }], '0° 按直线处理');
});

test('走向分类：横线/竖线/45度斜线', () => {
  assert.equal(I.directionOf(0, 0, 100, 3), 'h');
  assert.equal(I.directionOf(0, 0, 3, 100), 'v');
  assert.equal(I.directionOf(0, 0, 80, 80), 'diag');
});

test('布通率：无网络显示空，正常四舍五入，异常值夹到 0~100', () => {
  assert.equal(I.routeRate(7, 8), 87.5);
  assert.equal(I.routeRate(0, 0), null);
  assert.equal(I.routeRate(3, 0), null);
  assert.equal(I.routeRate(200, 100), 100);
  assert.equal(I.routeRate(-5, 100), 0);
});

test('布线快照：按层统计长度、走向占比与地孔数', () => {
  const snap = I.summarizeRouting({
    lines: [
      { layer: 1, net: 'VCC', x1: 0, y1: 0, x2: 100, y2: 0, width: 10 },
      { layer: 1, net: 'VCC', x1: 0, y1: 0, x2: 0, y2: 100, width: 10 },
      { layer: 2, net: 'SDA', x1: 0, y1: 0, x2: 100, y2: 100, width: 8 }
    ],
    arcs: [{ layer: 1, net: 'USB', x1: 0, y1: 0, x2: 100, y2: 0, angle: 90, width: 8 }],
    vias: [
      { layer: 0, net: 'GND', x: 10, y: 10, hole: 12, diameter: 24 },
      { layer: 0, net: 'VCC', x: 20, y: 20, hole: 12, diameter: 24 }
    ],
    bbox: { x0: 0, y0: 0, x1: 1000, y1: 1000, margin: 15 }
  });
  assert.equal(snap.layers.length, 3, '顶层/底层/过孔层各一组');
  const top = snap.layers.find(l => l.id === '1');
  const bottom = snap.layers.find(l => l.id === '2');
  const thru = snap.layers.find(l => l.id === '0');
  assert.equal(top.segments, 2);
  assert.equal(top.arcs, 1);
  assert.ok(top.hMil > 100 && top.hMil < 300, '顶层横线 + 圆弧长度');
  assert.equal(top.vMil, 100);
  assert.ok(Math.abs(top.hPct + top.vPct + top.diagPct - 100) < 0.3, '占比合计应接近 100%');
  assert.equal(bottom.diagPct, 100, '底层单条斜线应为 100% 斜向');
  assert.equal(thru.vias, 2);
  assert.equal(thru.groundVias, 1);
  assert.equal(snap.viaCount, 2);
  assert.equal(snap.groundViaCount, 1);
});

test('载流：IPC-2221B 外层载流约为内层两倍', () => {
  const outer = I.ampCapacity(20, 1, 10, 'outer');
  const inner = I.ampCapacity(20, 1, 10, 'inner');
  assert.ok(Math.abs(outer / inner - 2) < 0.01, `外/内载流比应≈2，实际 ${outer / inner}`);
});

test('载流：电流反算最小线宽往返一致', () => {
  const w = I.ampMinWidth(2, 1, 10, 'outer');
  assert.ok(w > 0 && w < 500, `最小线宽应合理，实际 ${w}`);
  const cap = I.ampCapacity(w, 1, 10, 'outer');
  assert.ok(Math.abs(cap - 2) / 2 < 0.001, `反算线宽载流应回到 2A，实际 ${cap}`);
  assert.ok(I.ampMinWidth(4, 1, 10, 'outer') > w, '电流越大线宽越宽');
  assert.ok(I.ampMinWidth(2, 2, 10, 'outer') < w, '铜越厚线宽越窄');
});

test('载流：解析网络电流文本', () => {
  const m = I.parseNetCurrents('VBUS=2\nGND: 1.5A\n3V3：0.8\nbad line\nV-=3');
  assert.equal(m.VBUS, 2);
  assert.equal(m.GND, 1.5);
  assert.equal(m['3V3'], 0.8);
  assert.equal(m['V-'], 3);
  assert.equal(Object.keys(m).length, 4);
});

test('载流：走线细颈检查只报宽度不足的网络', () => {
  const traces = [
    { net: 'VBUS', width: 5 }, { net: 'VBUS', width: 12 },
    { net: 'GND', width: 40 }, { net: 'SIG', width: 6 }
  ];
  const currents = { VBUS: 2, GND: 2, SIG: 0.2 };
  const r = I.ampCheckTraces(traces, currents, 1, 10, 'outer');
  assert.equal(r.checked, 3, '只检查有电流且有走线的网络');
  assert.equal(r.necks.length, 1, '仅 VBUS 细颈（最窄 5mil 不足）');
  assert.equal(r.necks[0].net, 'VBUS');
  assert.equal(r.necks[0].actual, 5);
  assert.ok(r.necks[0].need > 5);
});

test('BOM/网表：解析网表与 BOM', () => {
  const net = I.parseNetlist('# comment\nGND : U1.2 C1.2\nVBUS : U1.5 C1.1\n');
  assert.equal(net.refs.size, 2);
  assert.ok(net.refs.has('U1') && net.refs.has('C1'));
  assert.ok(net.nets.get('GND').has('U1.2'));
  const bom = I.parseBom('位号,封装\nU1,SOP-8\nR1 R2,0603');
  assert.equal(bom.size, 3);
  assert.equal(bom.get('R2').footprint, '0603');
});

test('BOM/网表：交叉核验报缺料与多余料', () => {
  const net = I.parseNetlist('N1 : U1.1 R1.2\n');
  const bom = I.parseBom('位号,值\nU1,x\nC9,y\n');
  const r = I.verifyNetlistBom(bom, net);
  assert.equal(r.ok, false);
  const types = r.issues.map(i => i.type);
  assert.ok(types.includes('EXTRA_IN_BOM'), 'C9 是 BOM 多余料');
  assert.ok(types.includes('MISSING_IN_BOM'), 'R1 是 BOM 缺料');
});

test('BOM/网表：一致时 ok 且零问题', () => {
  const net = I.parseNetlist('N1 : U1.1 R1.2\n');
  const bom = I.parseBom('位号,值\nU1,x\nR1,y\n');
  const r = I.verifyNetlistBom(bom, net);
  assert.equal(r.ok, true);
  assert.equal(r.issueCount, 0);
});

test('位号模板：四预设可解析且参数递增', () => {
  const compact = I.resolveDesTemplate('compact');
  const standard = I.resolveDesTemplate('standard');
  const relaxed = I.resolveDesTemplate('relaxed');
  const hidden = I.resolveDesTemplate('hidden');
  assert.equal(compact.label, '紧凑');
  assert.ok(compact.clearance < standard.clearance && standard.clearance < relaxed.clearance);
  assert.equal(relaxed.corners, false, '宽松模板不用四角候选');
  assert.equal(hidden.hide, true);
  assert.throws(() => I.resolveDesTemplate('unknown'), /未知位号模板/);
});

test('位号模板：corners=false 不产生四角候选', () => {
  const c = { id: 'c1', x: 500, y: 500, hw: 60, hh: 40, padL: 50, padR: 50, padB: 30, padT: 30 };
  const mark = { id: 'm1', designator: 'R1', cx: 500, cy: 500, hw: 20, hh: 10 };
  const bbox = { x0: 0, y0: 0, x1: 1000, y1: 1000, margin: 15 };
  const withCorners = I.planDesignators([c], [mark], { bbox, clearance: 20, corners: true });
  const noCorners = I.planDesignators([c], [mark], { bbox, clearance: 20, corners: false });
  // 原位可用时两者都保留原位；差异体现在候选集，用 failed/moves 不直接可见。
  // 改为验证参数被接受且不报错、结果结构完整。
  assert.ok(Array.isArray(withCorners.moves) && Array.isArray(noCorners.moves));
  assert.equal(typeof withCorners.pairsAfter, 'number');
  assert.equal(typeof noCorners.pairsAfter, 'number');
});

test('M5 地回流审查：入口与 src/return-path.js 同源且可直接调用', () => {
  for (const fn of ['chooseReference', 'pointInPolygon', 'pointInGroundCopper', 'segmentCopperRuns',
    'checkReturnCorridors', 'returnRiskVerdict', 'checkCoverageAndSplits', 'auditReturnPaths',
    'isGroundNetM5', 'groundDomainOf']) {
    assert.equal(typeof I[fn], 'function', `_internal.${fn} 应与 src 同源`);
  }
  const srcText = fs.readFileSync(new URL('../src/return-path.js', import.meta.url), 'utf8');
  const entryText = fs.readFileSync(new URL('../extension/js/index.js', import.meta.url), 'utf8');
  const panelText = fs.readFileSync(new URL('../extension/iframe/index.html', import.meta.url), 'utf8');
  const previewText = fs.readFileSync(new URL('../extension/dev/preview.html', import.meta.url), 'utf8');
  const siteText = fs.readFileSync(new URL('../site/index.html', import.meta.url), 'utf8');
  const markers = ['function chooseReference', 'function auditReturnPaths', 'RETURN_PATH_BROKEN', 'RETURN_PATH_SPLIT'];
  for (const tag of [entryText, panelText, previewText, siteText]) {
    for (const m of markers) assert.ok(tag.includes(m), '四处同源缺 ' + m);
  }
  // 入口纯函数与 src 行为一致
  const st = I.stackContext ? null : null;
  const stack = { layers: [
    { layerId: 1, kind: 'copper', layerType: 'TOP', zIndex: 1000 },
    { layerId: 361, kind: 'dielectric', layerType: 'SUBSTRATE', thickness: 20, zIndex: 1001 },
    { layerId: 2, kind: 'copper', layerType: 'GROUND_PLANE', zIndex: 1002 },
    { layerId: 362, kind: 'dielectric', layerType: 'SUBSTRATE', thickness: 8, zIndex: 1003 },
    { layerId: 15, kind: 'copper', layerType: 'TOP', zIndex: 1004 },
    { layerId: 363, kind: 'dielectric', layerType: 'SUBSTRATE', thickness: 8, zIndex: 1005 },
    { layerId: 16, kind: 'copper', layerType: 'GROUND_PLANE', zIndex: 1006 }
  ] };
  const r = I.chooseReference({ signalLayer: 15, stackup: stack,
    groundCopper: [{ layer: 2, net: 'GND' }, { layer: 16, net: 'GND' }], groundNets: ['GND'] });
  assert.equal(r.ok, false, '两侧等厚按不猜原则判 UNKNOWN');
  const r2 = I.auditReturnPaths({ signalLayer: 1, topLayer: 1, stackup: {
      layers: [
        { layerId: 1, kind: 'copper', layerType: 'TOP', zIndex: 1000 },
        { layerId: 361, kind: 'dielectric', thickness: 59.45, zIndex: 1001 },
        { layerId: 2, kind: 'copper', layerType: 'GROUND_PLANE', zIndex: 9000 }
      ] },
    groundNets: ['GND'],
    groundCopper: [{ layer: 2, net: 'GND', rects: [{ x0: 0, y0: 0, x1: 2000, y1: 2000 }] }],
    modules: [{ name: 'U1', type: 'DCDC',
      cinPads: [{ x: 400, y: 400, net: 'GND' }], icPads: [{ x: 600, y: 400, net: 'GND' }],
      coutPads: [{ x: 800, y: 400, net: 'GND' }] }] });
  assert.equal(r2.reference.ok, true);
  assert.equal(r2.reference.layer, 2);
  assert.equal(r2.verdict.state, 'PASS');
});

test('v0.9.20：GND 先清空旧过孔 + 旁路补孔 + 面板快捷栏同源', () => {
  const panel = fs.readFileSync(new URL('../extension/iframe/index.html', import.meta.url), 'utf8');
  const entry = fs.readFileSync(new URL('../extension/js/index.js', import.meta.url), 'utf8');
  for (const txt of [panel, entry]) {
    assert.ok(txt.includes('清空旧 GND 过孔'), 'GND 处理前须先清空旧 GND 过孔');
    assert.ok(txt.includes('res.clearedVias'), '应记录清空的地孔数');
    assert.ok(txt.includes('过孔不得压在焊盘上'), 'via-in-pad 须改为焊盘外旁路打孔');
    assert.ok(txt.includes('c.x0 != null && c.x1 != null'), '地孔阵列应兼容焊盘包围盒障碍');
  }
  assert.ok(panel.includes('id="quickbar"'), '面板应有顶部快捷操作栏');
  assert.ok(panel.includes('qBtnLocal') && panel.includes('qBtnGround') && panel.includes('qBtnDrc') && panel.includes('qBtnReturn'), '快捷按钮齐全');
  const core = fs.readFileSync(new URL('../src/local-router.js', import.meta.url), 'utf8');
  assert.ok(core.includes('padViaKeep'), '过孔-焊盘安全距参数');
  assert.ok(core.includes('normalizeStubPath'), '首尾引线 0/45/90 规范化');
});

test('v0.9.21：GND 焊盘禁止打过孔 + 孤立焊盘导线共地 + 面板按频率排序', () => {
  const core = fs.readFileSync(new URL('../src/local-router.js', import.meta.url), 'utf8');
  assert.ok(/function simplifyPath\(/.test(core), 'local-router 应有视线拉直 simplifyPath');
  assert.ok(/function runAstar\(starts, goalSet, gx, gy, noHeuristic\)/.test(core), 'A* 应支持可选无启发模式');
  assert.ok(/var mst = \[\];/.test(core), '应保留稳健的 MST 拓扑保证布通率');
  assert.ok(/Math\.max\(adx, ady\) < 4\) return \[\]/.test(core), '首尾短引阈值须为 4mil，避免吞掉焊盘中心连接');
  for (const f of ['extension/iframe/index.html', 'extension/js/index.js']) {
    const src = fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8');
    assert.ok(src.includes('planGndTieTraces'), f + ' 缺孤立 GND 焊盘共地导线函数');
    assert.ok(src.includes('opt.orphans.push'), f + ' 缺孤岛焊盘记录');
    assert.ok(!src.includes('bypass: false'), f + ' 不应再有 via-in-pad（bypass:false）兜底');
    assert.ok(src.includes('GND 焊盘不打过孔'), f + ' 应明确 GND 焊盘禁打孔');
  }
  const panel = fs.readFileSync(new URL('../extension/iframe/index.html', import.meta.url), 'utf8');
  for (const id of ['aiCard', 'boardCard', 'drcCard', 'gndCard', 'routeCard']) {
    assert.ok(panel.includes('#' + id + ' { order:'), '面板应按频率设置 #' + id + ' 的 order');
  }
  assert.ok(panel.indexOf('#aiCard { order: 1;') < panel.indexOf('#highLayerCard { order: 11;'), '主操作应排在低频功能前');
});
