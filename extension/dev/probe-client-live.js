// 只读实测：客户端打开后在真实工程中验证此前只能 mock 的 API。
// code-file 内容 = async 函数体，直接写语句并 return。
var out = {};
function T(name, fn) {
  return Promise.resolve().then(fn).then(function (v) { out[name] = { ok: true, value: v }; })
    .catch(function (e) { out[name] = { ok: false, error: String((e && e.message) || e) }; });
}
function short(arr) { return Array.isArray(arr) ? arr.length : (arr == null ? -1 : typeof arr); }

await T('edaNamespaces', function () {
  return ['pcb_Document','pcb_PrimitiveLine','pcb_PrimitiveArc','pcb_PrimitiveVia','pcb_PrimitivePour','pcb_Drc','pcb_Layer','dmt_Board','dmt_Project']
    .filter(function (k) { return !!eda[k]; });
});
await T('stackup', async function () {
  if (!eda.pcb_Layer || !eda.pcb_Layer.getStackup) return 'no getStackup';
  var s = await eda.pcb_Layer.getStackup();
  if (s && s.getLayers) s = s.getLayers();
  return Array.isArray(s) ? s.map(function (L) {
    return L && L.getState_Name ? L.getState_Name() : (L && L.name) || String(L);
  }) : String(s);
});
await T('lines', async function () {
  var a = (await eda.pcb_PrimitiveLine.getAll()) || [];
  return { count: a.length, sample: a[0] ? {
    net: a[0].getState_Net && a[0].getState_Net(),
    layer: a[0].getState_Layer && a[0].getState_Layer(),
    width: a[0].getState_LineWidth && a[0].getState_LineWidth(),
    x1: a[0].getState_StartX && a[0].getState_StartX(),
    y1: a[0].getState_StartY && a[0].getState_StartY()
  } : null };
});
await T('arcs', async function () {
  var a = (await eda.pcb_PrimitiveArc.getAll()) || [];
  return { count: a.length, hasAngle: !!(a[0] && a[0].getState_ArcAngle) };
});
await T('vias', async function () {
  var a = (await eda.pcb_PrimitiveVia.getAll()) || [];
  return { count: a.length };
});
await T('pours', async function () {
  var a = (await eda.pcb_PrimitivePour.getAll()) || [];
  return { count: a.length };
});
await T('drcCheckDetailed', async function () {
  var r = await eda.pcb_Drc.checkDetailed({ includeGroups: true });
  return { state: r && r.state, total: r && r.total, keys: r ? Object.keys(r) : [] };
});
await T('netClasses', async function () { return short(await eda.pcb_Drc.getAllNetClasses()); });
await T('diffPairs', async function () { return short(await eda.pcb_Drc.getAllDifferentialPairs()); });
await T('equalGroups', async function () { return short(await eda.pcb_Drc.getAllEqualLengthNetGroups()); });
await T('netRules', async function () { return short(await eda.pcb_Drc.getNetRules()); });
await T('boardInfo', async function () {
  if (!eda.dmt_Board || !eda.dmt_Board.getCurrentBoardInfo) return 'no dmt_Board';
  var r = await eda.dmt_Board.getCurrentBoardInfo();
  return r && r.getState_Name ? r.getState_Name() : Object.keys(r || {});
});
return out;
