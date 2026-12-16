// 极轻量只读探针：只测命名空间存在与 getAll 计数，不跑 DRC/布线等重操作。
var out = {};
var ns = ['pcb_Document','pcb_PrimitiveLine','pcb_PrimitiveArc','pcb_PrimitiveVia','pcb_PrimitivePour','pcb_Drc','pcb_Layer','dmt_Board','dmt_Project'];
out.namespaces = ns.filter(function (k) { return !!(typeof eda !== 'undefined' && eda[k]); });
async function cnt(fn) { try { var a = await fn(); return Array.isArray(a) ? a.length : (a == null ? -1 : typeof a); } catch (e) { return 'ERR:' + String((e && e.message) || e); } }
if (eda.pcb_PrimitiveLine) out.lines = await cnt(function () { return eda.pcb_PrimitiveLine.getAll(); });
if (eda.pcb_PrimitiveArc) out.arcs = await cnt(function () { return eda.pcb_PrimitiveArc.getAll(); });
if (eda.pcb_PrimitiveVia) out.vias = await cnt(function () { return eda.pcb_PrimitiveVia.getAll(); });
if (eda.pcb_PrimitivePour) out.pours = await cnt(function () { return eda.pcb_PrimitivePour.getAll(); });
if (eda.pcb_Drc) {
  out.netClasses = await cnt(function () { return eda.pcb_Drc.getAllNetClasses(); });
  out.diffPairs = await cnt(function () { return eda.pcb_Drc.getAllDifferentialPairs(); });
  out.equalGroups = await cnt(function () { return eda.pcb_Drc.getAllEqualLengthNetGroups(); });
  out.netRules = await cnt(function () { return eda.pcb_Drc.getNetRules(); });
}
return out;
