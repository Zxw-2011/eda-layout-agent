/**
 * CLI 验证 harness（不打包进 .eext）
 *
 * 用法：把扩展入口和本文件拼起来，然后用官方 CLI 在真实编辑器里执行：
 *   cat extension/js/index.js extension/dev/harness.js > /tmp/verify.js
 *   lceda-pro invoke --session <sid> --ext-uuid eda --code-file /tmp/verify.js
 *
 * 依赖入口文件里定义的 `edaEsbuildExportName`。
 * 这段覆盖的是「读取链路」：叠层 / 板框 / 元件实际占位 / DRC 明细。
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
  outlinePoints: I.polygonPoints([420, 60, "L", 420, 1540, 2020, 1540, 2020, 60, 420, 60]).length
};

// 2) 真实叠层
try {
  const bs = await I.readBoardStack();
  out.boardStack = {
    copperLayers: bs.copperLayers,
    totalMil: Math.round(bs.totalMil * 10) / 10,
    hMil: Math.round(bs.hMil * 10) / 10,
    er: Math.round(bs.er * 100) / 100,
    layerCount: (bs.layers || []).length
  };
  const plan = I.planStackup(bs, {
    single: [{ name: "50", targetZ0: 50 }],
    diff: [{ name: "90", targetZ0: 90, gapMil: 6 }]
  });
  out.boardPlan = {
    single50: plan.singles[0].widthMil,
    singlePractical: plan.singles[0].practical,
    diff90: plan.diffs[0].widthMil
  };
} catch (e) {
  out.boardStackErr = String((e && e.message) || e).slice(0, 200);
  out.ok = false;
}

// 3) 元件 + 板框（这里曾因 getState_StartX 崩掉）
try {
  const st = await I.collectState();
  out.state = {
    comps: st.comps.length,
    locked: st.comps.filter((c) => c.locked).length,
    nets: st.nets.length,
    bbox: st.bbox
      ? {
          w: Math.round(st.bbox.x1 - st.bbox.x0),
          h: Math.round(st.bbox.y1 - st.bbox.y0),
          margin: st.bbox.margin
        }
      : null,
    sample: st.comps.slice(0, 5).map((c) => ({
      des: c.designator,
      hw: Math.round(c.hw * 10) / 10,
      hh: Math.round(c.hh * 10) / 10,
      pads: c.padCount,
      locked: c.locked
    }))
  };
  const before = I.costOf(st.comps, st.nets, st.bbox);
  const res = I.anneal({ comps: st.comps, nets: st.nets, bbox: st.bbox, iterations: 3000, seed: 42 });
  out.optimize = {
    before: Math.round(before.total),
    after: Math.round(res.cost),
    dropPct: before.total > 0 ? Math.round(((before.total - res.cost) / before.total) * 1000) / 10 : 0,
    movable: res.movable
  };
} catch (e) {
  out.stateErr = String((e && e.message) || e).slice(0, 300);
  out.ok = false;
}

// 4) DRC 明细
try {
  const drc = await I.drcResult();
  out.drc = {
    state: drc.state,
    total: drc.total,
    failedRules: drc.failedRules,
    groups: (drc.groups || []).slice(0, 6),
    counts: I.summarizeViolations(drc)
  };
  if (drc.state === "error") out.ok = false;
} catch (e) {
  out.drcErr = String((e && e.message) || e).slice(0, 200);
  out.ok = false;
}

return out;
