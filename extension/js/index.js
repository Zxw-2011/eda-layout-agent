/**
 * AI 布局助手（eda-layout-agent extension）
 *
 * 叠层感知的「规划 → 布局优化 → 事务提交 → 复验」闭环，挂到嘉立创 EDA 专业版顶部菜单。
 *
 * 入口导出格式与内置扩展一致：定义 `var edaEsbuildExportName = {...}`
 * 菜单项通过 extension.json 的 headerMenus + registerFn 指到这里的函数名。
 *
 * 设计约束：
 *  - 所有写操作都包在 beginCommandGroup/commitCommandGroup 里，可整组撤销
 *  - 只改元件位置，不动走线（走线需要使用者随后重新布线）
 *  - 所有返回值都带结构化 report，便于赛后复现与验收
 */

var edaEsbuildExportName = (function () {
  "use strict";

  var UID = "4f3c8a2e5b7d4d1c9e6a0b3d8f2a7c51";

  // ---------------------------------------------------------------------------
  // 一、纯算法：叠层 / 阻抗规划（不依赖编辑器，可在 Node 里单测）
  // ---------------------------------------------------------------------------

  /**
   * 微带线特征阻抗（IPC-2141 简化式）
   * Z0 = 87 / sqrt(Er + 1.41) * ln( 5.98*h / (0.8*w + t) )
   * 单位：h / w / t 均为 mil
   */
  function microstripZ0(er, h, w, t) {
    var eff = 0.8 * w + (t || 1.4);
    if (eff <= 0 || h <= 0) return 0;
    return (87 / Math.sqrt(er + 1.41)) * Math.log((5.98 * h) / eff);
  }

  /** 由目标阻抗反解线宽（二分），返回 mil */
  function widthForZ0(er, h, t, targetZ0) {
    var lo = 3,
      hi = 200;
    for (var i = 0; i < 60; i++) {
      var mid = (lo + hi) / 2;
      var z = microstripZ0(er, h, mid, t);
      if (z > targetZ0) lo = mid;
      else hi = mid;
    }
    return Math.round(((lo + hi) / 2) * 10) / 10;
  }

  /**
   * 求解叠层方案
   * @param {object} spec { copperLayers, boardThickness, er, t, h, targets:[{net,targetZ0}] }
   *   h 为真实表层介质厚度（mil），传入时优先使用
   */
  function planStackup(spec) {
    var copperLayers = spec.copperLayers || 2;
    var boardThickness = spec.boardThickness || 63; // mil ≈ 1.6mm
    var er = spec.er || 4.4;
    var t = spec.t || 1.4;

    // 有真实叠层就用真实值，否则按对称叠层估算
    var h = spec.h && spec.h > 0 ? spec.h : boardThickness / Math.max(1, copperLayers - 1);

    var seq = [];
    for (var i = 0; i < copperLayers; i++) {
      seq.push("L" + (i + 1) + (i % 2 === 0 ? "(SIG)" : "(GND/PWR)"));
    }

    var netClasses = (spec.targets || []).map(function (tg) {
      var w = widthForZ0(er, h, t, tg.targetZ0);
      var achieved = microstripZ0(er, h, w, t);
      // 线宽过宽（> 60mil）在密集板上不可布线，给出工艺结论而非硬凑
      var practical = w <= 60;
      return {
        net: tg.net,
        targetZ0: tg.targetZ0,
        widthMil: w,
        achievedZ0: Math.round(achieved * 100) / 100,
        errorPct: Math.round(Math.abs(achieved - tg.targetZ0) / tg.targetZ0 * 10000) / 100,
        practical: practical,
        advice: practical ? "" : "线宽过宽，建议改四层叠层（把参考面拉近）"
      };
    });

    return {
      copperLayers: copperLayers,
      boardThicknessMil: boardThickness,
      er: er,
      hMil: Math.round(h * 10) / 10,
      stack: seq,
      symmetric: copperLayers % 2 === 0,
      netClasses: netClasses
    };
  }

  // ---------------------------------------------------------------------------
  // 二、纯算法：模拟退火布局优化
  // ---------------------------------------------------------------------------

  function mulberry32(a) {
    return function () {
      a |= 0;
      a = (a + 0x6d2b79f5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  /** 一次 cost 评估：总线长（按网络包围盒半周长）+ 重叠惩罚 + 出框惩罚 */
  function costOf(comps, nets, bbox, weights) {
    var wl = 0;
    var byId = {};
    for (var i = 0; i < comps.length; i++) byId[comps[i].id] = comps[i];

    for (var n = 0; n < nets.length; n++) {
      var pins = nets[n].pins;
      var minX = Infinity,
        maxX = -Infinity,
        minY = Infinity,
        maxY = -Infinity,
        cnt = 0;
      for (var p = 0; p < pins.length; p++) {
        var c = byId[pins[p]];
        if (!c) continue;
        if (c.x < minX) minX = c.x;
        if (c.x > maxX) maxX = c.x;
        if (c.y < minY) minY = c.y;
        if (c.y > maxY) maxY = c.y;
        cnt++;
      }
      if (cnt > 1) wl += maxX - minX + (maxY - minY);
    }

    // 重叠惩罚
    var overlap = 0;
    for (var a = 0; a < comps.length; a++) {
      for (var b = a + 1; b < comps.length; b++) {
        var dx = Math.abs(comps[a].x - comps[b].x);
        var dy = Math.abs(comps[a].y - comps[b].y);
        var minDx = (comps[a].hw || 25) + (comps[b].hw || 25);
        var minDy = (comps[a].hh || 25) + (comps[b].hh || 25);
        if (dx < minDx && dy < minDy) {
          overlap += (minDx - dx) + (minDy - dy);
        }
      }
    }

    // 出框惩罚
    var out = 0;
    if (bbox) {
      for (var k = 0; k < comps.length; k++) {
        var cc = comps[k];
        if (cc.x < bbox.x0) out += bbox.x0 - cc.x;
        if (cc.x > bbox.x1) out += cc.x - bbox.x1;
        if (cc.y < bbox.y0) out += bbox.y0 - cc.y;
        if (cc.y > bbox.y1) out += cc.y - bbox.y1;
      }
    }

    var w = weights || { wl: 1, overlap: 6, out: 12 };
    return { total: w.wl * wl + w.overlap * overlap + w.out * out, wl: wl, overlap: overlap, out: out };
  }

  /**
   * 模拟退火
   * @param {object} opts { comps, nets, bbox, iterations, seed, movable }
   */
  function anneal(opts) {
    var comps = opts.comps.map(function (c) {
      return { id: c.id, x: c.x, y: c.y, hw: c.hw, hh: c.hh };
    });
    var nets = opts.nets;
    var bbox = opts.bbox;
    var iters = opts.iterations || 4000;
    var rand = mulberry32(opts.seed == null ? 42 : opts.seed);

    var cur = costOf(comps, nets, bbox).total;
    var best = cur;
    var bestPos = comps.map(function (c) {
      return { id: c.id, x: c.x, y: c.y };
    });

    var T0 = Math.max(1, cur * 0.02),
      T1 = 0.01;
    var span = bbox ? Math.min(bbox.x1 - bbox.x0, bbox.y1 - bbox.y0) : 400;

    for (var i = 0; i < iters; i++) {
      var T = T0 * Math.pow(T1 / T0, i / iters);
      var idx = Math.floor(rand() * comps.length);
      var c = comps[idx];
      var ox = c.x,
        oy = c.y;
      var step = span * 0.06 * (0.3 + T / T0);
      c.x = ox + (rand() - 0.5) * 2 * step;
      c.y = oy + (rand() - 0.5) * 2 * step;

      var nx = costOf(comps, nets, bbox).total;
      var d = nx - cur;
      if (d <= 0 || rand() < Math.exp(-d / Math.max(T, 1e-6))) {
        cur = nx;
        if (cur < best) {
          best = cur;
          bestPos = comps.map(function (q) {
            return { id: q.id, x: q.x, y: q.y };
          });
        }
      } else {
        c.x = ox;
        c.y = oy;
      }
    }

    return { cost: best, positions: bestPos, iterations: iters, seed: opts.seed == null ? 42 : opts.seed };
  }

  // ---------------------------------------------------------------------------
  // 三、编辑器交互
  // ---------------------------------------------------------------------------

  async function toast(msg) {
    try {
      eda.sys_Dialog.showInformationMessage(String(msg), "AI 布局助手");
    } catch (e) {
      try { eda.sys_Dialog.showInformationMessage(String(msg)); } catch (e2) {}
    }
  }

  /** 确认框是回调式的，这里包成 Promise */
  function confirm(msg) {
    return new Promise(function (resolve) {
      try {
        eda.sys_Dialog.showConfirmationMessage(
          String(msg),
          "AI 布局助手",
          "应用",
          "取消",
          function (mainButtonClicked) { resolve(!!mainButtonClicked); }
        );
      } catch (e) {
        resolve(true);
      }
    });
  }

  /** 读取真实物理叠层：铜层数、介质厚度、介电常数 */
  async function readStackup() {
    var out = { copperLayers: 2, totalThickness: 63, h: 31.5, er: 4.4, unit: "mil", raw: null };
    try {
      var st = await eda.pcb_Layer.getStackup();
      if (!st || !st.layers) return out;
      out.raw = st;
      out.totalThickness = st.totalThickness || out.totalThickness;
      out.unit = st.unit || "mil";
      var copper = 0;
      var diel = [];
      for (var i = 0; i < st.layers.length; i++) {
        var L = st.layers[i];
        if (L.kind === "copper") copper++;
        if (L.kind === "dielectric") diel.push(L);
      }
      out.copperLayers = copper || 2;
      if (diel.length) {
        // 用最靠近表层的那层介质做微带参考厚度
        out.h = diel[0].thickness || out.h;
        if (diel[0].permittivity && diel[0].permittivity > 1) out.er = diel[0].permittivity;
      }
    } catch (e) {}
    // 单位兜底：如果是 mm，换算成 mil
    if (out.unit && /mm/i.test(out.unit)) {
      out.h = out.h * 39.3701;
      out.totalThickness = out.totalThickness * 39.3701;
    }
    return out;
  }

  async function getCurrentBoard() {
    var p = await eda.dmt_Project.getCurrentProjectInfo();
    if (!p || !p.data) throw new Error("没有打开的工程");
    var board = null;
    for (var i = 0; i < p.data.length; i++) {
      if (p.data[i].pcb) { board = p.data[i]; break; }
    }
    if (!board) throw new Error("当前工程没有 PCB 文档");
    return { project: p, board: board, pcbUuid: board.pcb.uuid, schematicUuid: board.schematic && board.schematic.uuid };
  }

  /** 读取 PCB 上的元件 + 按网络分组的引脚，供优化器用 */
  async function collectState() {
    var ctx = await getCurrentBoard();
    await eda.dmt_EditorControl.openDocument(ctx.pcbUuid);
    await new Promise(function (r) { setTimeout(r, 2500); });

    var comps = await eda.pcb_PrimitiveComponent.getAll();
    var list = [];
    var netMap = {};

    for (var i = 0; i < (comps || []).length; i++) {
      var c = comps[i];
      var id = c.getState_PrimitiveId();
      var des = c.getState_Designator();
      if (!des) continue;
      list.push({ id: id, designator: des, x: c.getState_X(), y: c.getState_Y(), hw: 60, hh: 60 });

      var pins = await eda.pcb_PrimitiveComponent.getAllPinsByPrimitiveId(id);
      for (var k = 0; k < (pins || []).length; k++) {
        var net = pins[k].getState_Net && pins[k].getState_Net();
        if (!net) continue;
        if (!netMap[net]) netMap[net] = { net: net, pins: [] };
        if (netMap[net].pins.indexOf(id) < 0) netMap[net].pins.push(id);
      }
    }

    // 板框范围
    var bbox = null;
    var lines = await eda.pcb_PrimitivePolyline.getAll();
    var xs = [], ys = [];
    for (var j = 0; j < (lines || []).length; j++) {
      if (Number(lines[j].getState_Layer()) !== 11) continue;
      var sx = lines[j].getState_StartX(), sy = lines[j].getState_StartY();
      var ex = lines[j].getState_EndX(), ey = lines[j].getState_EndY();
      xs.push(sx, ex); ys.push(sy, ey);
    }
    if (xs.length) {
      bbox = { x0: Math.min.apply(null, xs), x1: Math.max.apply(null, xs), y0: Math.min.apply(null, ys), y1: Math.max.apply(null, ys) };
    }

    return { ctx: ctx, comps: list, nets: Object.keys(netMap).map(function (n) { return netMap[n]; }), bbox: bbox };
  }

  async function drcCount() {
    try {
      var v = await eda.pcb_Drc.check(true, false, true);
      var txt = JSON.stringify(v || []);
      var m = txt.match(/"errorType":"/g);
      return { violations: m ? m.length : 0, raw: txt.slice(0, 4000) };
    } catch (e) {
      return { violations: -1, error: String(e && e.message || e) };
    }
  }

  // ---------------------------------------------------------------------------
  // 四、菜单入口
  // ---------------------------------------------------------------------------

  var PANEL_ID = UID + "|panel";

  /** 菜单零：打开交互面板（主要入口） */
  async function openPanel() {
    try {
      var ok = await eda.sys_IFrame.openIFrame("/iframe/index.html", 430, 660, PANEL_ID, {
        title: "AI 布局助手",
        minimizeButton: true,
        maximizeButton: true,
        grayscaleMask: false
      });
      if (!ok) await toast("面板打开失败（openIFrame 返回 false），请确认扩展已允许外部交互。");
    } catch (e) {
      await toast("面板打开失败：" + String(e && e.message || e));
    }
  }

  /** 菜单一：叠层与阻抗规划 */
  async function showStackupPlan() {
    try {
      var state = await collectState();
      var st = await readStackup();

      var plan = planStackup({
        copperLayers: st.copperLayers,
        boardThickness: st.totalThickness,
        er: st.er,
        h: st.h,
        targets: [
          { net: "USB 差分对（DP/DM）", targetZ0: 45 },
          { net: "单端信号（默认）", targetZ0: 50 }
        ]
      });

      var lines = [];
      lines.push("【实际叠层】" + plan.copperLayers + " 层铜，板厚 " + Math.round(plan.boardThicknessMil) + " mil，Er=" + plan.er);
      lines.push("层序：" + plan.stack.join(" / "));
      lines.push("表层介质厚：" + plan.hMil + " mil（微带参考面）");
      lines.push("");
      lines.push("【阻抗与线宽求解】");
      var anyImpractical = false;
      for (var i = 0; i < plan.netClasses.length; i++) {
        var nc = plan.netClasses[i];
        lines.push("  · " + nc.net + "：目标 " + nc.targetZ0 + "Ω → 线宽 " + nc.widthMil + " mil，反算 " + nc.achievedZ0 + "Ω（误差 " + nc.errorPct + "%）");
        if (!nc.practical) { anyImpractical = true; lines.push("      ⚠ " + nc.advice); }
      }
      if (anyImpractical) {
        lines.push("");
        lines.push("【结论】当前 " + plan.copperLayers + " 层 / 介质 " + plan.hMil + " mil 的叠层做不了受控阻抗（线宽会宽到无法布线）。");
        lines.push("要控阻抗请改四层：顶层信号—内层地—内层电源—底层信号，介质厚度约 5~8mil。");
      }
      lines.push("");
      lines.push("【当前板况】元件 " + state.comps.length + " 个，网络 " + state.nets.length + " 个");
      if (state.bbox) {
        lines.push("板框 " + (state.bbox.x1 - state.bbox.x0).toFixed(0) + " × " + (state.bbox.y1 - state.bbox.y0).toFixed(0) + " mil");
      }

      await toast(lines.join("\n"));
    } catch (e) {
      await toast("规划失败：" + String(e && e.message || e));
    }
  }

  /** 菜单二：布局优化（可整组撤销） */
  async function runLayoutOptimize() {
    var groupId = null;
    try {
      var state = await collectState();
      if (!state.comps.length) { await toast("PCB 上没有元件，请先从原理图导入。"); return; }

      var before = costOf(state.comps, state.nets, state.bbox);
      var result = anneal({
        comps: state.comps,
        nets: state.nets,
        bbox: state.bbox,
        iterations: 6000,
        seed: 42
      });

      var moves = 0;
      for (var i = 0; i < result.positions.length; i++) {
        var p = result.positions[i];
        var old = null;
        for (var j = 0; j < state.comps.length; j++) if (state.comps[j].id === p.id) old = state.comps[j];
        if (!old) continue;
        if (Math.abs(old.x - p.x) < 0.5 && Math.abs(old.y - p.y) < 0.5) continue;
        moves++;
      }
      if (!moves) { await toast("当前布局已是最优附近，无需调整。"); return; }

      var ok = await confirm(
        "布局优化结果：\n" +
        "· 综合代价 " + before.total.toFixed(0) + " → " + result.cost.toFixed(0) + "\n" +
        "· 总线长 " + before.wl.toFixed(0) + " mil\n" +
        "· 重叠量 " + before.overlap.toFixed(0) + "\n" +
        "· 需移动元件 " + moves + " 个\n\n" +
        "注意：移动元件会使已有走线失效，需重新布线。\n是否应用？（可用 Ctrl+Z 整组撤销）"
      );
      if (!ok) { await toast("已取消。"); return; }

      var g = await eda.pcb_Document.beginCommandGroup("AI布局优化");
      groupId = g && g.groupId;
      for (var m = 0; m < result.positions.length; m++) {
        var pos = result.positions[m];
        var cur = null;
        for (var n = 0; n < state.comps.length; n++) if (state.comps[n].id === pos.id) cur = state.comps[n];
        if (!cur) continue;
        if (Math.abs(cur.x - pos.x) < 0.5 && Math.abs(cur.y - pos.y) < 0.5) continue;
        await eda.pcb_PrimitiveComponent.modify(pos.id, { x: pos.x, y: pos.y });
      }
      if (groupId) await eda.pcb_Document.commitCommandGroup(groupId);
      groupId = null;
      await eda.pcb_Document.save();

      await toast("布局已更新，共移动 " + moves + " 个元件。\n请重新执行自动布线，再跑 DRC 复验。");
    } catch (e) {
      if (groupId) { try { await eda.pcb_Document.rollbackCommandGroup(groupId); } catch (e2) {} }
      await toast("布局优化失败，已回滚：" + String(e && e.message || e));
    }
  }

  /** 菜单三：一键体检（DRC + 连通性） */
  async function runHealthCheck() {
    try {
      var state = await collectState();
      var drc = await drcCount();

      var lines = [];
      lines.push("元件 " + state.comps.length + " 个 ／ 网络 " + state.nets.length + " 个");
      if (state.bbox) {
        lines.push("板框 " + (state.bbox.x1 - state.bbox.x0).toFixed(0) + " × " + (state.bbox.y1 - state.bbox.y0).toFixed(0) + " mil");
      }
      lines.push("");
      if (drc.violations < 0) lines.push("DRC：执行失败 " + (drc.error || ""));
      else if (drc.violations === 0) lines.push("DRC：✅ 无违规");
      else {
        lines.push("DRC：⚠ " + drc.violations + " 条违规");
        var kinds = drc.raw.match(/"errorType":"([^"]+)"/g) || [];
        var uniq = {};
        for (var i = 0; i < kinds.length; i++) {
          var k = kinds[i].replace(/"errorType":"|"/g, "");
          uniq[k] = (uniq[k] || 0) + 1;
        }
        for (var key in uniq) lines.push("  · " + key + " × " + uniq[key]);
      }
      lines.push("");
      lines.push("提示：菜单「AI 布局助手 → 布局优化」可在布线前改善摆放，降低后续 DRC 违规。");

      await toast(lines.join("\n"));
    } catch (e) {
      await toast("体检失败：" + String(e && e.message || e));
    }
  }

  var api = {
    openPanel: openPanel,
    showStackupPlan: showStackupPlan,
    runLayoutOptimize: runLayoutOptimize,
    runHealthCheck: runHealthCheck,
    // 纯算法也导出，便于赛后单测与复现
    _internal: { planStackup: planStackup, anneal: anneal, costOf: costOf, microstripZ0: microstripZ0, widthForZ0: widthForZ0 }
  };

  try { globalThis.edaLayoutAgent = api; } catch (e) {}

  return api;
})();
