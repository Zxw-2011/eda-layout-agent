/**
 * AI 布局助手（eda-layout-agent）· 扩展入口
 *
 * 职责：
 *  - 注册菜单：打开面板 / AI 布局 / AI 设置 / 叠层与阻抗 / 本地求解 / 体检
 *  - 读取板况：叠层、板框、元件真实占位、网络、DRC
 *  - 本地布局求解（离线兜底，重叠是硬约束）
 *  - 面板打开与「意图」传递（AI 管线在面板里跑，避免同一套逻辑写两份）
 *
 * 设计约束：
 *  - 所有写操作都包在 beginCommandGroup/commitCommandGroup 里，可整组撤销
 *  - 锁定元件一律不动；连接器默认视为锁定
 *  - 元件之间不允许重叠（硬约束），不是"罚分"
 */

var edaEsbuildExportName = (function () {
  "use strict";

  var UID = "4f3c8a2e5b7d4d1c9e6a0b3d8f2a7c51";

  // 内联框架窗口 ID 不能含 . | / \ # @ 和空格（. 是 uuid.windowId 分隔符）
  var PANEL_ID = "agentPanel";
  var PANEL_FILE = "/iframe/index.html";

  // 面板启动意图（菜单点「AI 布局」时写入，面板读到后自动开始）
  var INTENT_KEY = "panelIntent";

  var MM2MIL = 39.370078740157;
  var GRID = 5; // mil，落位吸附
  var MIN_GAP = 12; // mil，元件之间的最小间距

  // ---------------------------------------------------------------------------
  // 一、嘉立创层压结构库
  //    数据源：extension/data/stackups.json，由 dev/sync-stackups.js 单向生成
  // ---------------------------------------------------------------------------

  /* <<STACKUPS>> */
  var JLC_LIB = {
    "dkTable": {
      "PP7628": 4.4,
      "PP3313": 4.1,
      "PP1080": 3.91,
      "PP2116": 4.16,
      "CORE": 4.6,
      "SOLDER_MASK": 3.8
    },
    "copper": {
      "outer1ozMm": 0.035,
      "inner05ozMm": 0.0152
    },
    "stackups": [
      {
        "id": "JLC02161H",
        "group": "双层 1.6mm",
        "note": "双面板只有一层介质，参考面是底层；嘉立创对双面不做阻抗管控，按 1.6mm 芯板推算",
        "copperLayers": 2,
        "nominalMm": 1.6,
        "finishedMm": 1.6,
        "tolerance": "±10%",
        "layers": [
          {
            "name": "L1",
            "kind": "copper",
            "label": "外层铜厚 1oz",
            "mm": 0.035
          },
          {
            "name": "CORE",
            "kind": "core",
            "label": "芯板 1.53mm（FR4 含铜）",
            "mm": 1.53,
            "dk": 4.6
          },
          {
            "name": "L2",
            "kind": "copper",
            "label": "外层铜厚 1oz",
            "mm": 0.035
          }
        ]
      },
      {
        "id": "JLC04161H-7628",
        "group": "四层 1.6mm · 7628 系",
        "note": "最通用的四层结构，表层介质 0.2104mm，50Ω 单端约 13.7mil（0.35mm）",
        "copperLayers": 4,
        "nominalMm": 1.6,
        "finishedMm": 1.5862,
        "tolerance": "±10%",
        "layers": [
          {
            "name": "L1",
            "kind": "copper",
            "label": "外层铜厚 1oz",
            "mm": 0.035
          },
          {
            "name": "PP",
            "kind": "pp",
            "label": "PP 7628 ×1 RC49%",
            "mm": 0.2104,
            "dk": 4.4
          },
          {
            "name": "L2",
            "kind": "copper",
            "label": "内层铜厚 0.5oz",
            "mm": 0.0152
          },
          {
            "name": "CORE",
            "kind": "core",
            "label": "芯板 1.1mm H/HOZ 含铜",
            "mm": 1.065,
            "dk": 4.6
          },
          {
            "name": "L3",
            "kind": "copper",
            "label": "内层铜厚 0.5oz",
            "mm": 0.0152
          },
          {
            "name": "PP",
            "kind": "pp",
            "label": "PP 7628 ×1 RC49%",
            "mm": 0.2104,
            "dk": 4.4
          },
          {
            "name": "L4",
            "kind": "copper",
            "label": "外层铜厚 1oz",
            "mm": 0.035
          }
        ]
      },
      {
        "id": "JLC04161H-7628A",
        "group": "四层 1.6mm · 7628 系",
        "note": "7628 + 1080 组合，表层介质更薄，线宽更窄",
        "copperLayers": 4,
        "nominalMm": 1.6,
        "finishedMm": 1.5542,
        "tolerance": "±10%",
        "layers": [
          {
            "name": "L1",
            "kind": "copper",
            "label": "外层铜厚 1oz",
            "mm": 0.035
          },
          {
            "name": "PP",
            "kind": "pp",
            "label": "PP 7628 ×1",
            "mm": 0.218,
            "dk": 4.4
          },
          {
            "name": "PP",
            "kind": "pp",
            "label": "PP 1080 ×1 RC67%",
            "mm": 0.0764,
            "dk": 3.91
          },
          {
            "name": "L2",
            "kind": "copper",
            "label": "内层铜厚 0.5oz",
            "mm": 0.0152
          },
          {
            "name": "CORE",
            "kind": "core",
            "label": "芯板 0.9mm H/HOZ 含铜",
            "mm": 0.865,
            "dk": 4.6
          },
          {
            "name": "L3",
            "kind": "copper",
            "label": "内层铜厚 0.5oz",
            "mm": 0.0152
          },
          {
            "name": "PP",
            "kind": "pp",
            "label": "PP 1080 ×1 RC67%",
            "mm": 0.0764,
            "dk": 3.91
          },
          {
            "name": "PP",
            "kind": "pp",
            "label": "PP 7628 ×1",
            "mm": 0.218,
            "dk": 4.4
          },
          {
            "name": "L4",
            "kind": "copper",
            "label": "外层铜厚 1oz",
            "mm": 0.035
          }
        ]
      },
      {
        "id": "JLC04161H-7628B",
        "group": "四层 1.6mm · 7628 系",
        "note": "两层 7628 + 2116 叠压，介质偏厚，耐压与低损耗兼顾",
        "copperLayers": 4,
        "nominalMm": 1.6,
        "finishedMm": 1.6052,
        "tolerance": "±10%",
        "layers": [
          {
            "name": "L1",
            "kind": "copper",
            "label": "外层铜厚 1oz",
            "mm": 0.035
          },
          {
            "name": "PP",
            "kind": "pp",
            "label": "PP 7628 ×1",
            "mm": 0.218,
            "dk": 4.4
          },
          {
            "name": "PP",
            "kind": "pp",
            "label": "PP 7628 ×1",
            "mm": 0.218,
            "dk": 4.4
          },
          {
            "name": "PP",
            "kind": "pp",
            "label": "PP 2116 ×1 RC54%",
            "mm": 0.1164,
            "dk": 4.16
          },
          {
            "name": "L2",
            "kind": "copper",
            "label": "内层铜厚 0.5oz",
            "mm": 0.0152
          },
          {
            "name": "CORE",
            "kind": "core",
            "label": "芯板 0.4mm H/HOZ 不含铜",
            "mm": 0.4,
            "dk": 4.6
          },
          {
            "name": "L3",
            "kind": "copper",
            "label": "内层铜厚 0.5oz",
            "mm": 0.0152
          },
          {
            "name": "PP",
            "kind": "pp",
            "label": "PP 2116 ×1 RC54%",
            "mm": 0.1164,
            "dk": 4.16
          },
          {
            "name": "PP",
            "kind": "pp",
            "label": "PP 7628 ×1",
            "mm": 0.218,
            "dk": 4.4
          },
          {
            "name": "PP",
            "kind": "pp",
            "label": "PP 7628 ×1",
            "mm": 0.218,
            "dk": 4.4
          },
          {
            "name": "L4",
            "kind": "copper",
            "label": "外层铜厚 1oz",
            "mm": 0.035
          }
        ]
      },
      {
        "id": "JLC04161H-7628C",
        "group": "四层 1.6mm · 7628 系",
        "note": "薄芯板 0.15mm，两侧各三层 7628",
        "copperLayers": 4,
        "nominalMm": 1.6,
        "finishedMm": 1.5432,
        "tolerance": "±10%",
        "layers": [
          {
            "name": "L1",
            "kind": "copper",
            "label": "外层铜厚 1oz",
            "mm": 0.035
          },
          {
            "name": "PP",
            "kind": "pp",
            "label": "PP 7628 ×1",
            "mm": 0.218,
            "dk": 4.4
          },
          {
            "name": "PP",
            "kind": "pp",
            "label": "PP 7628 ×1",
            "mm": 0.218,
            "dk": 4.4
          },
          {
            "name": "PP",
            "kind": "pp",
            "label": "PP 7628 ×1",
            "mm": 0.2104,
            "dk": 4.4
          },
          {
            "name": "L2",
            "kind": "copper",
            "label": "内层铜厚 0.5oz",
            "mm": 0.0152
          },
          {
            "name": "CORE",
            "kind": "core",
            "label": "芯板 0.15mm H/HOZ 不含铜",
            "mm": 0.15,
            "dk": 4.6
          },
          {
            "name": "L3",
            "kind": "copper",
            "label": "内层铜厚 0.5oz",
            "mm": 0.0152
          },
          {
            "name": "PP",
            "kind": "pp",
            "label": "PP 7628 ×1",
            "mm": 0.2104,
            "dk": 4.4
          },
          {
            "name": "PP",
            "kind": "pp",
            "label": "PP 7628 ×1",
            "mm": 0.218,
            "dk": 4.4
          },
          {
            "name": "PP",
            "kind": "pp",
            "label": "PP 7628 ×1",
            "mm": 0.218,
            "dk": 4.4
          },
          {
            "name": "L4",
            "kind": "copper",
            "label": "外层铜厚 1oz",
            "mm": 0.035
          }
        ]
      },
      {
        "id": "JLC04161H-7628E",
        "group": "四层 1.6mm · 7628 系",
        "note": "0.6mm 芯板 + 双 7628",
        "copperLayers": 4,
        "nominalMm": 1.6,
        "finishedMm": 1.5572,
        "tolerance": "±10%",
        "layers": [
          {
            "name": "L1",
            "kind": "copper",
            "label": "外层铜厚 1oz",
            "mm": 0.035
          },
          {
            "name": "PP",
            "kind": "pp",
            "label": "PP 7628 ×1",
            "mm": 0.218,
            "dk": 4.4
          },
          {
            "name": "PP",
            "kind": "pp",
            "label": "PP 7628 ×1",
            "mm": 0.2104,
            "dk": 4.4
          },
          {
            "name": "L2",
            "kind": "copper",
            "label": "内层铜厚 0.5oz",
            "mm": 0.0152
          },
          {
            "name": "CORE",
            "kind": "core",
            "label": "芯板 0.6mm H/HOZ 不含铜",
            "mm": 0.6,
            "dk": 4.6
          },
          {
            "name": "L3",
            "kind": "copper",
            "label": "内层铜厚 0.5oz",
            "mm": 0.0152
          },
          {
            "name": "PP",
            "kind": "pp",
            "label": "PP 7628 ×1",
            "mm": 0.2104,
            "dk": 4.4
          },
          {
            "name": "PP",
            "kind": "pp",
            "label": "PP 7628 ×1",
            "mm": 0.218,
            "dk": 4.4
          },
          {
            "name": "L4",
            "kind": "copper",
            "label": "外层铜厚 1oz",
            "mm": 0.035
          }
        ]
      },
      {
        "id": "JLC04161H-7628F",
        "group": "四层 1.6mm · 7628 系",
        "note": "0.25mm 薄芯板 + 三层 7628，介质厚、线宽偏宽",
        "copperLayers": 4,
        "nominalMm": 1.6,
        "finishedMm": 1.6432,
        "tolerance": "±10%",
        "layers": [
          {
            "name": "L1",
            "kind": "copper",
            "label": "外层铜厚 1oz",
            "mm": 0.035
          },
          {
            "name": "PP",
            "kind": "pp",
            "label": "PP 7628 ×1",
            "mm": 0.218,
            "dk": 4.4
          },
          {
            "name": "PP",
            "kind": "pp",
            "label": "PP 7628 ×1",
            "mm": 0.218,
            "dk": 4.4
          },
          {
            "name": "PP",
            "kind": "pp",
            "label": "PP 7628 ×1",
            "mm": 0.2104,
            "dk": 4.4
          },
          {
            "name": "L2",
            "kind": "copper",
            "label": "内层铜厚 0.5oz",
            "mm": 0.0152
          },
          {
            "name": "CORE",
            "kind": "core",
            "label": "芯板 0.25mm H/HOZ 不含铜",
            "mm": 0.25,
            "dk": 4.6
          },
          {
            "name": "L3",
            "kind": "copper",
            "label": "内层铜厚 0.5oz",
            "mm": 0.0152
          },
          {
            "name": "PP",
            "kind": "pp",
            "label": "PP 7628 ×1",
            "mm": 0.2104,
            "dk": 4.4
          },
          {
            "name": "PP",
            "kind": "pp",
            "label": "PP 7628 ×1",
            "mm": 0.218,
            "dk": 4.4
          },
          {
            "name": "PP",
            "kind": "pp",
            "label": "PP 7628 ×1",
            "mm": 0.218,
            "dk": 4.4
          },
          {
            "name": "L4",
            "kind": "copper",
            "label": "外层铜厚 1oz",
            "mm": 0.035
          }
        ]
      },
      {
        "id": "JLC04161H-7628G",
        "group": "四层 1.6mm · 7628 系",
        "note": "0.5mm 芯板 + 三层 7628，总厚 1.63mm",
        "copperLayers": 4,
        "nominalMm": 1.6,
        "finishedMm": 1.6252,
        "tolerance": "±10%",
        "layers": [
          {
            "name": "L1",
            "kind": "copper",
            "label": "外层铜厚 1oz",
            "mm": 0.035
          },
          {
            "name": "PP",
            "kind": "pp",
            "label": "PP 7628 ×1",
            "mm": 0.218,
            "dk": 4.4
          },
          {
            "name": "PP",
            "kind": "pp",
            "label": "PP 7628 ×1",
            "mm": 0.218,
            "dk": 4.4
          },
          {
            "name": "PP",
            "kind": "pp",
            "label": "PP 1080 ×1 RC67%",
            "mm": 0.0764,
            "dk": 3.91
          },
          {
            "name": "L2",
            "kind": "copper",
            "label": "内层铜厚 0.5oz",
            "mm": 0.0152
          },
          {
            "name": "CORE",
            "kind": "core",
            "label": "芯板 0.5mm H/HOZ 不含铜",
            "mm": 0.5,
            "dk": 4.6
          },
          {
            "name": "L3",
            "kind": "copper",
            "label": "内层铜厚 0.5oz",
            "mm": 0.0152
          },
          {
            "name": "PP",
            "kind": "pp",
            "label": "PP 1080 ×1 RC67%",
            "mm": 0.0764,
            "dk": 3.91
          },
          {
            "name": "PP",
            "kind": "pp",
            "label": "PP 7628 ×1",
            "mm": 0.218,
            "dk": 4.4
          },
          {
            "name": "PP",
            "kind": "pp",
            "label": "PP 7628 ×1",
            "mm": 0.218,
            "dk": 4.4
          },
          {
            "name": "L4",
            "kind": "copper",
            "label": "外层铜厚 1oz",
            "mm": 0.035
          }
        ]
      },
      {
        "id": "JLC04161H-3313",
        "group": "四层 1.6mm · 3313 系",
        "note": "表层介质 0.0994mm，50Ω 线宽约 5.8mil，密集布线友好",
        "copperLayers": 4,
        "nominalMm": 1.6,
        "finishedMm": 1.5642,
        "tolerance": "±10%",
        "layers": [
          {
            "name": "L1",
            "kind": "copper",
            "label": "外层铜厚 1oz",
            "mm": 0.035
          },
          {
            "name": "PP",
            "kind": "pp",
            "label": "PP 3313 ×1 RC57%",
            "mm": 0.0994,
            "dk": 4.1
          },
          {
            "name": "L2",
            "kind": "copper",
            "label": "内层铜厚 0.5oz",
            "mm": 0.0152
          },
          {
            "name": "CORE",
            "kind": "core",
            "label": "芯板 1.3mm H/HOZ 含铜",
            "mm": 1.265,
            "dk": 4.6
          },
          {
            "name": "L3",
            "kind": "copper",
            "label": "内层铜厚 0.5oz",
            "mm": 0.0152
          },
          {
            "name": "PP",
            "kind": "pp",
            "label": "PP 3313 ×1 RC57%",
            "mm": 0.0994,
            "dk": 4.1
          },
          {
            "name": "L4",
            "kind": "copper",
            "label": "外层铜厚 1oz",
            "mm": 0.035
          }
        ]
      },
      {
        "id": "JLC04161H-3313A",
        "group": "四层 1.6mm · 3313 系",
        "note": "双层 3313 叠压，表层介质 0.107mm",
        "copperLayers": 4,
        "nominalMm": 1.6,
        "finishedMm": 1.5782,
        "tolerance": "±10%",
        "layers": [
          {
            "name": "L1",
            "kind": "copper",
            "label": "外层铜厚 1oz",
            "mm": 0.035
          },
          {
            "name": "PP",
            "kind": "pp",
            "label": "PP 3313 ×1",
            "mm": 0.107,
            "dk": 4.1
          },
          {
            "name": "PP",
            "kind": "pp",
            "label": "PP 3313 ×1 RC57%",
            "mm": 0.0994,
            "dk": 4.1
          },
          {
            "name": "L2",
            "kind": "copper",
            "label": "内层铜厚 0.5oz",
            "mm": 0.0152
          },
          {
            "name": "CORE",
            "kind": "core",
            "label": "芯板 1.1mm H/HOZ 含铜",
            "mm": 1.065,
            "dk": 4.6
          },
          {
            "name": "L3",
            "kind": "copper",
            "label": "内层铜厚 0.5oz",
            "mm": 0.0152
          },
          {
            "name": "PP",
            "kind": "pp",
            "label": "PP 3313 ×1 RC57%",
            "mm": 0.0994,
            "dk": 4.1
          },
          {
            "name": "PP",
            "kind": "pp",
            "label": "PP 3313 ×1",
            "mm": 0.107,
            "dk": 4.1
          },
          {
            "name": "L4",
            "kind": "copper",
            "label": "外层铜厚 1oz",
            "mm": 0.035
          }
        ]
      },
      {
        "id": "JLC04161H-1080",
        "group": "四层 1.6mm · 1080 系",
        "note": "表层介质最薄 0.0764mm，50Ω 线宽约 4.6mil，USB/差分首选",
        "copperLayers": 4,
        "nominalMm": 1.6,
        "finishedMm": 1.5182,
        "tolerance": "±10%",
        "layers": [
          {
            "name": "L1",
            "kind": "copper",
            "label": "外层铜厚 1oz",
            "mm": 0.035
          },
          {
            "name": "PP",
            "kind": "pp",
            "label": "PP 1080 ×1 RC67%",
            "mm": 0.0764,
            "dk": 3.91
          },
          {
            "name": "L2",
            "kind": "copper",
            "label": "内层铜厚 0.5oz",
            "mm": 0.0152
          },
          {
            "name": "CORE",
            "kind": "core",
            "label": "芯板 1.3mm H/HOZ 含铜",
            "mm": 1.265,
            "dk": 4.6
          },
          {
            "name": "L3",
            "kind": "copper",
            "label": "内层铜厚 0.5oz",
            "mm": 0.0152
          },
          {
            "name": "PP",
            "kind": "pp",
            "label": "PP 1080 ×1 RC67%",
            "mm": 0.0764,
            "dk": 3.91
          },
          {
            "name": "L4",
            "kind": "copper",
            "label": "外层铜厚 1oz",
            "mm": 0.035
          }
        ]
      },
      {
        "id": "JLC04161H-1080A",
        "group": "四层 1.6mm · 1080 系",
        "note": "0.084 + 0.0764 双层 1080，表层介质 0.084mm",
        "copperLayers": 4,
        "nominalMm": 1.6,
        "finishedMm": 1.4862,
        "tolerance": "±10%",
        "layers": [
          {
            "name": "L1",
            "kind": "copper",
            "label": "外层铜厚 1oz",
            "mm": 0.035
          },
          {
            "name": "PP",
            "kind": "pp",
            "label": "PP 1080 ×1",
            "mm": 0.084,
            "dk": 3.91
          },
          {
            "name": "PP",
            "kind": "pp",
            "label": "PP 1080 ×1 RC67%",
            "mm": 0.0764,
            "dk": 3.91
          },
          {
            "name": "L2",
            "kind": "copper",
            "label": "内层铜厚 0.5oz",
            "mm": 0.0152
          },
          {
            "name": "CORE",
            "kind": "core",
            "label": "芯板 1.1mm H/HOZ 含铜",
            "mm": 1.065,
            "dk": 4.6
          },
          {
            "name": "L3",
            "kind": "copper",
            "label": "内层铜厚 0.5oz",
            "mm": 0.0152
          },
          {
            "name": "PP",
            "kind": "pp",
            "label": "PP 1080 ×1 RC67%",
            "mm": 0.0764,
            "dk": 3.91
          },
          {
            "name": "PP",
            "kind": "pp",
            "label": "PP 1080 ×1",
            "mm": 0.084,
            "dk": 3.91
          },
          {
            "name": "L4",
            "kind": "copper",
            "label": "外层铜厚 1oz",
            "mm": 0.035
          }
        ]
      },
      {
        "id": "JLC04161H-2116",
        "group": "四层 1.6mm · 2116 系",
        "note": "表层介质 0.1164mm，线宽介于 7628 与 3313 之间",
        "copperLayers": 4,
        "nominalMm": 1.6,
        "finishedMm": 1.5982,
        "tolerance": "±10%",
        "layers": [
          {
            "name": "L1",
            "kind": "copper",
            "label": "外层铜厚 1oz",
            "mm": 0.035
          },
          {
            "name": "PP",
            "kind": "pp",
            "label": "PP 2116 ×1 RC54%",
            "mm": 0.1164,
            "dk": 4.16
          },
          {
            "name": "L2",
            "kind": "copper",
            "label": "内层铜厚 0.5oz",
            "mm": 0.0152
          },
          {
            "name": "CORE",
            "kind": "core",
            "label": "芯板 1.3mm H/HOZ 含铜",
            "mm": 1.265,
            "dk": 4.6
          },
          {
            "name": "L3",
            "kind": "copper",
            "label": "内层铜厚 0.5oz",
            "mm": 0.0152
          },
          {
            "name": "PP",
            "kind": "pp",
            "label": "PP 2116 ×1 RC54%",
            "mm": 0.1164,
            "dk": 4.16
          },
          {
            "name": "L4",
            "kind": "copper",
            "label": "外层铜厚 1oz",
            "mm": 0.035
          }
        ]
      },
      {
        "id": "JLC04161H-2116A",
        "group": "四层 1.6mm · 2116 系",
        "note": "2116 + 7628 组合，0.6mm 芯板",
        "copperLayers": 4,
        "nominalMm": 1.6,
        "finishedMm": 1.6172,
        "tolerance": "±10%",
        "layers": [
          {
            "name": "L1",
            "kind": "copper",
            "label": "外层铜厚 1oz",
            "mm": 0.035
          },
          {
            "name": "PP",
            "kind": "pp",
            "label": "PP 2116 ×1",
            "mm": 0.124,
            "dk": 4.16
          },
          {
            "name": "PP",
            "kind": "pp",
            "label": "PP 7628 ×1",
            "mm": 0.218,
            "dk": 4.4
          },
          {
            "name": "PP",
            "kind": "pp",
            "label": "PP 2116 ×1 RC54%",
            "mm": 0.1164,
            "dk": 4.16
          },
          {
            "name": "L2",
            "kind": "copper",
            "label": "内层铜厚 0.5oz",
            "mm": 0.0152
          },
          {
            "name": "CORE",
            "kind": "core",
            "label": "芯板 0.6mm H/HOZ 不含铜",
            "mm": 0.6,
            "dk": 4.6
          },
          {
            "name": "L3",
            "kind": "copper",
            "label": "内层铜厚 0.5oz",
            "mm": 0.0152
          },
          {
            "name": "PP",
            "kind": "pp",
            "label": "PP 2116 ×1 RC54%",
            "mm": 0.1164,
            "dk": 4.16
          },
          {
            "name": "PP",
            "kind": "pp",
            "label": "PP 7628 ×1",
            "mm": 0.218,
            "dk": 4.4
          },
          {
            "name": "PP",
            "kind": "pp",
            "label": "PP 2116 ×1",
            "mm": 0.124,
            "dk": 4.16
          },
          {
            "name": "L4",
            "kind": "copper",
            "label": "外层铜厚 1oz",
            "mm": 0.035
          }
        ]
      },
      {
        "id": "JLC04161H-2116B",
        "group": "四层 1.6mm · 2116 系",
        "note": "2116 + 7628，0.9mm 芯板",
        "copperLayers": 4,
        "nominalMm": 1.6,
        "finishedMm": 1.6342,
        "tolerance": "±10%",
        "layers": [
          {
            "name": "L1",
            "kind": "copper",
            "label": "外层铜厚 1oz",
            "mm": 0.035
          },
          {
            "name": "PP",
            "kind": "pp",
            "label": "PP 2116 ×1",
            "mm": 0.124,
            "dk": 4.16
          },
          {
            "name": "PP",
            "kind": "pp",
            "label": "PP 7628 ×1",
            "mm": 0.2104,
            "dk": 4.4
          },
          {
            "name": "L2",
            "kind": "copper",
            "label": "内层铜厚 0.5oz",
            "mm": 0.0152
          },
          {
            "name": "CORE",
            "kind": "core",
            "label": "芯板 0.9mm H/HOZ 含铜",
            "mm": 0.865,
            "dk": 4.6
          },
          {
            "name": "L3",
            "kind": "copper",
            "label": "内层铜厚 0.5oz",
            "mm": 0.0152
          },
          {
            "name": "PP",
            "kind": "pp",
            "label": "PP 7628 ×1",
            "mm": 0.2104,
            "dk": 4.4
          },
          {
            "name": "PP",
            "kind": "pp",
            "label": "PP 2116 ×1",
            "mm": 0.124,
            "dk": 4.16
          },
          {
            "name": "L4",
            "kind": "copper",
            "label": "外层铜厚 1oz",
            "mm": 0.035
          }
        ]
      },
      {
        "id": "JLC04161H-2116C",
        "group": "四层 1.6mm · 2116 系",
        "note": "2116 + 1080，表层介质 0.124mm",
        "copperLayers": 4,
        "nominalMm": 1.6,
        "finishedMm": 1.5662,
        "tolerance": "±10%",
        "layers": [
          {
            "name": "L1",
            "kind": "copper",
            "label": "外层铜厚 1oz",
            "mm": 0.035
          },
          {
            "name": "PP",
            "kind": "pp",
            "label": "PP 2116 ×1",
            "mm": 0.124,
            "dk": 4.16
          },
          {
            "name": "PP",
            "kind": "pp",
            "label": "PP 1080 ×1 RC67%",
            "mm": 0.0764,
            "dk": 3.91
          },
          {
            "name": "L2",
            "kind": "copper",
            "label": "内层铜厚 0.5oz",
            "mm": 0.0152
          },
          {
            "name": "CORE",
            "kind": "core",
            "label": "芯板 1.1mm H/HOZ 含铜",
            "mm": 1.065,
            "dk": 4.6
          },
          {
            "name": "L3",
            "kind": "copper",
            "label": "内层铜厚 0.5oz",
            "mm": 0.0152
          },
          {
            "name": "PP",
            "kind": "pp",
            "label": "PP 1080 ×1 RC67%",
            "mm": 0.0764,
            "dk": 3.91
          },
          {
            "name": "PP",
            "kind": "pp",
            "label": "PP 2116 ×1",
            "mm": 0.124,
            "dk": 4.16
          },
          {
            "name": "L4",
            "kind": "copper",
            "label": "外层铜厚 1oz",
            "mm": 0.035
          }
        ]
      },
      {
        "id": "JLC06161H-3313",
        "group": "六层 1.6mm",
        "note": "六层对称结构，L2/L5 为地平面，表层介质 0.0994mm",
        "copperLayers": 6,
        "nominalMm": 1.6,
        "finishedMm": 1.5384,
        "tolerance": "±10%",
        "layers": [
          {
            "name": "L1",
            "kind": "copper",
            "label": "外层铜厚 1oz",
            "mm": 0.035
          },
          {
            "name": "PP",
            "kind": "pp",
            "label": "PP 3313 ×1 RC57%",
            "mm": 0.0994,
            "dk": 4.1
          },
          {
            "name": "L2",
            "kind": "copper",
            "label": "内层铜厚 0.5oz",
            "mm": 0.0152
          },
          {
            "name": "CORE",
            "kind": "core",
            "label": "芯板 0.55mm H/H 不含铜",
            "mm": 0.55,
            "dk": 4.6
          },
          {
            "name": "L3",
            "kind": "copper",
            "label": "内层铜厚 0.5oz",
            "mm": 0.0152
          },
          {
            "name": "PP",
            "kind": "pp",
            "label": "PP 2116 ×1",
            "mm": 0.1088,
            "dk": 4.16
          },
          {
            "name": "L4",
            "kind": "copper",
            "label": "内层铜厚 0.5oz",
            "mm": 0.0152
          },
          {
            "name": "CORE",
            "kind": "core",
            "label": "芯板 0.55mm H/H 不含铜",
            "mm": 0.55,
            "dk": 4.6
          },
          {
            "name": "L5",
            "kind": "copper",
            "label": "内层铜厚 0.5oz",
            "mm": 0.0152
          },
          {
            "name": "PP",
            "kind": "pp",
            "label": "PP 3313 ×1 RC57%",
            "mm": 0.0994,
            "dk": 4.1
          },
          {
            "name": "L6",
            "kind": "copper",
            "label": "外层铜厚 1oz",
            "mm": 0.035
          }
        ]
      },
      {
        "id": "JLC06161H-7628",
        "group": "六层 1.6mm",
        "note": "0.4mm 薄芯板，L2/L5 地平面",
        "copperLayers": 6,
        "nominalMm": 1.6,
        "finishedMm": 1.5544,
        "tolerance": "±10%",
        "layers": [
          {
            "name": "L1",
            "kind": "copper",
            "label": "外层铜厚 1oz",
            "mm": 0.035
          },
          {
            "name": "PP",
            "kind": "pp",
            "label": "PP 7628 ×1",
            "mm": 0.2104,
            "dk": 4.4
          },
          {
            "name": "L2",
            "kind": "copper",
            "label": "内层铜厚 0.5oz",
            "mm": 0.0152
          },
          {
            "name": "CORE",
            "kind": "core",
            "label": "芯板 0.4mm H/HOZ 不含铜",
            "mm": 0.4,
            "dk": 4.6
          },
          {
            "name": "L3",
            "kind": "copper",
            "label": "内层铜厚 0.5oz",
            "mm": 0.0152
          },
          {
            "name": "PP",
            "kind": "pp",
            "label": "PP 7628 ×1",
            "mm": 0.2028,
            "dk": 4.4
          },
          {
            "name": "L4",
            "kind": "copper",
            "label": "内层铜厚 0.5oz",
            "mm": 0.0152
          },
          {
            "name": "CORE",
            "kind": "core",
            "label": "芯板 0.4mm H/HOZ 不含铜",
            "mm": 0.4,
            "dk": 4.6
          },
          {
            "name": "L5",
            "kind": "copper",
            "label": "内层铜厚 0.5oz",
            "mm": 0.0152
          },
          {
            "name": "PP",
            "kind": "pp",
            "label": "PP 7628 ×1",
            "mm": 0.2104,
            "dk": 4.4
          },
          {
            "name": "L6",
            "kind": "copper",
            "label": "外层铜厚 1oz",
            "mm": 0.035
          }
        ]
      },
      {
        "id": "JLC06161H-7628D",
        "group": "六层 1.6mm",
        "note": "0.2mm 超薄芯板 + 双层 7628",
        "copperLayers": 6,
        "nominalMm": 1.6,
        "finishedMm": 1.5904,
        "tolerance": "±10%",
        "layers": [
          {
            "name": "L1",
            "kind": "copper",
            "label": "外层铜厚 1oz",
            "mm": 0.035
          },
          {
            "name": "PP",
            "kind": "pp",
            "label": "PP 7628 ×1",
            "mm": 0.218,
            "dk": 4.4
          },
          {
            "name": "PP",
            "kind": "pp",
            "label": "PP 7628 ×1",
            "mm": 0.2104,
            "dk": 4.4
          },
          {
            "name": "L2",
            "kind": "copper",
            "label": "内层铜厚 0.5oz",
            "mm": 0.0152
          },
          {
            "name": "CORE",
            "kind": "core",
            "label": "芯板 0.2mm H/HOZ 不含铜",
            "mm": 0.2,
            "dk": 4.6
          },
          {
            "name": "L3",
            "kind": "copper",
            "label": "内层铜厚 0.5oz",
            "mm": 0.0152
          },
          {
            "name": "PP",
            "kind": "pp",
            "label": "PP 7628 ×1",
            "mm": 0.2028,
            "dk": 4.4
          },
          {
            "name": "L4",
            "kind": "copper",
            "label": "内层铜厚 0.5oz",
            "mm": 0.0152
          },
          {
            "name": "CORE",
            "kind": "core",
            "label": "芯板 0.2mm H/HOZ 不含铜",
            "mm": 0.2,
            "dk": 4.6
          },
          {
            "name": "L5",
            "kind": "copper",
            "label": "内层铜厚 0.5oz",
            "mm": 0.0152
          },
          {
            "name": "PP",
            "kind": "pp",
            "label": "PP 7628 ×1",
            "mm": 0.2104,
            "dk": 4.4
          },
          {
            "name": "PP",
            "kind": "pp",
            "label": "PP 7628 ×1",
            "mm": 0.218,
            "dk": 4.4
          },
          {
            "name": "L6",
            "kind": "copper",
            "label": "外层铜厚 1oz",
            "mm": 0.035
          }
        ]
      },
      {
        "id": "JLC06161H-1080",
        "group": "六层 1.6mm",
        "note": "表层 1080 最薄，L2/L5 地平面，高速信号首选",
        "copperLayers": 6,
        "nominalMm": 1.6,
        "finishedMm": 1.594,
        "tolerance": "±10%",
        "layers": [
          {
            "name": "L1",
            "kind": "copper",
            "label": "外层铜厚 1oz",
            "mm": 0.035
          },
          {
            "name": "PP",
            "kind": "pp",
            "label": "PP 1080 ×1 RC67%",
            "mm": 0.0764,
            "dk": 3.91
          },
          {
            "name": "L2",
            "kind": "copper",
            "label": "内层铜厚 0.5oz",
            "mm": 0.0152
          },
          {
            "name": "CORE",
            "kind": "core",
            "label": "芯板 0.55mm H/H 不含铜",
            "mm": 0.55,
            "dk": 4.6
          },
          {
            "name": "L3",
            "kind": "copper",
            "label": "内层铜厚 0.5oz",
            "mm": 0.0152
          },
          {
            "name": "PP",
            "kind": "pp",
            "label": "PP 7628 ×1",
            "mm": 0.2104,
            "dk": 4.4
          },
          {
            "name": "L4",
            "kind": "copper",
            "label": "内层铜厚 0.5oz",
            "mm": 0.0152
          },
          {
            "name": "CORE",
            "kind": "core",
            "label": "芯板 0.55mm H/H 不含铜",
            "mm": 0.55,
            "dk": 4.6
          },
          {
            "name": "L5",
            "kind": "copper",
            "label": "内层铜厚 0.5oz",
            "mm": 0.0152
          },
          {
            "name": "PP",
            "kind": "pp",
            "label": "PP 1080 ×1 RC67%",
            "mm": 0.0764,
            "dk": 3.91
          },
          {
            "name": "L6",
            "kind": "copper",
            "label": "外层铜厚 1oz",
            "mm": 0.035
          }
        ]
      },
      {
        "id": "JLC06161H-1080A",
        "group": "六层 1.6mm",
        "note": "0.6mm 芯板 + 3313 中隔层",
        "copperLayers": 6,
        "nominalMm": 1.6,
        "finishedMm": 1.583,
        "tolerance": "±10%",
        "layers": [
          {
            "name": "L1",
            "kind": "copper",
            "label": "外层铜厚 1oz",
            "mm": 0.035
          },
          {
            "name": "PP",
            "kind": "pp",
            "label": "PP 1080 ×1 RC67%",
            "mm": 0.0764,
            "dk": 3.91
          },
          {
            "name": "L2",
            "kind": "copper",
            "label": "内层铜厚 0.5oz",
            "mm": 0.0152
          },
          {
            "name": "CORE",
            "kind": "core",
            "label": "芯板 0.6mm H/HOZ 不含铜",
            "mm": 0.6,
            "dk": 4.6
          },
          {
            "name": "L3",
            "kind": "copper",
            "label": "内层铜厚 0.5oz",
            "mm": 0.0152
          },
          {
            "name": "PP",
            "kind": "pp",
            "label": "PP 3313 ×1 RC57%",
            "mm": 0.0994,
            "dk": 4.1
          },
          {
            "name": "L4",
            "kind": "copper",
            "label": "内层铜厚 0.5oz",
            "mm": 0.0152
          },
          {
            "name": "CORE",
            "kind": "core",
            "label": "芯板 0.6mm H/HOZ 不含铜",
            "mm": 0.6,
            "dk": 4.6
          },
          {
            "name": "L5",
            "kind": "copper",
            "label": "内层铜厚 0.5oz",
            "mm": 0.0152
          },
          {
            "name": "PP",
            "kind": "pp",
            "label": "PP 1080 ×1 RC67%",
            "mm": 0.0764,
            "dk": 3.91
          },
          {
            "name": "L6",
            "kind": "copper",
            "label": "外层铜厚 1oz",
            "mm": 0.035
          }
        ]
      }
    ]
  };
  /* <</STACKUPS>> */

  // ---------------------------------------------------------------------------
  // 二、纯算法：叠层解析 / 阻抗求解
  // ---------------------------------------------------------------------------

  function microstripZ0(er, h, w, t) {
    var eff = 0.8 * w + (t || 1.4);
    if (eff <= 0 || h <= 0) return 0;
    return (87 / Math.sqrt(er + 1.41)) * Math.log((5.98 * h) / eff);
  }

  function widthForZ0(er, h, t, targetZ0) {
    var lo = 2,
      hi = 400;
    for (var i = 0; i < 80; i++) {
      var mid = (lo + hi) / 2;
      if (microstripZ0(er, h, mid, t) > targetZ0) lo = mid;
      else hi = mid;
    }
    return Math.round(((lo + hi) / 2) * 10) / 10;
  }

  function diffZ0(er, h, w, s, t) {
    return 2 * microstripZ0(er, h, w, t) * (1 - 0.48 * Math.exp((-0.96 * s) / h));
  }

  function widthForDiffZ0(er, h, s, t, targetDiff) {
    var lo = 2,
      hi = 400;
    for (var i = 0; i < 80; i++) {
      var mid = (lo + hi) / 2;
      if (diffZ0(er, h, mid, s, t) > targetDiff) lo = mid;
      else hi = mid;
    }
    return Math.round(((lo + hi) / 2) * 10) / 10;
  }

  function stackContext(rec) {
    var layers = (rec && rec.layers) || [];
    var totalMm = 0;
    var seenCopper = 0;
    var hMm = 0;
    var dkW = 0;
    for (var i = 0; i < layers.length; i++) {
      var L = layers[i];
      totalMm += Number(L.mm) || 0;
      if (L.kind === "copper") {
        seenCopper++;
        continue;
      }
      if (seenCopper === 1) {
        var mm = Number(L.mm) || 0;
        hMm += mm;
        dkW += mm * (Number(L.dk) || JLC_LIB.dkTable.CORE);
      }
    }
    return {
      id: rec && rec.id,
      group: rec && rec.group,
      note: rec && rec.note,
      copperLayers: (rec && rec.copperLayers) || 2,
      totalMil: totalMm * MM2MIL,
      hMil: hMm * MM2MIL,
      er: hMm > 0 ? dkW / hMm : JLC_LIB.dkTable.CORE,
      layers: layers
    };
  }

  function stackContextFromBoard(st) {
    var layers = (st && st.layers) || [];
    var out = {
      id: "board",
      group: "当前板实际叠层",
      copperLayers: 2,
      totalMil: Number(st && st.totalThickness) || 63,
      hMil: 31.5,
      er: 4.4,
      layers: []
    };
    var seenCopper = 0;
    var h = 0;
    var dkW = 0;
    var copper = 0;
    for (var i = 0; i < layers.length; i++) {
      var L = layers[i];
      var th = Number(L.thickness) || 0;
      out.layers.push({
        name: L.layerName,
        kind: L.kind,
        label: L.material ? L.material + " · " + (L.layerType || "") : L.layerType || L.layerName,
        mm: th / MM2MIL,
        dk: L.permittivity || null
      });
      if (L.kind === "copper") {
        copper++;
        seenCopper++;
        continue;
      }
      if (L.kind === "dielectric" && seenCopper === 1) {
        h += th;
        dkW += th * (Number(L.permittivity) || 4.4);
      }
    }
    out.copperLayers = copper || 2;
    if (h > 0) {
      out.hMil = h;
      out.er = dkW / h;
    }
    return out;
  }

  function findStackup(id) {
    var list = JLC_LIB.stackups;
    for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
    return list[0] || null;
  }

  function planStackup(ctx, opts) {
    var t = (opts && opts.t) || 1.4;
    var single = (opts && opts.single) || [{ name: "单端信号", targetZ0: 50 }];
    var diff = (opts && opts.diff) || [];
    var h = ctx.hMil;
    var er = ctx.er;

    var singles = single.map(function (tg) {
      var w = widthForZ0(er, h, t, tg.targetZ0);
      var achieved = microstripZ0(er, h, w, t);
      return {
        name: tg.name,
        targetZ0: tg.targetZ0,
        widthMil: w,
        widthMm: Math.round((w / MM2MIL) * 1000) / 1000,
        achievedZ0: Math.round(achieved * 100) / 100,
        errorPct: Math.round((Math.abs(achieved - tg.targetZ0) / tg.targetZ0) * 10000) / 100,
        practical: w <= 60 && w >= 3.5
      };
    });

    var diffs = diff.map(function (tg) {
      var s = tg.gapMil || Math.max(4, Math.round(h * 0.8));
      var w = widthForDiffZ0(er, h, s, t, tg.targetZ0);
      var achieved = diffZ0(er, h, w, s, t);
      return {
        name: tg.name,
        targetZ0: tg.targetZ0,
        gapMil: s,
        widthMil: w,
        widthMm: Math.round((w / MM2MIL) * 1000) / 1000,
        achievedZ0: Math.round(achieved * 100) / 100,
        errorPct: Math.round((Math.abs(achieved - tg.targetZ0) / tg.targetZ0) * 10000) / 100,
        practical: w <= 40 && w >= 2.5
      };
    });

    return {
      copperLayers: ctx.copperLayers,
      totalMil: Math.round(ctx.totalMil * 10) / 10,
      hMil: Math.round(h * 10) / 10,
      er: Math.round(er * 100) / 100,
      stack: stackNames(ctx.copperLayers),
      singles: singles,
      diffs: diffs,
      feasible: singles.every(function (s) { return s.practical; })
    };
  }

  function stackNames(n) {
    var seq = [];
    for (var i = 0; i < n; i++) {
      var role = i === 0 || i === n - 1 ? "SIG" : i % 2 === 1 ? "GND" : "PWR/SIG";
      seq.push("L" + (i + 1) + "(" + role + ")");
    }
    return seq;
  }

  // ---------------------------------------------------------------------------
  // 三、纯算法：布局求解（重叠是硬约束）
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

  /** 两个元件是否重叠（含最小间距） */
  function overlaps(a, b, gap) {
    var g = gap == null ? MIN_GAP : gap;
    return Math.abs(a.x - b.x) < a.hw + b.hw + g && Math.abs(a.y - b.y) < a.hh + b.hh + g;
  }

  /** 重叠面积：平方增长，轻微挤压也有明确惩罚 */
  function overlapAreaOf(comps) {
    var area = 0;
    for (var i = 0; i < comps.length; i++) {
      for (var j = i + 1; j < comps.length; j++) {
        var ox = comps[i].hw + comps[j].hw + MIN_GAP - Math.abs(comps[i].x - comps[j].x);
        var oy = comps[i].hh + comps[j].hh + MIN_GAP - Math.abs(comps[i].y - comps[j].y);
        if (ox > 0 && oy > 0) area += ox * oy;
      }
    }
    return area;
  }

  function outOfBoardOf(comps, bbox) {
    if (!bbox) return 0;
    var m = bbox.margin == null ? 15 : bbox.margin;
    var out = 0;
    for (var i = 0; i < comps.length; i++) {
      var c = comps[i];
      var left = bbox.x0 + m + c.hw,
        right = bbox.x1 - m - c.hw,
        bottom = bbox.y0 + m + c.hh,
        top = bbox.y1 - m - c.hh;
      if (left > right) {
        out += Math.abs(c.x - (bbox.x0 + bbox.x1) / 2) - c.hw;
        continue;
      }
      if (c.x < left) out += left - c.x;
      if (c.x > right) out += c.x - right;
      if (c.y < bottom) out += bottom - c.y;
      if (c.y > top) out += c.y - top;
    }
    return out;
  }

  function wirelengthOf(comps, nets) {
    var byId = {};
    var i, n, p;
    for (i = 0; i < comps.length; i++) byId[comps[i].id] = comps[i];
    var wl = 0;
    for (n = 0; n < nets.length; n++) {
      var pins = nets[n].pins;
      var minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, cnt = 0;
      for (p = 0; p < pins.length; p++) {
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
    return wl;
  }

  /**
   * 综合代价
   * @param {Array} comps [{id,x,y,hw,hh,locked,anchorX,anchorY,anchorR}]
   */
  function costOf(comps, nets, bbox) {
    var wl = wirelengthOf(comps, nets);
    var area = overlapAreaOf(comps);
    var out = outOfBoardOf(comps, bbox);

    // 接口锚定：连接器偏离原位超出 anchorR 的部分罚分
    var drift = 0;
    for (var i = 0; i < comps.length; i++) {
      var c = comps[i];
      if (c.anchorR == null) continue;
      var dx = c.x - c.anchorX;
      var dy = c.y - c.anchorY;
      var d = Math.sqrt(dx * dx + dy * dy);
      if (d > c.anchorR) drift += d - c.anchorR;
    }

    return {
      total: wl + 0.06 * area + 30 * out + 20 * drift,
      wl: wl,
      overlap: area,
      out: out,
      drift: drift
    };
  }

  /** 夹进板框并按网格吸附 */
  function clampInto(comp, bbox) {
    if (!bbox) return;
    var m = bbox.margin == null ? 15 : bbox.margin;
    var left = bbox.x0 + m + comp.hw,
      right = bbox.x1 - m - comp.hw,
      bottom = bbox.y0 + m + comp.hh,
      top = bbox.y1 - m - comp.hh;
    if (left > right) comp.x = (bbox.x0 + bbox.x1) / 2;
    else comp.x = Math.max(left, Math.min(right, comp.x));
    if (bottom > top) comp.y = (bbox.y0 + bbox.y1) / 2;
    else comp.y = Math.max(bottom, Math.min(top, comp.y));

    comp.x = Math.round(comp.x / GRID) * GRID;
    comp.y = Math.round(comp.y / GRID) * GRID;
  }

  function collides(comp, comps, selfIndex) {
    for (var i = 0; i < comps.length; i++) {
      if (i === selfIndex) continue;
      if (overlaps(comp, comps[i], MIN_GAP)) return true;
    }
    return false;
  }

  /**
   * 模拟退火：任何会造成重叠的移动直接拒绝
   * 这样输出不会"挤成一坨"，这是硬约束不是罚分
   */
  function anneal(opts) {
    var maxShift = opts.maxShift == null ? 120 : opts.maxShift;
    var comps = opts.comps.map(function (c) {
      return {
        id: c.id,
        x: c.x,
        y: c.y,
        hw: c.hw,
        hh: c.hh,
        locked: !!c.locked,
        anchorX: c.anchorX,
        anchorY: c.anchorY,
        anchorR: c.anchorR,
        ox: c.x,
        oy: c.y
      };
    });
    var movable = [];
    for (var mi = 0; mi < comps.length; mi++) if (!comps[mi].locked) movable.push(mi);

    var nets = opts.nets || [];
    var bbox = opts.bbox;
    var iters = opts.iterations || 4000;
    var rand = mulberry32(opts.seed == null ? 42 : opts.seed);

    var cur = costOf(comps, nets, bbox).total;
    var best = cur;
    var bestPos = comps.map(function (c) {
      return { id: c.id, x: c.x, y: c.y };
    });

    if (!movable.length) {
      return { cost: best, positions: bestPos, iterations: 0, seed: opts.seed == null ? 42 : opts.seed, movable: 0, rejected: 0 };
    }

    var T0 = Math.max(1, cur * 0.02),
      T1 = 0.01;
    var span = bbox ? Math.min(bbox.x1 - bbox.x0, bbox.y1 - bbox.y0) : 400;
    var rejected = 0;

    for (var i = 0; i < iters; i++) {
      var T = T0 * Math.pow(T1 / T0, i / iters);
      var idx = movable[Math.floor(rand() * movable.length)];
      var c = comps[idx];
      var ox = c.x,
        oy = c.y;
      var step = Math.min(span * 0.06, maxShift) * (0.3 + T / T0);
      c.x = ox + (rand() - 0.5) * 2 * step;
      c.y = oy + (rand() - 0.5) * 2 * step;
      clampInto(c, bbox);

      // 单件位移上限：这是"优化"而不是"重排"的硬保证
      if (Math.abs(c.x - c.ox) > maxShift) c.x = c.ox + Math.sign(c.x - c.ox) * maxShift;
      if (Math.abs(c.y - c.oy) > maxShift) c.y = c.oy + Math.sign(c.y - c.oy) * maxShift;

      if (collides(c, comps, idx)) {
        c.x = ox;
        c.y = oy;
        rejected++;
        continue;
      }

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

    return {
      cost: best,
      positions: bestPos,
      iterations: iters,
      seed: opts.seed == null ? 42 : opts.seed,
      movable: movable.length,
      rejected: rejected
    };
  }

  /**
   * 合法化：把任意坐标（AI 给的、或外部导入的）变成可落地布局
   * 1) 锁定件先占位 2) 逐个夹进板框 3) 冲突则螺旋外推找最近空位
   */
  function legalize(positions, comps, bbox) {
    var byId = {};
    var i;
    for (i = 0; i < comps.length; i++) {
      byId[comps[i].id] = {
        id: comps[i].id,
        x: comps[i].x,
        y: comps[i].y,
        hw: comps[i].hw,
        hh: comps[i].hh,
        locked: comps[i].locked
      };
    }

    var placed = [];
    var unresolved = [];
    var given = {};
    for (i = 0; i < positions.length; i++) given[positions[i].id] = true;

    // 锁定件 + 本次没给坐标的元件都当固定障碍，否则微调会把元件推到别人身上
    for (i = 0; i < comps.length; i++) {
      if (comps[i].locked || !given[comps[i].id]) placed.push(byId[comps[i].id]);
    }

    for (i = 0; i < positions.length; i++) {
      var p = positions[i];
      var c = byId[p.id];
      if (!c || c.locked) continue;
      var cand = { id: c.id, x: p.x, y: p.y, hw: c.hw, hh: c.hh };
      clampInto(cand, bbox);
      if (!collides(cand, placed, -1)) placed.push(cand);
      else {
        var found = spiralFree(cand, placed, bbox);
        if (found) placed.push(found);
        else unresolved.push(c.id);
      }
    }

    return {
      positions: placed.map(function (c) { return { id: c.id, x: c.x, y: c.y }; }),
      unresolved: unresolved
    };
  }

  /** 螺旋外推找最近的不冲突位置 */
  function spiralFree(comp, placed, bbox) {
    var stepX = Math.max(comp.hw + MIN_GAP, 20);
    var stepY = Math.max(comp.hh + MIN_GAP, 20);
    for (var ring = 1; ring <= 40; ring++) {
      for (var a = 0; a < 12; a++) {
        var ang = (a / 12) * Math.PI * 2;
        var cand = {
          id: comp.id,
          x: comp.x + Math.cos(ang) * stepX * ring,
          y: comp.y + Math.sin(ang) * stepY * ring,
          hw: comp.hw,
          hh: comp.hh
        };
        clampInto(cand, bbox);
        if (!collides(cand, placed, -1)) return cand;
      }
    }
    return null;
  }

  // ---------------------------------------------------------------------------
  // 四、编辑器交互
  // ---------------------------------------------------------------------------

  async function toast(msg, title) {
    try {
      eda.sys_Dialog.showInformationMessage(String(msg), title || "AI 布局助手");
    } catch (e) {
      try { eda.sys_Dialog.showInformationMessage(String(msg)); } catch (e2) {}
    }
  }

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

  async function getCurrentBoard() {
    var p = await eda.dmt_Project.getCurrentProjectInfo();
    if (!p || !p.data) throw new Error("没有打开的工程");
    var board = null;
    for (var i = 0; i < p.data.length; i++) {
      if (p.data[i].pcb) { board = p.data[i]; break; }
    }
    if (!board) throw new Error("当前工程没有 PCB 文档");
    return { project: p, board: board, pcbUuid: board.pcb.uuid };
  }

  async function readBoardStack() {
    try {
      var st = await eda.pcb_Layer.getStackup();
      if (!st || !st.layers) throw new Error("empty");
      var ctx = stackContextFromBoard(st);
      if (st.unit && /mm/i.test(st.unit)) {
        ctx.totalMil *= MM2MIL;
        ctx.hMil *= MM2MIL;
      }
      return ctx;
    } catch (e) {
      return {
        id: "board",
        group: "当前板实际叠层",
        copperLayers: 2,
        totalMil: 63,
        hMil: 31.5,
        er: 4.4,
        layers: [],
        error: String((e && e.message) || e)
      };
    }
  }

  /** 折线多边形轮廓，实测格式 [x0,y0,'L',x1,y1,...] */
  function polygonPoints(src) {
    var pts = [];
    if (!src || !src.length) return pts;
    if (typeof src[0] === "number" && typeof src[1] === "number") pts.push([src[0], src[1]]);
    for (var i = 3; i + 1 < src.length; i += 2) {
      if (typeof src[i] === "number" && typeof src[i + 1] === "number") pts.push([src[i], src[i + 1]]);
    }
    return pts;
  }

  async function readBBox() {
    var xs = [],
      ys = [];
    try {
      var lines = await eda.pcb_PrimitivePolyline.getAll();
      for (var i = 0; i < (lines || []).length; i++) {
        var ln = lines[i];
        if (Number(ln.getState_Layer()) !== 11) continue;
        var poly = ln.getState_Polygon();
        var src = poly && poly.getSource ? poly.getSource() : null;
        var pts = polygonPoints(src);
        for (var k = 0; k < pts.length; k++) {
          xs.push(pts[k][0]);
          ys.push(pts[k][1]);
        }
      }
    } catch (e) {
      return null;
    }
    if (!xs.length) return null;
    return {
      x0: Math.min.apply(null, xs),
      x1: Math.max.apply(null, xs),
      y0: Math.min.apply(null, ys),
      y1: Math.max.apply(null, ys),
      margin: 15
    };
  }

  function padExtent(padShape, rotationDeg) {
    var w = 0,
      h = 0;
    if (padShape && padShape.length >= 3) {
      w = Number(padShape[1]) || 0;
      h = Number(padShape[2]) || 0;
    }
    if (w <= 0 || h <= 0) return { hw: 0, hh: 0 };
    var rad = ((Number(rotationDeg) || 0) * Math.PI) / 180;
    var c = Math.abs(Math.cos(rad));
    var s = Math.abs(Math.sin(rad));
    return { hw: (w * c + h * s) / 2, hh: (w * s + h * c) / 2 };
  }

  /** 连接器类位号：贴边件，默认锁定 */
  function isConnector(designator) {
    return /^(J|P|USB|DC|BT|CN|X)\d*/i.test(String(designator || ""));
  }

  async function collectState() {
    var ctx = await getCurrentBoard();
    await eda.dmt_EditorControl.openDocument(ctx.pcbUuid);
    await new Promise(function (r) { setTimeout(r, 2000); });

    var comps = await eda.pcb_PrimitiveComponent.getAll();
    var list = [];
    var netMap = {};

    for (var i = 0; i < (comps || []).length; i++) {
      var c = comps[i];
      var id = c.getState_PrimitiveId();
      var des = c.getState_Designator();
      if (!des) continue;

      var cx = c.getState_X();
      var cy = c.getState_Y();
      var locked = false;
      try { locked = !!c.getState_PrimitiveLock(); } catch (e) {}

      var pins = [];
      try { pins = (await eda.pcb_PrimitiveComponent.getAllPinsByPrimitiveId(id)) || []; } catch (e) {}

      var minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
      for (var k = 0; k < pins.length; k++) {
        var px = pins[k].getState_X();
        var py = pins[k].getState_Y();
        var ext = padExtent(
          pins[k].getState_Pad ? pins[k].getState_Pad() : null,
          pins[k].getState_Rotation ? pins[k].getState_Rotation() : 0
        );
        if (px - ext.hw < minX) minX = px - ext.hw;
        if (px + ext.hw > maxX) maxX = px + ext.hw;
        if (py - ext.hh < minY) minY = py - ext.hh;
        if (py + ext.hh > maxY) maxY = py + ext.hh;

        var net = pins[k].getState_Net && pins[k].getState_Net();
        if (!net) continue;
        if (!netMap[net]) netMap[net] = { net: net, pins: [] };
        if (netMap[net].pins.indexOf(id) < 0) netMap[net].pins.push(id);
      }

      var hw = 25,
        hh = 25;
      if (isFinite(minX)) {
        hw = Math.max((maxX - minX) / 2, 12);
        hh = Math.max((maxY - minY) / 2, 12);
      }

      var conn = isConnector(des);
      list.push({
        id: id,
        designator: des,
        x: cx,
        y: cy,
        hw: hw,
        hh: hh,
        locked: locked || conn,
        connector: conn,
        anchorX: cx,
        anchorY: cy,
        anchorR: conn ? 60 : null,
        padCount: pins.length
      });
    }

    return {
      ctx: ctx,
      comps: list,
      nets: Object.keys(netMap).map(function (n) { return netMap[n]; }),
      bbox: await readBBox()
    };
  }

  async function drcResult() {
    try {
      if (eda.pcb_Drc.checkDetailed) {
        var r = await eda.pcb_Drc.checkDetailed({ includeGroups: true });
        return {
          state: (r && r.state) || "unknown",
          total: Number(r && r.totalCount) || 0,
          failedRules: Number(r && r.failedItems) || 0,
          groups: (r && r.groups) || [],
          violations: (r && r.violations) || []
        };
      }
      var v = await eda.pcb_Drc.check(true, false, true);
      var arr = Array.isArray(v) ? v : [];
      return { state: arr.length ? "failed" : "passed", total: arr.length, failedRules: 0, groups: [], violations: arr };
    } catch (e) {
      return { state: "error", total: -1, failedRules: 0, groups: [], violations: [], error: String((e && e.message) || e) };
    }
  }

  function summarizeViolations(res) {
    var counts = {};
    if (res.groups && res.groups.length) {
      for (var g = 0; g < res.groups.length; g++) {
        var cnt = Number(res.groups[g].count) || 0;
        if (cnt > 0) counts[res.groups[g].name || "未分类"] = cnt;
      }
      return counts;
    }
    for (var i = 0; i < (res.violations || []).length; i++) {
      var v = res.violations[i];
      var key = (v && (v.ruleName || v.errorType)) || (typeof v === "string" ? v : "未分类");
      counts[key] = (counts[key] || 0) + 1;
    }
    return counts;
  }

  // ---------------------------------------------------------------------------
  // 五、菜单入口
  // ---------------------------------------------------------------------------

  async function openPanel(intent) {
    try {
      if (intent) {
        try { await eda.sys_Storage.setExtensionUserConfig(INTENT_KEY, intent); } catch (e) {}
      }
      try {
        var exist = await eda.sys_IFrame.isIFrameAlreadyExist(PANEL_ID);
        if (exist) {
          var shown = await eda.sys_IFrame.showIFrame(PANEL_ID);
          if (shown) return;
        }
      } catch (e0) {}

      var ok = await eda.sys_IFrame.openIFrame(PANEL_FILE, 470, 760, PANEL_ID, {
        title: "AI 布局助手",
        minimizeButton: true,
        maximizeButton: true,
        grayscaleMask: false
      });
      if (!ok) await toast("面板打开失败（openIFrame 返回 false）。\n请确认扩展已启用，且允许外部交互。");
    } catch (e) {
      await toast("面板打开失败：" + String((e && e.message) || e));
    }
  }

  async function showPanel() {
    await openPanel("");
  }

  /** 菜单：AI 布局 —— 打开面板并自动开始 AI 方案 */
  async function aiLayout() {
    await openPanel("ai");
  }

  /** 菜单：AI 设置 */
  async function aiSettings() {
    await openPanel("settings");
  }

  /** 菜单：本地求解（离线兜底） */
  async function localOptimize() {
    var groupId = null;
    try {
      var state = await collectState();
      if (!state.comps.length) {
        await toast("PCB 上没有元件，请先从原理图导入。");
        return;
      }
      var movable = state.comps.filter(function (c) { return !c.locked; }).length;
      if (!movable) {
        await toast("所有元件都已锁定（连接器默认锁定），没有可优化的对象。");
        return;
      }

      var before = costOf(state.comps, state.nets, state.bbox);
      var result = anneal({
        comps: state.comps,
        nets: state.nets,
        bbox: state.bbox,
        iterations: 24000,
        seed: 42,
        maxShift: 120
      });

      // 历史遗留的重叠也一并合法化
      var legal = legalize(result.positions, state.comps, state.bbox);
      var finalPos = legal.positions.length ? legal.positions : result.positions;

      var moves = [];
      for (var i = 0; i < finalPos.length; i++) {
        var p = finalPos[i];
        var old = null;
        for (var j = 0; j < state.comps.length; j++) if (state.comps[j].id === p.id) old = state.comps[j];
        if (!old || old.locked) continue;
        if (Math.abs(old.x - p.x) < 1 && Math.abs(old.y - p.y) < 1) continue;
        moves.push({ id: p.id, designator: old.designator, x: p.x, y: p.y });
      }
      if (!moves.length) {
        await toast("当前布局已在最优附近，无需调整。");
        return;
      }

      var after = costOf(
        state.comps.map(function (c) {
          var mv = null;
          for (var k = 0; k < moves.length; k++) if (moves[k].id === c.id) mv = moves[k];
          return mv ? { id: c.id, x: mv.x, y: mv.y, hw: c.hw, hh: c.hh, locked: c.locked } : c;
        }),
        state.nets,
        state.bbox
      );

      var ok = await confirm(
        "本地求解结果：\n" +
        "· 综合代价 " + before.total.toFixed(0) + " → " + after.total.toFixed(0) + "\n" +
        "· 总线长 " + before.wl.toFixed(0) + " → " + after.wl.toFixed(0) + " mil\n" +
        "· 元件重叠面积 " + before.overlap.toFixed(0) + " → " + after.overlap.toFixed(0) + " mil²（0 = 无重叠）\n" +
        "· 移动 " + moves.length + " 个，锁定 " + (state.comps.length - movable) + " 个\n\n" +
        "移动后已有走线会失效，需重新布线。是否应用？（可 Ctrl+Z 整组撤销）"
      );
      if (!ok) { await toast("已取消。"); return; }

      var g = await eda.pcb_Document.beginCommandGroup("AI布局-本地求解");
      groupId = g && g.groupId;
      for (var m = 0; m < moves.length; m++) {
        await eda.pcb_PrimitiveComponent.modify(moves[m].id, { x: moves[m].x, y: moves[m].y });
      }
      if (groupId) await eda.pcb_Document.commitCommandGroup(groupId);
      groupId = null;
      await eda.pcb_Document.save();

      await toast("布局已更新，共移动 " + moves.length + " 个元件。\n请重新执行自动布线，再跑 DRC 复验。");
    } catch (e) {
      if (groupId) {
        try { await eda.pcb_Document.rollbackCommandGroup(groupId); } catch (e2) {}
      }
      await toast("布局优化失败，已回滚：" + String((e && e.message) || e));
    }
  }

  async function showStackupPlan() {
    try {
      var state = await collectState();
      var boardCtx = await readBoardStack();
      var plan = planStackup(boardCtx, {
        single: [
          { name: "单端 50Ω", targetZ0: 50 },
          { name: "单端 45Ω", targetZ0: 45 }
        ],
        diff: [
          { name: "USB 差分 90Ω", targetZ0: 90, gapMil: 6 },
          { name: "以太网差分 100Ω", targetZ0: 100, gapMil: 6 }
        ]
      });

      var lines = [];
      lines.push("【当前叠层】" + plan.copperLayers + " 层铜 · 板厚 " + plan.totalMil + " mil · 外层介质 " + plan.hMil + " mil · Er " + plan.er);
      lines.push("层序：" + plan.stack.join(" / "));
      lines.push("");
      lines.push("【单端线宽】");
      for (var i = 0; i < plan.singles.length; i++) {
        var s = plan.singles[i];
        lines.push("  · " + s.name + " → " + s.widthMil + " mil（" + s.widthMm + " mm），反算 " + s.achievedZ0 + "Ω，误差 " + s.errorPct + "%" + (s.practical ? "" : "  ⚠ 线宽不可布线"));
      }
      lines.push("");
      lines.push("【差分线宽 / 间距】");
      for (var j = 0; j < plan.diffs.length; j++) {
        var d = plan.diffs[j];
        lines.push("  · " + d.name + " → 线宽 " + d.widthMil + " mil（" + d.widthMm + " mm），间距 " + d.gapMil + " mil，反算 " + d.achievedZ0 + "Ω" + (d.practical ? "" : "  ⚠ 需更薄介质"));
      }
      lines.push("");
      if (!plan.feasible) {
        lines.push("【结论】当前叠层做不了受控阻抗（线宽超出可布线范围）。");
        var thin = findStackup("JLC04161H-1080");
        if (thin) {
          var alt = stackContext(thin);
          var altPlan = planStackup(alt, { single: [{ name: "50Ω", targetZ0: 50 }] });
          lines.push("建议改四层 " + thin.id + "（表层介质 " + Math.round(alt.hMil * 10) / 10 + " mil）：50Ω 只需 " + altPlan.singles[0].widthMil + " mil，可正常布线。");
        }
      } else {
        lines.push("【结论】当前叠层可做受控阻抗，按上面线宽走线并把参考面完整铺地。");
      }
      lines.push("");
      lines.push("【当前板况】元件 " + state.comps.length + " 个（锁定 " + state.comps.filter(function (c) { return c.locked; }).length + " 个），网络 " + state.nets.length + " 个");
      if (state.bbox) {
        lines.push("板框 " + (state.bbox.x1 - state.bbox.x0).toFixed(0) + " × " + (state.bbox.y1 - state.bbox.y0).toFixed(0) + " mil");
      }

      await toast(lines.join("\n"));
    } catch (e) {
      await toast("规划失败：" + String((e && e.message) || e));
    }
  }

  async function runHealthCheck() {
    try {
      var state = await collectState();
      var boardCtx = await readBoardStack();
      var drc = await drcResult();
      var counts = summarizeViolations(drc);

      var overlapPairs = 0;
      for (var i = 0; i < state.comps.length; i++) {
        for (var j = i + 1; j < state.comps.length; j++) {
          if (overlaps(state.comps[i], state.comps[j], 0)) overlapPairs++;
        }
      }

      var lines = [];
      lines.push("【叠层】" + boardCtx.copperLayers + " 层 · 板厚 " + Math.round(boardCtx.totalMil) + " mil · 外层介质 " + (Math.round(boardCtx.hMil * 10) / 10) + " mil · Er " + (Math.round(boardCtx.er * 100) / 100));
      lines.push("【板况】元件 " + state.comps.length + " 个（锁定 " + state.comps.filter(function (c) { return c.locked; }).length + "）／网络 " + state.nets.length + " 个");
      if (state.bbox) {
        lines.push("【板框】" + (state.bbox.x1 - state.bbox.x0).toFixed(0) + " × " + (state.bbox.y1 - state.bbox.y0).toFixed(0) + " mil");
      }
      lines.push("【元件重叠】" + (overlapPairs ? "⚠ " + overlapPairs + " 对重叠" : "无"));
      lines.push("");
      if (drc.state === "error") lines.push("【DRC】执行失败：" + (drc.error || ""));
      else if (drc.total === 0) lines.push("【DRC】通过，无违规");
      else {
        lines.push("【DRC】" + drc.total + " 条违规，共 " + Object.keys(counts).length + " 类");
        for (var key in counts) lines.push("  · " + key + " × " + counts[key]);
        if (drc.failedRules > 0) lines.push("  ⚠ 有 " + drc.failedRules + " 条规则检查失败，结果可能不完整");
      }
      lines.push("");
      lines.push("提示：元件重叠 DRC 不检查（DRC 只看铜），堆积问题要用「AI 布局」或「本地求解」解决。");

      await toast(lines.join("\n"));
    } catch (e) {
      await toast("体检失败：" + String((e && e.message) || e));
    }
  }

  var api = {
    showPanel: showPanel,
    aiLayout: aiLayout,
    aiSettings: aiSettings,
    localOptimize: localOptimize,
    showStackupPlan: showStackupPlan,
    runHealthCheck: runHealthCheck,
    _internal: {
      planStackup: planStackup,
      stackContext: stackContext,
      stackContextFromBoard: stackContextFromBoard,
      findStackup: findStackup,
      anneal: anneal,
      costOf: costOf,
      legalize: legalize,
      overlaps: overlaps,
      overlapAreaOf: overlapAreaOf,
      outOfBoardOf: outOfBoardOf,
      wirelengthOf: wirelengthOf,
      microstripZ0: microstripZ0,
      widthForZ0: widthForZ0,
      diffZ0: diffZ0,
      widthForDiffZ0: widthForDiffZ0,
      polygonPoints: polygonPoints,
      padExtent: padExtent,
      collectState: collectState,
      readBBox: readBBox,
      readBoardStack: readBoardStack,
      drcResult: drcResult,
      summarizeViolations: summarizeViolations,
      MIN_GAP: MIN_GAP,
      GRID: GRID,
      lib: JLC_LIB
    }
  };

  try { globalThis.edaLayoutAgent = api; } catch (e) {}

  return api;
})();
