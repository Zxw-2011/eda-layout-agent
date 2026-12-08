/**
 * CLI 验证 harness（不打包进 .eext）
 *
 * 用法：把扩展入口和本文件拼起来，用官方 CLI 在真实编辑器里执行：
 *   cat extension/js/index.js extension/dev/harness.js > /tmp/verify.js
 *   lceda-pro invoke --session <sid> --ext-uuid eda --code-file /tmp/verify.js
 *
 * 覆盖：叠层 / 板框 / 元件真实占位 / 重叠硬约束 / 退火结果 / 合法化 / DRC
 */

const api = edaEsbuildExportName;
const I = api._internal;
const out = { ok: true };

// 1) 纯算法自测
const ctx7628 = I.stackContext(I.findStackup("JLC04161H-7628"));
out.algo = {
  stackupCount: I.lib.stackups.length,
  h7628: Math.round(ctx7628.hMil * 100) / 100,
  er7628: Math.round(ctx7628.er * 100) / 100,
  w50_7628: I.planStackup(ctx7628, { single: [{ name: "50", targetZ0: 50 }] }).singles[0].widthMil,
  outlinePoints: I.polygonPoints([420, 60, "L", 420, 1540, 2020, 1540, 2020, 60, 420, 60]).length,
  minGap: I.MIN_GAP
};

// 2) 合法化：故意把 4 个元件堆在同一点，必须被推开
try {
  const pile = [
    { id: "a", x: 400, y: 400, hw: 40, hh: 40 },
    { id: "b", x: 400, y: 400, hw: 40, hh: 40 },
    { id: "c", x: 400, y: 400, hw: 40, hh: 40 },
    { id: "d", x: 400, y: 400, hw: 40, hh: 40 }
  ];
  const positions = pile.map((p) => ({ id: p.id, x: p.x, y: p.y }));
  const box = { x0: 200, y0: 200, x1: 1200, y1: 1200, margin: 10 };
  const res = I.legalize(positions, pile, box);
  const placed = res.positions.map((p) => {
    const c = pile.find((q) => q.id === p.id);
    return { id: c.id, x: p.x, y: p.y, hw: c.hw, hh: c.hh };
  });
  let pairs = 0;
  for (let i = 0; i < placed.length; i++) {
    for (let j = i + 1; j < placed.length; j++) if (I.overlaps(placed[i], placed[j], 0)) pairs++;
  }
  out.legalize = { placed: placed.length, unresolved: res.unresolved.length, overlapPairs: pairs };
  if (pairs !== 0) out.ok = false;
} catch (e) {
  out.legalizeErr = String((e && e.message) || e).slice(0, 200);
  out.ok = false;
}

// 3) 真实板况 + 退火
try {
  const st = await I.collectState();
  // 与面板默认的「重排位号」一致：元件占位只算焊盘，位号单独排布
  I.applySilkFactor(st.comps, 0, I.SILK_GAP);
  let pairsBefore = 0;
  for (let i = 0; i < st.comps.length; i++) {
    for (let j = i + 1; j < st.comps.length; j++) if (I.overlaps(st.comps[i], st.comps[j], 0)) pairsBefore++;
  }
  out.state = {
    comps: st.comps.length,
    locked: st.comps.filter((c) => c.locked).length,
    nets: st.nets.length,
    bbox: st.bbox ? { w: Math.round(st.bbox.x1 - st.bbox.x0), h: Math.round(st.bbox.y1 - st.bbox.y0) } : null,
    overlapPairsBefore: pairsBefore,
    silk: st.silk ? { marks: st.silk.marks, owned: st.silk.owned, estimated: st.silk.estimated } : null
  };

  const before = I.costOf(st.comps, st.nets, st.bbox);
  const gap = I.MIN_GAP;
  const res = I.anneal({ comps: st.comps, nets: st.nets, bbox: st.bbox, iterations: 24000, seed: 42, gap: gap });

  const byId = {};
  st.comps.forEach((c) => (byId[c.id] = c));
  const afterComps = res.positions.map((p) => {
    const c = byId[p.id];
    return {
      id: p.id, x: p.x, y: p.y,
      hw: c.hw, hh: c.hh,
      hwL: c.hwL, hwR: c.hwR, hhB: c.hhB, hhT: c.hhT,
      locked: c.locked, anchorX: c.anchorX, anchorY: c.anchorY, anchorR: c.anchorR
    };
  });
  const after = I.costOf(afterComps, st.nets, st.bbox);

  let pairsAfter = 0;
  let moved = 0;
  for (let i = 0; i < afterComps.length; i++) {
    for (let j = i + 1; j < afterComps.length; j++) if (I.overlaps(afterComps[i], afterComps[j], 0)) pairsAfter++;
    const c = byId[afterComps[i].id];
    if (!c.locked && (Math.abs(c.x - afterComps[i].x) > 1 || Math.abs(c.y - afterComps[i].y) > 1)) moved++;
  }

  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  afterComps.forEach((c) => {
    const b = I.boxOf(c);
    if (b.x0 < minX) minX = b.x0;
    if (b.x1 > maxX) maxX = b.x1;
    if (b.y0 < minY) minY = b.y0;
    if (b.y1 > maxY) maxY = b.y1;
  });
  const spread = st.bbox ? ((maxX - minX) * (maxY - minY)) / ((st.bbox.x1 - st.bbox.x0) * (st.bbox.y1 - st.bbox.y0)) : null;

  out.anneal = {
    before: Math.round(before.total),
    after: Math.round(after.total),
    dropPct: before.total > 0 ? Math.round(((before.total - after.total) / before.total) * 1000) / 10 : 0,
    overlapAreaAfter: Math.round(after.overlap),
    overlapPairsAfter: pairsAfter,
    outOfBoard: Math.round(after.out),
    moved,
    movable: res.movable,
    rejectedMoves: res.rejected,
    spreadPct: spread == null ? null : Math.round(spread * 1000) / 10
  };
  // overlapArea 含最小间距惩罚，真正的越界判据是「重叠对数」
  if (pairsAfter !== 0) out.ok = false;
} catch (e) {
  out.stateErr = String((e && e.message) || e).slice(0, 300);
  out.ok = false;
}

// 3.5) 位号排布（只算不落）
try {
  const ds = await I.collectState();
  I.applySilkFactor(ds.comps, 0, I.SILK_GAP);
  const desPlan = I.planDesignators(ds.comps, ds.silkMarks || [], { bbox: ds.bbox, clearance: I.SILK_GAP + 4 });
  out.designators = {
    marks: (ds.silkMarks || []).length,
    owned: ds.silk ? ds.silk.owned : null,
    estimated: ds.silk ? ds.silk.estimated : null,
    moved: desPlan.moves.length,
    kept: desPlan.kept,
    failed: desPlan.failed.length,
    pairsAfter: desPlan.pairsAfter
  };
} catch (e) {
  out.desErr = String((e && e.message) || e).slice(0, 200);
  out.ok = false;
}

// 4) DRC
try {
  const drc = await I.drcResult();
  out.drc = { state: drc.state, total: drc.total, failedRules: drc.failedRules, counts: I.summarizeViolations(drc) };
  if (drc.state === "error") out.ok = false;
} catch (e) {
  out.drcErr = String((e && e.message) || e).slice(0, 200);
  out.ok = false;
}

return out;
