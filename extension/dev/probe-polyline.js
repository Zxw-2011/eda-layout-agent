// 探针：核对板框折线读取方式 + 焊盘 bbox + 叠层真实返回
const out = {};

// 1) 当前工程/文档
try {
  const p = await eda.dmt_Project.getCurrentProjectInfo();
  let board = null;
  for (const b of (p.data || [])) if (b.pcb) board = b;
  out.project = { name: p.name, pcbName: board && board.pcb && board.pcb.name };
  if (board) await eda.dmt_EditorControl.openDocument(board.pcb.uuid);
  await new Promise(r => setTimeout(r, 2000));
} catch (e) { out.projErr = String(e.message || e).slice(0, 200); }

// 2) 板框折线：getState_Polygon().getSource()
try {
  const lines = await eda.pcb_PrimitivePolyline.getAll();
  out.lineCount = (lines || []).length;
  const sample = [];
  for (const ln of (lines || [])) {
    const layer = Number(ln.getState_Layer());
    if (layer !== 11) continue;
    const poly = ln.getState_Polygon();
    const src = poly && poly.getSource ? poly.getSource() : null;
    sample.push({ layer, w: ln.getState_LineWidth(), src: JSON.stringify(src).slice(0, 200) });
  }
  out.outline = sample;
} catch (e) { out.polyErr = String(e.message || e).slice(0, 300); }

// 3) 元件焊盘 bbox
try {
  const comps = await eda.pcb_PrimitiveComponent.getAll();
  const rows = [];
  for (const c of (comps || []).slice(0, 4)) {
    const id = c.getState_PrimitiveId();
    const pads = await eda.pcb_PrimitiveComponent.getAllPinsByPrimitiveId(id);
    const px = [], py = [];
    for (const pd of pads || []) { px.push(pd.getState_X()); py.push(pd.getState_Y()); }
    rows.push({
      des: c.getState_Designator(),
      x: c.getState_X(), y: c.getState_Y(), rot: c.getState_Rotation(),
      pads: (pads || []).length,
      spanX: px.length ? Math.max(...px) - Math.min(...px) : 0,
      spanY: py.length ? Math.max(...py) - Math.min(...py) : 0
    });
  }
  out.compSample = rows;
} catch (e) { out.compErr = String(e.message || e).slice(0, 300); }

// 4) 叠层
try {
  const st = await eda.pcb_Layer.getStackup();
  out.stackup = JSON.stringify(st).slice(0, 1500);
} catch (e) { out.stackErr = String(e.message || e).slice(0, 300); }

return out;
