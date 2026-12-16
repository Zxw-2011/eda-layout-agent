/**
 * 预览用的 mock eda（不打包进 .eext）
 *
 * 按 4.1.126 实测的字段形状实现面板真正会用到的那几个接口：
 *   · pcb_Layer.getStackup()               → { layers[{layerName,layerType,kind,thickness,permittivity,material}], totalThickness, unit }
 *   · pcb_PrimitivePolyline.getAll()[i]    → getState_Layer() / getState_Polygon().getSource()
 *   · getAllPinsByPrimitiveId(id)[i]       → getState_X/Y/Rotation/Net / getState_Pad() -> ["RECT",w,h,rot]
 *   · pcb_PrimitiveAttribute.getAll()[i]  → getState_Key/Value/ParentPrimitiveId/X/Y/FontSize/AlignMode/ValueVisible
 *                                           （位号是 key="Designator" 的属性图元，坐标随元件移动，可改可隐）
 *   · pcb_Drc.checkDetailed()              → { state, totalCount, failedItems, groups[{name,count}], violations[] }
 *   · sys_ClientUrl.request()              → 模拟 AI 服务（/health 与 /ai/chat）
 *   · sys_Storage                          → 内存版扩展配置
 *
 * 由 dev/make-preview.js 内联进 preview.html。
 */
