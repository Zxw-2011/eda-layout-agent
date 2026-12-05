const out = {};
try {
  const comps = await eda.pcb_PrimitiveComponent.getAll();
  const c = (comps || [])[0];
  const pads = await eda.pcb_PrimitiveComponent.getAllPinsByPrimitiveId(c.getState_PrimitiveId());
  const pd = pads[0];
  const pad = pd.getState_Pad();
  out.des = c.getState_Designator();
  out.padJson = JSON.stringify(pad);
  out.padType = pad && pad.constructor && pad.constructor.name;
} catch (e) { out.err = String(e.message || e); }
return out;
