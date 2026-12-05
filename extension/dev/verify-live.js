/**
 * 安装后的实时自检（必须先安装扩展，并开启「允许外部交互」）
 *
 * 用法：
 *   L="C:/Users/<user>/AppData/Local/Programs/lceda-pro/lceda-pro.exe"
 *   SID=$("$L" session list | python -c "import sys,json;print([x['sessionId'] for x in json.load(sys.stdin)['value'] if x.get('status')=='alive'][0])")
 *   "$L" invoke --session "$SID" --ext-uuid 4f3c8a2e5b7d4d1c9e6a0b3d8f2a7c51 --code-file extension/dev/verify-live.js
 *
 * 期望：opened=true、exists=true、stack 有真实层厚。
 * 若报「extension not found」→ 扩展未安装成功；若 opened=false → 未开启外部交互权限。
 */

const UID = "4f3c8a2e5b7d4d1c9e6a0b3d8f2a7c51";
const PANEL = "live_probe_panel";
const out = {};

function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

// 1) 打开面板
try {
  out.opened = await eda.sys_IFrame.openIFrame("/iframe/index.html", 430, 660, PANEL, {
    title: "AI 布局助手（自检）",
    minimizeButton: true,
    maximizeButton: true
  });
} catch (e) {
  out.openErr = String(e && e.message || e).slice(0, 300);
}

await sleep(1500);

// 2) 面板是否真的存在
try { out.exists = await eda.sys_IFrame.isIFrameAlreadyExist(PANEL); } catch (e) { out.existsErr = String(e.message || e).slice(0, 120); }

// 3) 扩展上下文能否读到板况（面板里调的是同一套 API）
try {
  const st = await eda.pcb_Layer.getStackup();
  out.stack = st && st.layers ? {
    unit: st.unit,
    total: st.totalThickness,
    copper: st.layers.filter(function (l) { return l.kind === "copper"; }).length,
    firstDielectric: st.layers.filter(function (l) { return l.kind === "dielectric"; }).map(function (l) {
      return { th: l.thickness, er: l.permittivity };
    })[0] || null
  } : null;
} catch (e) { out.stackErr = String(e.message || e).slice(0, 200); }

// 4) 工程上下文
try {
  const p = await eda.dmt_Project.getCurrentProjectInfo();
  out.project = p && p.name;
} catch (e) { out.projectErr = String(e.message || e).slice(0, 160); }

// 5) 收尾：关掉自检面板（想留着看就注释掉这行）
try { out.closed = await eda.sys_IFrame.closeIFrame(PANEL); } catch (e) {}

return { uid: UID, ...out };