(function () {
  "use strict";

  // 18 个元件：位号 / 中心坐标 / 焊盘数，取自真实 555 呼吸灯板
  var RAW = [
    ["BT1", 766.1, 896.2, 4], ["C1", 1030.3, 745.8, 2], ["C2", 1745.1, 670.6, 2], ["C3", 1830.9, 670.6, 2],
    ["D1", 1163.6, 1046.0, 2], ["D2", 1163.6, 1130.8, 2], ["D3", 1195.9, 498.9, 2], ["J1", 1140.2, 1400.1, 4],
    ["Q1", 1352.0, 525.2, 3], ["R1", 1061.0, 636.8, 2], ["R2", 1061.0, 403.7, 2], ["R3", 1061.0, 326.0, 2],
    ["R4", 1061.0, 481.4, 2], ["R5", 1061.0, 248.3, 2], ["R6", 1061.0, 559.1, 2], ["U1", 1262.9, 829.5, 8],
    ["U2", 771.5, 615.8, 3], ["U3", 1590.0, 863.9, 8]
  ];

  var NETS = {
    BT1: ["BAT+", "BAT-"], C1: ["THRES", "GND"], C2: ["CONT", "GND"], C3: ["VBUS", "GND"],
    D1: ["CHRG", "VBUS"], D2: ["STDBY", "VBUS"], D3: ["LED_A", "GND"],
    J1: ["VBUS", "GND", "CC1", "CC2"], Q1: ["OD", "BAT-", "GND"],
    R1: ["CC1", "GND"], R2: ["CC2", "GND"], R3: ["PROG", "GND"], R4: ["DISCH", "THRES"],
    R5: ["OUT", "DISCH"], R6: ["OUT", "LED_A"],
    U1: ["VBUS", "BAT+", "PROG", "CHRG", "STDBY", "GND", "VBUS", "GND"],
    U2: ["OC", "OD", "BAT-"], U3: ["THRES", "CONT", "OUT", "DISCH", "GND", "OUT", "THRES", "GND"]
  };

  var PAD_SHAPE = {
    Q1: ["RECT", 39.4, 39.4, 0],
    U1: ["RECT", 31.5, 31.5, 0],
    U3: ["RECT", 31.5, 31.5, 0],
    J1: ["RECT", 27.6, 39.4, 0],
    BT1: ["RECT", 51.2, 177.2, 0]
  };

  var OUTLINE = { layer: 11, source: [420, 60, "L", 420, 1540, 2020, 1540, 2020, 60, 420, 60] };
  var BOARD = { x0: 420, y0: 60, x1: 2020, y1: 1540 };

  function makeComp(row) {
    var des = row[0], n = row[3];
    var nets = NETS[des] || [];
    var shape = PAD_SHAPE[des] || ["RECT", 47.2, 31.5, 0];
    // 坐标可变，modify 后 getAll 能读到新位置（与真实编辑器一致）
    var st = { x: row[1], y: row[2] };
    return {
      _st: st,
      getState_PrimitiveId: function () { return "p_" + des; },
      getState_Designator: function () { return des; },
      getState_X: function () { return st.x; },
      getState_Y: function () { return st.y; },
      getState_Rotation: function () { return 0; },
      getState_PrimitiveLock: function () { return false; },
      _pads: (function () {
        var out = [];
        // 多脚件按双排布（SOP-8 之类），否则横向拉太长会造成假重叠
        var dual = n >= 6;
        var half = Math.ceil(n / 2);
        for (var i = 0; i < n; i++) {
          var ox = 0, oy = 0;
          if (dual) {
            var isLeft = i < half;
            var col = i % half;
            ox = isLeft ? -75 : 75;
            oy = (col - (half - 1) / 2) * 50;
          } else {
            ox = (i - (n - 1) / 2) * 60;
          }
          out.push((function (idx, dx, dy) {
            // 必须读 st，元件被 modify 后焊盘要跟着走
            return {
              getState_X: function () { return st.x + dx; },
              getState_Y: function () { return st.y + dy; },
              getState_Rotation: function () { return 0; },
              getState_Net: function () { return nets[idx] || null; },
              getState_Layer: function () { return 1; },
              getState_Pad: function () { return shape; }
            };
          })(i, ox, oy));
        }
        return out;
      })()
    };
  }

  var comps = RAW.map(makeComp);
  var byDes = {};
  comps.forEach(function (c) { byDes[c.getState_Designator()] = c; });

  var pours = [], vias = [], lines = [], arcs = [];

  // 预览用走线：顶层以横线为主，底层以竖线为主，另给两根斜向圆弧和接地过孔
  var routeSeq = 0;
  (function seedRouting() {
    function line(net, layer, x1, y1, x2, y2, width) {
      var rec = { id: "ln_" + (++routeSeq), net: net, layer: layer, x1: x1, y1: y1, x2: x2, y2: y2, width: width };
      rec.obj = {
        getState_PrimitiveId: function () { return rec.id; },
        getState_Net: function () { return rec.net; },
        getState_Layer: function () { return rec.layer; },
        getState_StartX: function () { return rec.x1; },
        getState_StartY: function () { return rec.y1; },
        getState_EndX: function () { return rec.x2; },
        getState_EndY: function () { return rec.y2; },
        getState_LineWidth: function () { return rec.width; }
      };
      rec.rec = rec;
      return rec;
    }
    function arc(net, layer, x1, y1, x2, y2, angle, width) {
      var rec = { id: "arc_" + (++routeSeq), net: net, layer: layer, x1: x1, y1: y1, x2: x2, y2: y2, angle: angle, width: width };
      rec.obj = {
        getState_PrimitiveId: function () { return rec.id; },
        getState_Net: function () { return rec.net; },
        getState_Layer: function () { return rec.layer; },
        getState_StartX: function () { return rec.x1; },
        getState_StartY: function () { return rec.y1; },
        getState_EndX: function () { return rec.x2; },
        getState_EndY: function () { return rec.y2; },
        getState_ArcAngle: function () { return rec.angle; },
        getState_LineWidth: function () { return rec.width; }
      };
      rec.rec = rec;
      return rec;
    }
    lines.push(
      line('BAT+', 1, 760, 830, 1240, 830, 10),
      line('VBUS', 1, 1080, 480, 1600, 480, 12),
      line('THRES', 1, 1040, 720, 1580, 720, 10),
      line('LED_A', 1, 1180, 1020, 1580, 1020, 8),
      line('OUT', 1, 1260, 1160, 1600, 1160, 10),
      line('GND', 2, 1050, 300, 1050, 1180, 12),
      line('GND', 2, 1360, 300, 1360, 1180, 12),
      line('GND', 2, 1700, 400, 1700, 1000, 12),
      line('SDA', 2, 1180, 620, 1180, 980, 8),
      line('CC1', 2, 1500, 620, 1500, 980, 8)
    );
    arcs.push(
      arc('USB_D+', 1, 1120, 1360, 1280, 1420, 60, 8),
      arc('USB_D-', 1, 1120, 1380, 1280, 1440, -60, 8)
    );
    var seedSeq = 0;
    [['GND', 520, 120], ['GND', 1920, 120], ['GND', 520, 1480], ['GND', 1920, 1480],
     ['GND', 1000, 200], ['GND', 1500, 200], ['GND', 1000, 1400], ['GND', 1500, 1400]
    ].forEach(function (v) {
      if (vias.some(function (x) { return x.net === v[0] && x.x === v[1] && x.y === v[2]; })) return;
      var rec = { id: 'via_seed_' + (++seedSeq), net: v[0], x: v[1], y: v[2], hole: 12, diameter: 24 };
      rec.obj = {
        getState_PrimitiveId: function () { return rec.id; },
        getState_Net: function () { return rec.net; },
        getState_X: function () { return rec.x; },
        getState_Y: function () { return rec.y; },
        getState_HoleDiameter: function () { return rec.hole; },
        getState_Diameter: function () { return rec.diameter; }
      };
      vias.push(rec);
    });
  })();

  // ---- 属性图元（位号就是 key="Designator" 的属性，跟元件一起动）----
  var attrs = [];
  var attrById = {};
  function addAttr(comp, key, value, dx, dy, fs, align, layer, vis) {
    var rec = {
      id: "a_" + comp.getState_Designator() + "_" + String(key).toLowerCase(),
      comp: comp, key: key, value: value,
      dx: dx || 0, dy: dy || 0, fs: fs || 45, align: align || 5,
      layer: layer == null ? 3 : layer, vis: vis !== false
    };
    rec.obj = {
      getState_PrimitiveId: function () { return rec.id; },
      getState_ParentPrimitiveId: function () { return rec.comp.getState_PrimitiveId(); },
      getState_Key: function () { return rec.key; },
      getState_Value: function () { return rec.value; },
      getState_KeyVisible: function () { return false; },
      getState_ValueVisible: function () { return rec.vis; },
      getState_Layer: function () { return rec.layer; },
      getState_X: function () { return rec.comp._st.x + rec.dx; },
      getState_Y: function () { return rec.comp._st.y + rec.dy; },
      getState_FontSize: function () { return rec.fs; },
      getState_Rotation: function () { return 0; },
      getState_AlignMode: function () { return rec.align; }
    };
    attrs.push(rec);
    attrById[rec.id] = rec;
    return rec.obj;
  }

  comps.forEach(function (c) {
    // 故意压在元件中心：用来验证位号会被重排到不压焊盘的位置
    addAttr(c, "Designator", c.getState_Designator(), 0, 0, 45, 5, 3, true);
  });
  // 一条"非位号但可见"的丝印，验证认不出归属时当障碍
  addAttr(byDes["U1"] || comps[0], "Name", "555-BREATH", 0, 130, 32, 5, 3, true);

  // ---- 模拟 AI：按板框栅格排布，结构与真实模型一致 ----
  function mockAiPlan(board) {
    var b = (board && board.board) || { x0: BOARD.x0, y0: BOARD.y0, x1: BOARD.x1, y1: BOARD.y1 };
    var margin = b.edgeMargin || 15;
    var items = ((board && board.components) || []).filter(function (c) { return !c.locked; });
    var placements = [];
    var x = b.x0 + margin + 40;
    var y = b.y0 + margin + 40;
    var rowH = 0;
    items.forEach(function (c) {
      var w = c.hw * 2 + 30;
      var h = c.hh * 2 + 30;
      if (x + w > b.x1 - margin - 40) {
        x = b.x0 + margin + 40;
        y += rowH + 30;
        rowH = 0;
      }
      placements.push({
        designator: c.designator,
        x: Math.round((x + w / 2) / 5) * 5,
        y: Math.round((y + h / 2) / 5) * 5,
        rotation: 0,
        reason: "mock: 按功能区栅格"
      });
      x += w;
      rowH = Math.max(rowH, h);
    });
    return {
      summary: "[mock] 按板框栅格重排 " + placements.length + " 个可动元件，用于离线验证整条链路。",
      strategy: "partition",
      placements: placements,
      netNotes: [{ net: "VBUS", widthMil: 24, reason: "载流按 1A 估" }],
      risks: ["mock 不做电气优化，配置真实模型后重跑"]
    };
  }

  /** 模拟"评审"返回：认可本地优化 + 两条微调 */
  function mockReply() {
    // openai 风格
    var content = JSON.stringify({
      approve: true,
      issues: [],
      tweaks: [
        { designator: "C1", dx: 10, dy: 0, reason: "靠近 U3 电源脚" },
        { designator: "R3", dx: 0, dy: -8, reason: "缩短 PROG 走线" }
      ],
      summary: "本地优化幅度合理，仅两处微调"
    });
    return { model: "mock", choices: [{ message: { content: content } }] };
  }

  function response(obj) {
    var text = JSON.stringify(obj);
    return {
      ok: true,
      status: 200,
      text: async function () { return text; },
      json: async function () { return obj; }
    };
  }

  var store = {};
  var mockSeq = 0;

  window.eda = {
    dmt_Project: {
      getCurrentProjectInfo: async function () {
        return {
          name: "/Li555 Breathing LED",
          data: [{ name: "Li555", pcb: { uuid: "pcb1", name: "PCB1" }, schematic: { uuid: "sch1", name: "Schematic1" } }]
        };
      }
    },
    dmt_EditorControl: { openDocument: async function () { return "tab1"; } },
    pcb_Layer: {
      getStackup: async function () {
        return {
          totalThickness: 62.993,
          unit: "mil",
          layers: [
            { layerName: "Top Layer", layerType: "TOP", kind: "copper", material: null, thickness: 1.379, permittivity: null },
            { layerName: "Dielectric1", layerType: "SUBSTRATE", kind: "dielectric", material: "FR4", thickness: 59.449, permittivity: 4.5 },
            { layerName: "Bottom Layer", layerType: "BOTTOM", kind: "copper", material: null, thickness: 1.378, permittivity: null }
          ]
        };
      }
    },
    pcb_PrimitiveComponent: {
      getAll: async function () { return comps; },
      getAllPinsByPrimitiveId: async function (id) {
        var c = byDes[String(id).replace(/^p_/, "")];
        return c ? c._pads : [];
      },
      modify: async function (id, prop) {
        var c = byDes[String(id).replace(/^p_/, "")];
        if (c && prop) {
          if (prop.x != null) c._st.x = Number(prop.x);
          if (prop.y != null) c._st.y = Number(prop.y);
        }
        return c || {};
      }
    },
    pcb_PrimitivePolyline: {
      getAll: async function () {
        return [{
          getState_Layer: function () { return OUTLINE.layer; },
          getState_LineWidth: function () { return 10; },
          getState_Polygon: function () {
            return { getSource: function () { return OUTLINE.source; } };
          }
        }];
      }
    },
    // GND 铺铜 / 地孔预览用：按真实 API 的 getter 形状返回
    pcb_MathPolygon: {
      createPolygon: function (src) {
        return { _src: src, getSource: function () { return src; } };
      }
    },
    pcb_PrimitivePour: {
      create: async function (net, layer, poly, fill, keepIsland, name, priority, width, lock) {
        var rec = {
          id: "pour_" + (++mockSeq), net: net, layer: layer,
          poly: poly, fill: fill, name: name, priority: priority, width: width, lock: lock
        };
        rec.obj = {
          getState_PrimitiveId: function () { return rec.id; },
          getState_Net: function () { return rec.net; },
          getState_Layer: function () { return rec.layer; },
          getState_PrimitiveLock: function () { return rec.lock; }
        };
        pours.push(rec);
        return rec.obj;
      },
      getAll: async function (net, layer) {
        return pours.filter(function (p) {
          return (net == null || p.net === net) && (layer == null || p.layer === Number(layer));
        }).map(function (p) { return p.obj; });
      },
      rebuildAllCopperRegions: async function () {
        return pours.map(function (p) { return { id: p.id, layer: p.layer }; });
      }
    },
    pcb_PrimitiveVia: {
      create: async function (net, x, y, hole, diameter) {
        var rec = { id: "via_" + (++mockSeq), net: net, x: x, y: y, hole: hole, diameter: diameter };
        rec.obj = {
          getState_PrimitiveId: function () { return rec.id; },
          getState_Net: function () { return rec.net; },
          getState_X: function () { return rec.x; },
          getState_Y: function () { return rec.y; },
          getState_HoleDiameter: function () { return rec.hole; },
          getState_Diameter: function () { return rec.diameter; }
        };
        vias.push(rec);
        return rec.obj;
      },
      getAll: async function (net) {
        return vias.filter(function (v) { return net == null || v.net === net; })
          .map(function (v) { return v.obj; });
      },
      delete: async function (ids) {
        var list = Array.isArray(ids) ? ids : [ids];
        var set = {};
        list.forEach(function (x) { set[typeof x === "string" ? x : x && x.id] = true; });
        for (var i = vias.length - 1; i >= 0; i--) if (set[vias[i].id]) vias.splice(i, 1);
        return true;
      }
    },
    pcb_PrimitiveLine: {
      getAll: async function (net, layer) {
        return lines.filter(function (l) {
          return (net == null || l.net === net) &&
            (layer == null || Number(l.layer) === Number(layer));
        }).map(function (l) { return l.obj; });
      },
      create: async function (net, layer, x1, y1, x2, y2, width) {
        var rec = { id: "ln_" + (++routeSeq), net: net, layer: layer, x1: x1, y1: y1, x2: x2, y2: y2, width: width || 10 };
        rec.obj = {
          getState_PrimitiveId: function () { return rec.id; },
          getState_Net: function () { return rec.net; },
          getState_Layer: function () { return rec.layer; },
          getState_StartX: function () { return rec.x1; },
          getState_StartY: function () { return rec.y1; },
          getState_EndX: function () { return rec.x2; },
          getState_EndY: function () { return rec.y2; },
          getState_LineWidth: function () { return rec.width; }
        };
        lines.push(rec);
        return rec.obj;
      },
      delete: async function (ids) {
        var list = Array.isArray(ids) ? ids : [ids];
        var set = {};
        list.forEach(function (x) { set[typeof x === "string" ? x : x && x.id] = true; });
        for (var i = lines.length - 1; i >= 0; i--) if (set[lines[i].id]) lines.splice(i, 1);
        return true;
      }
    },
    pcb_PrimitiveArc: {
      getAll: async function (net, layer) {
        return arcs.filter(function (a) {
          return (net == null || a.net === net) &&
            (layer == null || Number(a.layer) === Number(layer));
        }).map(function (a) { return a.obj; });
      },
      delete: async function (ids) {
        var list = Array.isArray(ids) ? ids : [ids];
        var set = {};
        list.forEach(function (x) { set[typeof x === "string" ? x : x && x.id] = true; });
        for (var i = arcs.length - 1; i >= 0; i--) if (set[arcs[i].id]) arcs.splice(i, 1);
        return true;
      }
    },
    pcb_PrimitivePad: {
      getAll: async function () { return []; }
    },
    pcb_PrimitiveAttribute: {
      getAll: async function (layer) {
        var out = [];
        for (var i = 0; i < attrs.length; i++) {
          if (layer != null && attrs[i].layer !== Number(layer)) continue;
          out.push(attrs[i].obj);
        }
        return out;
      },
      get: async function (id) {
        var r = attrById[id];
        return r ? r.obj : null;
      },
      modify: async function (id, prop) {
        var a = attrById[id];
        if (!a) return null;
        if (prop) {
          if (prop.x != null) a.dx = Number(prop.x) - a.comp._st.x;
          if (prop.y != null) a.dy = Number(prop.y) - a.comp._st.y;
          if (prop.alignMode != null) a.align = Number(prop.alignMode);
          if (prop.valueVisible != null) a.vis = !!prop.valueVisible;
        }
        return a.obj;
      },
      delete: async function () { return true; }
    },

    pcb_Document: {
      beginCommandGroup: async function () { return { groupId: "g1" }; },
      commitCommandGroup: async function () { return true; },
      rollbackCommandGroup: async function () { return true; },
      save: async function () { return true; },
      autoRouting: async function (props) {
        // GND 补线只跑地网，数量按地网模拟，避免演示页把信号网数错
        if (props && Array.isArray(props.RoutingNets) && props.RoutingNets.length &&
            props.RoutingNets.every(function (n) { return n === "GND" || n === "地"; })) {
          return { success: true, successNetsCount: 1, totalNetsCount: 1, failedNets: [], duration: 120 };
        }
        // __mockRouteFail 打开时先返回不完整，用来验证"布通率不足→加间距重排"
        var fail = typeof window !== "undefined" && window.__mockRouteFail;
        if (typeof fail === "number" && fail > 0) {
          window.__mockRouteFail = fail - 1;
          fail = true;
        }
        if (fail) return { success: false, successNetsCount: 15, totalNetsCount: 16, failedNets: ["PROG"], duration: 800 };
        return { success: true, successNetsCount: 16, totalNetsCount: 16, failedNets: [], duration: 800 };
      }
    },
    pcb_Drc: {
      // 第一次 3 条、第二次 1 条、之后 0 条：用来演示"回灌-修-再验"的收敛过程
      _calls: 0,
      checkDetailed: async function () {
        this._calls++;
        var n = this._calls <= 1 ? 3 : this._calls === 2 ? 1 : 0;
        var groups = n === 3
          ? [{ name: "Clearance Error", count: 2 }, { name: "Connection Error", count: 1 }]
          : n === 1
            ? [{ name: "Clearance Error", count: 1 }]
            : [];
        return { state: n ? "failed" : "passed", totalCount: n, failedItems: 0, groups: groups, violations: [] };
      }
    },
    sys_ClientUrl: {
      request: async function (url, method, data) {
        if (/\/health$/.test(url)) return response({ ok: true, mock: true, base: "mock", model: "mock", hasKey: true, proxy: true });
        if (/\/proxy$/.test(url)) {
          // relay 反代：面板把真实厂商请求交过来，这里统一回一个 openai 形状的答复
          return response({ status: 200, ok: true, body: JSON.stringify(mockReply()), ms: 8 });
        }
        if (/\/ai\/chat$/.test(url)) {
          var b = {};
          try { b = JSON.parse(data || "{}"); } catch (e) {}
          return response({ content: JSON.stringify(mockAiPlan(b.board || {})), model: "mock", ms: 12 });
        }
        if (/chat\/completions|\/v1\/messages|:generateContent|\/api\/chat/.test(url)) {
          return response(mockReply());
        }
        return response({ error: "mock 未实现：" + url });
      }
    },
    sys_Storage: {
      getExtensionUserConfig: function (k) { return store[k]; },
      setExtensionUserConfig: async function (k, v) { store[k] = v; return true; },
      deleteExtensionUserConfig: async function (k) { delete store[k]; return true; }
    },
    sys_Dialog: { showInformationMessage: function (m) { console.log("[mock dialog]", m); } }
  };
})();
