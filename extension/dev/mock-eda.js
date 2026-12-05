/**
 * 预览用的 mock eda（不打包进 .eext）
 *
 * 只实现面板真正会调到的那几个接口，字段形状按 4.1.126 实测结果给：
 *   · pcb_Layer.getStackup()               → { layers[{layerName,layerType,kind,thickness,permittivity,material}], totalThickness, unit }
 *   · pcb_PrimitivePolyline.getAll()[i]    → getState_Layer() / getState_Polygon().getSource()
 *   · getAllPinsByPrimitiveId(id)[i]       → getState_X/Y/Rotation/Net / getState_Pad() -> ["RECT",w,h,rot]
 *   · pcb_Drc.checkDetailed()              → { state, totalCount, failedItems, groups[{name,count}], violations[] }
 *
 * 由 dev/make-preview.js 内联进 preview.html。
 */
(function () {
  "use strict";

  // 18 个元件：位号 / 中心坐标，取自真实 555 呼吸灯板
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

  function makeComp(row) {
    var des = row[0], cx = row[1], cy = row[2], n = row[3];
    var nets = NETS[des] || [];
    var shape = PAD_SHAPE[des] || ["RECT", 47.2, 31.5, 0];
    return {
      getState_PrimitiveId: function () { return "p_" + des; },
      getState_Designator: function () { return des; },
      getState_X: function () { return cx; },
      getState_Y: function () { return cy; },
      getState_Rotation: function () { return 0; },
      getState_PrimitiveLock: function () { return des === "J1"; },
      _pads: (function () {
        var out = [];
        for (var i = 0; i < n; i++) {
          // 沿 X 均分排布，够算包围盒；每个焊盘用闭包固定自己的编号与网络
          out.push((function (idx) {
            var px = cx + (idx - (n - 1) / 2) * 60;
            return {
              getState_X: function () { return px; },
              getState_Y: function () { return cy; },
              getState_Rotation: function () { return 0; },
              getState_Net: function () { return nets[idx] || null; },
              getState_Pad: function () { return shape; }
            };
          })(i));
        }
        return out;
      })()
    };
  }

  var comps = RAW.map(makeComp);
  var byDes = {};
  comps.forEach(function (c) { byDes[c.getState_Designator()] = c; });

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
        var des = String(id).replace(/^p_/, "");
        var c = byDes[des];
        return c ? c._pads : [];
      },
      modify: async function () { return {}; }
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
    pcb_Document: {
      beginCommandGroup: async function () { return { groupId: "g1" }; },
      commitCommandGroup: async function () { return true; },
      rollbackCommandGroup: async function () { return true; },
      save: async function () { return true; }
    },
    pcb_Drc: {
      checkDetailed: async function () {
        return {
          state: "failed",
          totalCount: 3,
          failedItems: 0,
          groups: [
            { name: "Clearance Error", count: 2 },
            { name: "Connection Error", count: 1 },
            { name: "Physical Error", count: 0 }
          ],
          violations: []
        };
      }
    },
    sys_Dialog: { showInformationMessage: function (m) { console.log("[mock dialog]", m); } }
  };
})();
