/**
 * CLI 验证 harness（不打包进 .eext）
 *
 * 用法：把扩展入口和本文件拼起来，然后用官方 CLI 在真实编辑器里执行：
 *   cat ../js/index.js ./harness.js > /tmp/verify.js
 *   lceda-pro invoke --session <sid> --ext-uuid eda --code-file /tmp/verify.js
 *
 * 依赖入口文件里定义的 `edaEsbuildExportName`。
 */

// ===== 测试 harness（仅用于 CLI 验证，不打包进扩展） =====
const api = edaEsbuildExportName;
const I = api._internal;
const out = {};

// 1) 算法自测：阻抗求解
const z50 = I.microstripZ0(4.4, 30, 12, 1.4);
out.z0_4_4_30_12 = Math.round(z50 * 100) / 100;
out.width_for_50 = I.widthForZ0(4.4, 30, 1.4, 50);
out.err_pct = Math.round(Math.abs(I.microstripZ0(4.4, 30, out.width_for_50, 1.4) - 50) / 50 * 10000) / 100;

// 2) 真实叠层读取
try {
  const st = await eda.pcb_Layer.getStackup();
  out.stackup = { total: st && st.totalThickness, unit: st && st.unit, layers: (st && st.layers || []).map(l => ({ n: l.layerName, kind: l.kind, th: l.thickness, er: l.permittivity })) };
} catch (e) { out.stackupErr = String(e.message || e).slice(0, 120); }

// 3) 端到端：跑一遍规划函数（不弹窗，直接算）
try {
  const p = await eda.dmt_Project.getCurrentProjectInfo();
  let board = null;
  for (const b of (p.data || [])) if (b.pcb) board = b;
  out.project = { name: p.name, pcb: board && board.pcb && board.pcb.name };

  const plan = I.planStackup({ copperLayers: 2, boardThickness: 63, h: 59.45, er: 4.5, targets: [{ net: "单端", targetZ0: 50 }, { net: "差分", targetZ0: 45 }] });
  out.plan = { layers: plan.copperLayers, h: plan.hMil, classes: plan.netClasses };

  // 4) 布局优化算法在真实元件数据上跑一遍
  await eda.dmt_EditorControl.openDocument(board.pcb.uuid);
  await new Promise(r => setTimeout(r, 2500));
  const comps = await eda.pcb_PrimitiveComponent.getAll();
  const list = [];
  const netMap = {};
  for (const c of comps || []) {
    const id = c.getState_PrimitiveId(); const des = c.getState_Designator();
    if (!des) continue;
    list.push({ id, designator: des, x: c.getState_X(), y: c.getState_Y(), hw: 60, hh: 60 });
    const pins = await eda.pcb_PrimitiveComponent.getAllPinsByPrimitiveId(id);
    for (const pn of pins || []) {
      const net = pn.getState_Net && pn.getState_Net();
      if (!net) continue;
      if (!netMap[net]) netMap[net] = { net, pins: [] };
      if (netMap[net].pins.indexOf(id) < 0) netMap[net].pins.push(id);
    }
  }
  const nets = Object.keys(netMap).map(k => netMap[k]);
  out.collected = { comps: list.length, nets: nets.length };
  const before = I.costOf(list, nets, null);
  const res = I.anneal({ comps: list, nets, bbox: null, iterations: 3000, seed: 42 });
  out.optimize = { before: Math.round(before.total), after: Math.round(res.cost), improvePct: Math.round((before.total - res.cost) / before.total * 10000) / 100, moved: res.positions.length };
} catch (e) { out.flowErr = String(e.message || e).slice(0, 200); }

return out;
