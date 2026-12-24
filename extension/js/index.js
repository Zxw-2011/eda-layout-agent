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
  var MIN_GAP = 20; // mil，默认最小间距（对应「标准」密度，档位会覆盖它）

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
      },
      {
        "id": "JLC0410H-7628",
        "group": "四层 1.0mm",
        "note": "由官方 4 层 7628 结构按芯板 0.4788mm 递推至 1.0mm 成品厚（非官方原始代号，材料厚度为官方值）",
        "copperLayers": 4,
        "nominalMm": 1,
        "finishedMm": 1,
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
            "label": "芯板 0.4788mm H/HOZ 含铜",
            "mm": 0.4788,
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
            "label": "外层铜厚 1oz",
            "mm": 0.035
          }
        ]
      },
      {
        "id": "JLC0412H-7628",
        "group": "四层 1.2mm",
        "note": "由官方 4 层 7628 结构按芯板 0.6788mm 递推至 1.2mm 成品厚（非官方原始代号，材料厚度为官方值）",
        "copperLayers": 4,
        "nominalMm": 1.2,
        "finishedMm": 1.2,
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
            "label": "芯板 0.6788mm H/HOZ 含铜",
            "mm": 0.6788,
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
            "label": "外层铜厚 1oz",
            "mm": 0.035
          }
        ]
      },
      {
        "id": "JLC0420H-7628",
        "group": "四层 2.0mm",
        "note": "由官方 4 层 7628 结构按芯板 1.4788mm 递推至 2.0mm 成品厚（非官方原始代号，材料厚度为官方值）",
        "copperLayers": 4,
        "nominalMm": 2,
        "finishedMm": 2,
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
            "label": "芯板 1.4788mm H/HOZ 含铜",
            "mm": 1.4788,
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
            "label": "外层铜厚 1oz",
            "mm": 0.035
          }
        ]
      },
      {
        "id": "JLC0612H-3313",
        "group": "六层 1.2mm",
        "note": "由官方 6 层 3313/2116 结构按芯板 0.3188mm 递推至 1.2mm 成品厚（非官方原始代号，材料厚度为官方值）",
        "copperLayers": 6,
        "nominalMm": 1.2,
        "finishedMm": 1.2,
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
            "label": "芯板 0.377mm H/HOZ 不含铜",
            "mm": 0.377,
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
            "mm": 0.1164,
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
            "label": "芯板 0.377mm H/HOZ 不含铜",
            "mm": 0.377,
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
            "label": "PP 3313 ×1",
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
        "id": "JLC0620H-3313",
        "group": "六层 2.0mm",
        "note": "由官方 6 层 3313/2116 结构按芯板 0.7188mm 递推至 2.0mm 成品厚（非官方原始代号，材料厚度为官方值）",
        "copperLayers": 6,
        "nominalMm": 2,
        "finishedMm": 2,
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
            "label": "芯板 0.777mm H/HOZ 不含铜",
            "mm": 0.777,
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
            "mm": 0.1164,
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
            "label": "芯板 0.777mm H/HOZ 不含铜",
            "mm": 0.777,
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
            "label": "PP 3313 ×1",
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
        "id": "JLC0816H-1080",
        "group": "八层 1.6mm",
        "note": "8 层对称叠层，按官方材料厚度递推至 1.6mm（非官方原始代号，材料厚度为官方值）",
        "copperLayers": 8,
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
            "name": "PP",
            "kind": "pp",
            "label": "PP 1080 ×1",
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
            "label": "芯板 0.5084mm H/HOZ 不含铜",
            "mm": 0.5084,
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
            "label": "PP 1080 ×1",
            "mm": 0.0764,
            "dk": 3.91
          },
          {
            "name": "L4",
            "kind": "copper",
            "label": "内层铜厚 0.5oz",
            "mm": 0.0152
          },
          {
            "name": "PP",
            "kind": "pp",
            "label": "PP 2116 ×1",
            "mm": 0.1164,
            "dk": 4.16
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
            "label": "PP 1080 ×1",
            "mm": 0.0764,
            "dk": 3.91
          },
          {
            "name": "L6",
            "kind": "copper",
            "label": "内层铜厚 0.5oz",
            "mm": 0.0152
          },
          {
            "name": "CORE",
            "kind": "core",
            "label": "芯板 0.5084mm H/HOZ 不含铜",
            "mm": 0.5084,
            "dk": 4.6
          },
          {
            "name": "L7",
            "kind": "copper",
            "label": "内层铜厚 0.5oz",
            "mm": 0.0152
          },
          {
            "name": "PP",
            "kind": "pp",
            "label": "PP 1080 ×1",
            "mm": 0.0764,
            "dk": 3.91
          },
          {
            "name": "L8",
            "kind": "copper",
            "label": "外层铜厚 1oz",
            "mm": 0.035
          }
        ]
      },
      {
        "id": "JLC0820H-1080",
        "group": "八层 2.0mm",
        "note": "8 层对称叠层，按官方材料厚度递推至 2.0mm（非官方原始代号，材料厚度为官方值）",
        "copperLayers": 8,
        "nominalMm": 2,
        "finishedMm": 2,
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
            "label": "芯板 0.7084mm H/HOZ 不含铜",
            "mm": 0.7084,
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
            "label": "PP 1080 ×1",
            "mm": 0.0764,
            "dk": 3.91
          },
          {
            "name": "L4",
            "kind": "copper",
            "label": "内层铜厚 0.5oz",
            "mm": 0.0152
          },
          {
            "name": "PP",
            "kind": "pp",
            "label": "PP 2116 ×1",
            "mm": 0.1164,
            "dk": 4.16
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
            "label": "PP 1080 ×1",
            "mm": 0.0764,
            "dk": 3.91
          },
          {
            "name": "L6",
            "kind": "copper",
            "label": "内层铜厚 0.5oz",
            "mm": 0.0152
          },
          {
            "name": "CORE",
            "kind": "core",
            "label": "芯板 0.7084mm H/HOZ 不含铜",
            "mm": 0.7084,
            "dk": 4.6
          },
          {
            "name": "L7",
            "kind": "copper",
            "label": "内层铜厚 0.5oz",
            "mm": 0.0152
          },
          {
            "name": "PP",
            "kind": "pp",
            "label": "PP 1080 ×1",
            "mm": 0.0764,
            "dk": 3.91
          },
          {
            "name": "L8",
            "kind": "copper",
            "label": "外层铜厚 1oz",
            "mm": 0.035
          }
        ]
      },
      {
        "id": "JLC04161H-1080B",
        "group": "四层 1.6mm · 1080 系",
        "note": "表层 1080+1080，表层介质 0.084mm",
        "copperLayers": 4,
        "nominalMm": 1.6,
        "finishedMm": 1.6542,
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
            "label": "芯板 1.1mm H/HOZ with copper",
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
        "id": "JLC04161H-2116D",
        "group": "四层 1.6mm · 2116 系",
        "note": "表层 2116+7628，表层介质 0.124mm",
        "copperLayers": 4,
        "nominalMm": 1.6,
        "finishedMm": 1.4692,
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
            "label": "PP 7628 ×1 RC67%",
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
            "label": "芯板 0.7mm H/HOZ without copper",
            "mm": 0.7,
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
            "label": "PP 7628 ×1 RC67%",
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
        "id": "JLC04161H-2116E",
        "group": "四层 1.6mm · 2116 系",
        "note": "表层 2116+2116，表层介质 0.124mm",
        "copperLayers": 4,
        "nominalMm": 1.6,
        "finishedMm": 1.4462,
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
            "label": "PP 2116 ×1",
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
            "label": "芯板 0.9mm H/HOZ with copper",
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
            "label": "PP 2116 ×1",
            "mm": 0.1164,
            "dk": 4.16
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
        "id": "JLC06161H-2116A",
        "group": "六层 1.6mm · 2116 系",
        "note": "表层 2116+2116，表层介质 0.1164mm",
        "copperLayers": 6,
        "nominalMm": 1.6,
        "finishedMm": 1.5564,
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
            "label": "芯板 0.13mm H/HOZ without copper",
            "mm": 0.13,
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
            "mm": 0.1164,
            "dk": 4.16
          },
          {
            "name": "CORE",
            "kind": "core",
            "label": "芯板 0.7 H/HOZ without copper",
            "mm": 0.7,
            "dk": 4.6
          },
          {
            "name": "PP",
            "kind": "pp",
            "label": "PP 2116 ×1",
            "mm": 0.1164,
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
            "label": "芯板 0.13mm H/HOZ without copper",
            "mm": 0.13,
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
            "label": "PP 2116 ×1",
            "mm": 0.1164,
            "dk": 4.16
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
        "id": "JLC06161H-3313C",
        "group": "六层 1.6mm · 3313 系",
        "note": "表层 3313+1080，表层介质 0.107mm",
        "copperLayers": 6,
        "nominalMm": 1.6,
        "finishedMm": 1.4524,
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
            "label": "芯板 0.4mm H/HOZ without copper",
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
            "label": "PP 1080 ×1 RC67%",
            "mm": 0.0764,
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
            "name": "L4",
            "kind": "copper",
            "label": "内层铜厚 0.5oz",
            "mm": 0.0152
          },
          {
            "name": "CORE",
            "kind": "core",
            "label": "芯板 0.4mm H/HOZ without copper",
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
            "label": "PP 1080 ×1",
            "mm": 0.0784,
            "dk": 3.91
          },
          {
            "name": "PP",
            "kind": "pp",
            "label": "PP 3313 ×1",
            "mm": 0.107,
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
        "id": "JLC06161H-1080B",
        "group": "六层 1.6mm · 1080 系",
        "note": "表层 1080+7628，表层介质 0.0764mm",
        "copperLayers": 6,
        "nominalMm": 1.6,
        "finishedMm": 1.6044,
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
            "label": "芯板 0.10mm H/HOZ without copper",
            "mm": 0.1,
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
            "label": "PP 7628 ×1 RC67%",
            "mm": 0.2104,
            "dk": 4.4
          },
          {
            "name": "CORE",
            "kind": "core",
            "label": "芯板 0.7 H/HOZ without copper",
            "mm": 0.7,
            "dk": 4.6
          },
          {
            "name": "PP",
            "kind": "pp",
            "label": "PP 7628 ×1 RC67%",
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
            "label": "芯板 0.10mm H/HOZ without copper",
            "mm": 0.1,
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
        "id": "JLC06161H-3313B",
        "group": "六层 1.6mm · 3313 系",
        "note": "表层 3313+7628，表层介质 0.0994mm",
        "copperLayers": 6,
        "nominalMm": 1.6,
        "finishedMm": 1.5504,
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
            "label": "芯板 0.4mm H/HOZ without copper",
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
            "label": "PP 7628 ×1 RC67%",
            "mm": 0.2104,
            "dk": 4.4
          },
          {
            "name": "PP",
            "kind": "pp",
            "label": "PP 7628 ×1 RC67%",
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
            "label": "芯板 0.4mm H/HOZ without copper",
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
            "label": "PP 3313 ×1",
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
        "id": "JLC06161H-3313E",
        "group": "六层 1.6mm · 3313 系",
        "note": "表层 3313+7628，表层介质 0.0994mm",
        "copperLayers": 6,
        "nominalMm": 1.6,
        "finishedMm": 1.6504,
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
            "label": "芯板 0.10mm H/HOZ without copper",
            "mm": 0.1,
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
            "label": "PP 7628 ×1 RC67%",
            "mm": 0.2104,
            "dk": 4.4
          },
          {
            "name": "CORE",
            "kind": "core",
            "label": "芯板 0.7 H/HOZ without copper",
            "mm": 0.7,
            "dk": 4.6
          },
          {
            "name": "PP",
            "kind": "pp",
            "label": "PP 7628 ×1 RC67%",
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
            "label": "芯板 0.10mm H/HOZ without copper",
            "mm": 0.1,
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
            "label": "PP 3313 ×1",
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
        "id": "JLC06161H-1080C",
        "group": "六层 1.6mm · 1080 系",
        "note": "表层 1080+7628，表层介质 0.0764mm",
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
            "label": "芯板 0.075mm H/HOZ without copper",
            "mm": 0.075,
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
            "label": "PP 7628 ×1 RC67%",
            "mm": 0.2104,
            "dk": 4.4
          },
          {
            "name": "CORE",
            "kind": "core",
            "label": "芯板 0.7 H/HOZ without copper",
            "mm": 0.7,
            "dk": 4.6
          },
          {
            "name": "PP",
            "kind": "pp",
            "label": "PP 7628 ×1 RC67%",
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
            "label": "芯板 0.075mm H/HOZ without copper",
            "mm": 0.075,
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
        "id": "JLC06161H-3313A",
        "group": "六层 1.6mm · 3313 系",
        "note": "表层 3313+2116，表层介质 0.0994mm",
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
            "label": "PP 3313 ×1",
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
            "label": "芯板 0.55mm H/Hwithout copper",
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
            "label": "PP 2116 ×1 RC67%",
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
            "label": "芯板 0.55mm H/Hwithout copper",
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
            "label": "PP 3313 ×1",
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
        "id": "JLC06161H-2116B",
        "group": "六层 1.6mm · 2116 系",
        "note": "表层 2116+1080，表层介质 0.1164mm",
        "copperLayers": 6,
        "nominalMm": 1.6,
        "finishedMm": 1.5164,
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
            "label": "芯板 0.5mm H/HOZ without copper",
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
            "label": "PP 1080 ×1 RC67%",
            "mm": 0.0764,
            "dk": 3.91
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
            "label": "芯板 0.5mm H/HOZ without copper",
            "mm": 0.5,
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
            "label": "PP 2116 ×1",
            "mm": 0.1164,
            "dk": 4.16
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
        "id": "JLC06161H-2116",
        "group": "六层 1.6mm · 2116 系",
        "note": "表层 2116+2313，表层介质 0.127mm",
        "copperLayers": 6,
        "nominalMm": 1.6,
        "finishedMm": 1.5944,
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
            "mm": 0.127,
            "dk": 4.16
          },
          {
            "name": "PP",
            "kind": "pp",
            "label": "PP 2313 ×1 RC67%",
            "mm": 0.0964,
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
            "label": "芯板 0.30mm H/HOZ without copper",
            "mm": 0.3,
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
            "label": "PP 7628 ×1 RC67%",
            "mm": 0.2084,
            "dk": 4.4
          },
          {
            "name": "PP",
            "kind": "pp",
            "label": "PP 7628 ×1 RC67%",
            "mm": 0.2084,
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
            "label": "芯板 0.30mm H/HOZ without copper",
            "mm": 0.3,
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
            "label": "PP 2313 ×1 RC67%",
            "mm": 0.0964,
            "dk": 4.1
          },
          {
            "name": "PP",
            "kind": "pp",
            "label": "PP 2116 ×1",
            "mm": 0.127,
            "dk": 4.16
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
        "id": "JLC06161H-7628B",
        "group": "六层 1.6mm · 7628 系",
        "note": "表层 7628+1080，表层介质 0.218mm",
        "copperLayers": 6,
        "nominalMm": 1.6,
        "finishedMm": 1.5724,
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
            "label": "芯板 0.35mm H/HOZ without copper",
            "mm": 0.35,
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
            "label": "PP 1080 ×1 RC67%",
            "mm": 0.0764,
            "dk": 3.91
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
            "label": "芯板 0.35mm H/HOZ without copper",
            "mm": 0.35,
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
        "id": "JLC06161H-3313D",
        "group": "六层 1.6mm · 3313 系",
        "note": "表层 3313+1080，表层介质 0.107mm",
        "copperLayers": 6,
        "nominalMm": 1.6,
        "finishedMm": 1.5424,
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
            "label": "芯板 0.25mm H/HOZ without copper",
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
            "label": "PP 7628 ×1 RC67%",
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
            "name": "PP",
            "kind": "pp",
            "label": "PP 7628 ×1 RC67%",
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
            "label": "芯板 0.25mm H/HOZ without copper",
            "mm": 0.25,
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
            "name": "PP",
            "kind": "pp",
            "label": "PP 3313 ×1",
            "mm": 0.107,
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
        "id": "JLC06161H-2116C",
        "group": "六层 1.6mm · 2116 系",
        "note": "表层 2116+2116，表层介质 0.127mm",
        "copperLayers": 6,
        "nominalMm": 1.6,
        "finishedMm": 1.5894,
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
            "mm": 0.127,
            "dk": 4.16
          },
          {
            "name": "PP",
            "kind": "pp",
            "label": "PP 2116 ×1 RC67%",
            "mm": 0.1194,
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
            "label": "芯板 0.30mm H/HOZ without copper",
            "mm": 0.3,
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
            "label": "PP 2116 ×1 RC67%",
            "mm": 0.1194,
            "dk": 4.16
          },
          {
            "name": "PP",
            "kind": "pp",
            "label": "PP 2116 ×1",
            "mm": 0.127,
            "dk": 4.16
          },
          {
            "name": "PP",
            "kind": "pp",
            "label": "PP 2116 ×1 RC67%",
            "mm": 0.1194,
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
            "label": "芯板 0.30mm H/HOZ without copper",
            "mm": 0.3,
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
            "label": "PP 2116 ×1 RC67%",
            "mm": 0.1194,
            "dk": 4.16
          },
          {
            "name": "PP",
            "kind": "pp",
            "label": "PP 2116 ×1",
            "mm": 0.127,
            "dk": 4.16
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
        "id": "JLC06161H-7628A",
        "group": "六层 1.6mm · 7628 系",
        "note": "表层 7628+7628，表层介质 0.218mm",
        "copperLayers": 6,
        "nominalMm": 1.6,
        "finishedMm": 1.5884,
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
            "label": "芯板 0.10mm H/HOZ without copper",
            "mm": 0.1,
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
            "mm": 0.1164,
            "dk": 4.16
          },
          {
            "name": "PP",
            "kind": "pp",
            "label": "PP 2116 ×1",
            "mm": 0.1164,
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
            "label": "芯板 0.10mm H/HOZ without copper",
            "mm": 0.1,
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

  // 对称带状线：内层信号，两侧参考平面（两参考面间距 h）
  function striplineZ0(er, h, w, t) {
    var eff = 0.8 * w + (t || 1.4);
    if (eff <= 0 || h <= 0) return 0;
    return (60 / Math.sqrt(er)) * Math.log((4 * h) / (0.67 * Math.PI * eff));
  }
  function widthForStripline(er, h, t, target) {
    var lo = 2, hi = 400;
    for (var i = 0; i < 80; i++) {
      var mid = (lo + hi) / 2;
      if (striplineZ0(er, h, mid, t) > target) lo = mid; else hi = mid;
    }
    return Math.round(((lo + hi) / 2) * 10) / 10;
  }
  // 第一类完全椭圆积分 K(k)，AGM 法，与 src/planner.js 一致
  function ellipticK(k) {
    if (!(k >= 0 && k < 1)) return 0;
    var a = 1, b = Math.sqrt(1 - k * k);
    for (var i = 0; i < 60 && Math.abs(a - b) > 1e-14; i++) {
      var an = (a + b) / 2;
      b = Math.sqrt(a * b);
      a = an;
    }
    return Math.PI / (2 * a);
  }
  // 带地共面波导（CPWG，Simons 准静态模型）
  function cpwgZ0(er, h, w, gapRatio, t) {
    var gr = gapRatio || 0.5;
    var a = w / 2, gap = w * gr, b = a + gap;
    if (a <= 0 || b <= a || h <= 0) return 0;
    var k0 = a / b, kp0 = Math.sqrt(1 - k0 * k0);
    var K0 = ellipticK(k0), Kp0 = ellipticK(kp0);
    if (K0 <= 0) return 0;
    var k3raw = Math.tanh(Math.PI * a / (2 * h)) / Math.tanh(Math.PI * b / (2 * h));
    var k3 = Math.min(k3raw, 1 - 1e-12), kp3 = Math.sqrt(1 - k3 * k3);
    var K3 = ellipticK(k3), Kp3 = ellipticK(kp3);
    if (Kp3 <= 0) return 0;
    var q = (K3 / Kp3) * (Kp0 / K0);
    var erEff = (1 + er * q) / (1 + q);
    return (60 * Math.PI / Math.sqrt(erEff)) / (K0 / Kp0 + K3 / Kp3);
  }
  function widthForCpwg(er, h, gapRatio, target) {
    // 端点自动判定单调方向（与 src/planner.js solveWidth 一致），避免假设错误导致二分发散
    var lo = 0.05, hi = h * 8;
    var zLo = cpwgZ0(er, h, lo, gapRatio, 1.4);
    var zHi = cpwgZ0(er, h, hi, gapRatio, 1.4);
    var decreasing = zLo > zHi;
    for (var i = 0; i < 80; i++) {
      var mid = (lo + hi) / 2;
      var z = cpwgZ0(er, h, mid, gapRatio, 1.4);
      if (decreasing) { if (z > target) lo = mid; else hi = mid; }
      else { if (z > target) hi = mid; else lo = mid; }
    }
    return Math.round(((lo + hi) / 2) * 10) / 10;
  }
  function innerDielectricMil(layers) {
    layers = layers || [];
    var innerSeen = 0, mm = 0;
    for (var i = 0; i < layers.length; i++) {
      var L = layers[i];
      if (L.kind === "copper") {
        innerSeen++;
        if (innerSeen >= 3) break;
        continue;
      }
      if (innerSeen === 2) mm += Number(L.mm) || 0;
    }
    return mm * MM2MIL;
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

  // ---------------------------------------------------------------- 载流（IPC-2221B），与面板同款
  var OZ_TO_MIL = 1.378;
  function ampK(layer) { return layer === "inner" ? 0.024 : 0.048; }
  function ampCapacity(widthMil, oz, deltaT, layer) {
    var area = widthMil * oz * OZ_TO_MIL;
    return ampK(layer) * Math.pow(deltaT, 0.44) * Math.pow(area, 0.725);
  }
  function ampMinWidth(currentA, oz, deltaT, layer) {
    if (!(currentA > 0) || !(oz > 0) || !(deltaT > 0)) return 0;
    var area = Math.pow(currentA / (ampK(layer) * Math.pow(deltaT, 0.44)), 1 / 0.725);
    return area / (oz * OZ_TO_MIL);
  }
  function parseNetCurrents(text) {
    var out = {};
    (text || "").split(/\r?\n/).forEach(function (line) {
      var m = line.match(/^\s*([^=:：]+?)\s*[=:：]\s*([0-9.]+)\s*A?\s*$/);
      if (!m) return;
      var a = Number(m[2]);
      if (isFinite(a) && a > 0) out[m[1].trim()] = a;
    });
    return out;
  }
  function ampCheckTraces(traces, netCurrents, oz, deltaT, layer) {
    var necks = [], byNet = {};
    traces.forEach(function (t) {
      if (!t || !t.net) return;
      var cur = netCurrents[t.net];
      if (!(cur > 0)) return;
      var w = t.width || 0;
      if (!(w > 0)) return;
      (byNet[t.net] || (byNet[t.net] = [])).push(w);
    });
    Object.keys(byNet).forEach(function (net) {
      var cur = netCurrents[net];
      var need = ampMinWidth(cur, oz, deltaT, layer);
      var widths = byNet[net];
      var minW = Math.min.apply(null, widths);
      if (minW + 1e-9 < need) {
        necks.push({ net: net, actual: Math.round(minW * 100) / 100, need: Math.round(need * 100) / 100,
          capacity: Math.round(ampCapacity(minW, oz, deltaT, layer) * 1000) / 1000, current: cur, count: widths.length });
      }
    });
    necks.sort(function (a, b) { return (b.need - b.actual) - (a.need - a.actual); });
    return { checked: Object.keys(byNet).length, necks: necks };
  }

  // ---------------------------------------------------------------- BOM/网表核验，与 src/netlist-verify.js 同款（Map/Set）
  function parseNetlist(text) {
    var nets = new Map(), refs = new Set();
    (text || "").split(/\r?\n/).forEach(function (raw) {
      var line = raw.replace(/#.*$/, "").trim();
      if (!line) return;
      var sep = line.indexOf(":");
      if (sep < 0) return;
      var name = line.slice(0, sep).trim();
      if (!name) return;
      if (!nets.has(name)) nets.set(name, new Set());
      line.slice(sep + 1).trim().split(/\s+/).filter(Boolean).forEach(function (m) {
        nets.get(name).add(m);
        refs.add(m.split(".")[0]);
      });
    });
    return { refs: refs, nets: nets };
  }
  function parseBom(text) {
    var lines = (text || "").split(/\r?\n/).filter(function (l) { return l.trim(); });
    if (!lines.length) return new Map();
    var dl = lines[0].indexOf("\t") >= 0 ? "\t" : ",";
    var header = lines[0].split(dl).map(function (h) { return h.trim().toLowerCase(); });
    var refIdx = header.findIndex(function (h) { return ["位号", "designator", "ref", "reference"].indexOf(h) >= 0; });
    var fpIdx = header.findIndex(function (h) { return ["封装", "footprint", "package"].indexOf(h) >= 0; });
    var map = new Map();
    if (refIdx < 0) return map;
    lines.slice(1).forEach(function (line) {
      var cols = line.split(dl);
      (cols[refIdx] || "").trim().split(/[\s,]+/).filter(Boolean).forEach(function (ref) {
        map.set(ref, { footprint: fpIdx >= 0 ? (cols[fpIdx] || "").trim() : "" });
      });
    });
    return map;
  }
  function verifyNetlistBom(bom, net) {
    var issues = [];
    var bomRefs = new Set(bom.keys()), netRefs = net.refs;
    bomRefs.forEach(function (ref) { if (!netRefs.has(ref)) issues.push({ type: "EXTRA_IN_BOM", ref: ref, detail: "BOM 有位号但网表无对应元件" }); });
    netRefs.forEach(function (ref) { if (!bomRefs.has(ref)) issues.push({ type: "MISSING_IN_BOM", ref: ref, detail: "网表有位号但 BOM 缺料" }); });
    return {
      ok: issues.length === 0, issueCount: issues.length, issues: issues,
      summary: issues.length === 0
        ? "BOM(" + bomRefs.size + ") 与网表(" + netRefs.size + " 位号/" + net.nets.size + " 网络) 一致"
        : "发现 " + issues.length + " 处不一致（" + Array.from(new Set(issues.map(function (i) { return i.type; }))).join(", ") + "）"
    };
  }

  // ---------------------------------------------------------------- 位号排布模板，与 src/designator-templates.js 同款
  var DES_TEMPLATES = {
    compact:  { label: "紧凑", clearance: 8,  padGap: 4,  edge: 10, ringStep: 14, corners: true,  hide: false },
    standard: { label: "标准", clearance: 12, padGap: 6,  edge: 15, ringStep: 20, corners: true,  hide: false },
    relaxed:  { label: "宽松", clearance: 20, padGap: 10, edge: 25, ringStep: 30, corners: false, hide: false },
    hidden:   { label: "隐藏", clearance: 0,  padGap: 0,  edge: 0,  ringStep: 0,  corners: false, hide: true }
  };
  function resolveDesTemplate(name) {
    var t = DES_TEMPLATES[String(name || "").toLowerCase()];
    if (!t) throw new Error("未知位号模板：" + name);
    return JSON.parse(JSON.stringify(t));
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
      var type = tg.type || "microstrip";
      var useH = h;
      var w, achieved;
      if (type === "stripline") {
        useH = innerDielectricMil(ctx.layers) || h;
        w = widthForStripline(er, useH, t, tg.targetZ0);
        achieved = striplineZ0(er, useH, w, t);
      } else if (type === "cpwg") {
        var gr = tg.gapRatio || 0.5;
        w = widthForCpwg(er, h, gr, tg.targetZ0);
        achieved = cpwgZ0(er, h, w, gr, t);
      } else {
        w = widthForZ0(er, h, t, tg.targetZ0);
        achieved = microstripZ0(er, h, w, t);
      }
      return {
        name: tg.name,
        type: type,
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

  // <<LOCAL_ROUTER_START>>
  /**
   * 本地网格布线器（不依赖 EDA 自动布线）。
   *
   * 关键约束（v1.4）：
   *   1. 异网导线/过孔绝不重叠：其他网络已布走线作为永久障碍，任何情况下不被本网络焊盘“清开”；
   *   2. 二层板优先顶层走线、底层作为第二选择；顶层水平代价低、底层竖直代价低；
   *   3. 可为指定网络强制布线层（rules.netLayers），未指定的网络走默认规则；
   *   4. 状态空间从 (cell × layer × 9方向) 压缩为 (cell × layer)，A* 分支从 8 降到 4，
   *      并把动态障碍改为增量写掩码，而不是每条边重扫全部旧线段。
   *
   * 纯函数，无 EDA 依赖；面板与扩展入口内联同一份实现（契约测试逐字守一致）。
   */

  /** 点到线段距离 */
  function segDist(px, py, x1, y1, x2, y2) {
    var dx = x2 - x1, dy = y2 - y1, len2 = dx * dx + dy * dy;
    var t = len2 > 0 ? ((px - x1) * dx + (py - y1) * dy) / len2 : 0;
    t = Math.max(0, Math.min(1, t));
    var qx = x1 + t * dx, qy = y1 + t * dy;
    return Math.sqrt((px - qx) * (px - qx) + (py - qy) * (py - qy));
  }

  /** 线段与矩形是否相交（Liang-Barsky 裁剪） */
  function segmentHitsRect(x1, y1, x2, y2, r) {
    var t0 = 0, t1 = 1, dx = x2 - x1, dy = y2 - y1;
    var p = [-dx, dx, -dy, dy];
    var q = [x1 - r.x0, r.x1 - x1, y1 - r.y0, r.y1 - y1];
    for (var i = 0; i < 4; i++) {
      if (p[i] === 0) { if (q[i] < 0) return false; }
      else {
        var t = q[i] / p[i];
        if (p[i] < 0) { if (t > t1) return false; if (t > t0) t0 = t; }
        else { if (t < t0) return false; if (t < t1) t1 = t; }
      }
    }
    return t0 <= t1;
  }

  /** 线段到轴对齐矩形的最短距离（0 表示相交或接触）。用于 octilinear 斜线与障碍的精确判定 */
  function segRectDist(x1, y1, x2, y2, r) {
    if (segmentHitsRect(x1, y1, x2, y2, r)) return 0;
    var d = Math.min(
      segDist(r.x0, r.y0, x1, y1, x2, y2),
      segDist(r.x1, r.y0, x1, y1, x2, y2),
      segDist(r.x0, r.y1, x1, y1, x2, y2),
      segDist(r.x1, r.y1, x1, y1, x2, y2),
      segDist(x1, y1, r.x0, r.y0, r.x1, r.y0),
      segDist(x1, y1, r.x1, r.y0, r.x1, r.y1),
      segDist(x1, y1, r.x1, r.y1, r.x0, r.y1),
      segDist(x1, y1, r.x0, r.y1, r.x0, r.y0)
    );
    return d;
  }

  /** 两线段是否真相交（端点距离法无法覆盖内部交叉） */
  function segmentsIntersect(x1, y1, x2, y2, x3, y3, x4, y4) {
    function cross(ax, ay, bx, by, cx, cy) { return (bx - ax) * (cy - ay) - (by - ay) * (cx - ax); }
    var d1 = cross(x1, y1, x2, y2, x3, y3);
    var d2 = cross(x1, y1, x2, y2, x4, y4);
    var d3 = cross(x3, y3, x4, y4, x1, y1);
    var d4 = cross(x3, y3, x4, y4, x2, y2);
    return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
  }

  function layerOf(layers, value) {
    for (var i = 0; i < layers.length; i++) if (Number(layers[i]) === Number(value)) return i;
    return -1;
  }

  function netLayerList(map, net, fallback) {
    var raw = map && map[String(net)];
    if (raw == null) return fallback.slice();
    var arr = Array.isArray(raw) ? raw : [raw];
    var ok = [];
    for (var i = 0; i < arr.length; i++) {
      var n = Number(arr[i]);
      if (n === 1 || n === 2) ok.push(n);
    }
    return ok.length ? Array.from(new Set(ok)) : fallback.slice();
  }

  /**
   * 电源/地网：EDA 的网络类规则对这些网单独配了更大的间距（本项目实测 0.59843mm，
   * 孔 0.6929mm）。信号网之间仍是常规间距。只要对象对里有一个是电源/地网，就按
   * 加严间距处理，否则普通信号间距。网名识别覆盖常见写法，另可用 rules.powerNets 显式指定。
   */
  function isPowerNetName(net) {
    var s = String(net == null ? "" : net).trim();
    if (!s) return false;
    if (/^(gnd|agnd|dgnd|pgnd|sgnd|fgnd|gnda|gndd|earth|pe|chassis|vss|vssa|vssd|vssio|地)$/i.test(s)) return true;
    if (/^(vbus|vbat|vbatt|vbat_sys|vdd|vcc|vddio|vdd33|vdd5|avdd|dvdd|\+?3v3|\+?5v|bat\+|bat-|batt\+|batt-|v\+|v-)$/i.test(s)) return true;
    return /(^|[^a-z0-9])(gnd|vss|vbus|vbat|vcc|vdd|earth|bat\+|bat-)([^a-z0-9]|$)/i.test(s);
  }

  /** 一对网络所需的间距：任一为电源/地网时用 powerClearance，否则 clearance */
  function pairClearance(rules, a, b) {
    var r = rules || {};
    var sig = Number(r.clearance) >= 0 ? Number(r.clearance) : 8;
    var pwr = Number(r.powerClearance) > 0 ? Number(r.powerClearance) : sig;
    var list = Array.isArray(r.powerNets) ? r.powerNets : null;
    function pw(n) {
      if (isPowerNetName(n)) return true;
      if (list && n != null && list.indexOf(String(n)) >= 0) return true;
      return false;
    }
    return (pw(a) || pw(b)) ? Math.max(sig, pwr) : sig;
  }

  /**
   * 网格迷宫布线。
   * opts = {
   *   bbox: {x0,y0,x1,y1,margin?},
   *   nets: [{ net, width?, points: [{x,y,layers?:[1,2]}] }],
   *   obstacles: [{ x0,y0,x1,y1, net?, layer? }],   // 焊盘/孔/禁布区；同网络不阻挡
   *   rules: { grid?, clearance?, width?, viaHole?, viaDia?, layers?:[1,2],
   *            netLayers?: {网名: 1|2|[1,2]}, layerBias?, viaCost? }
   * }
   * 返回 { routes, segments, vias, routed, total, failed, grid, cols, rows, verify }
   */
  function routeBoard(opts) {
    var o = opts || {};
    var bbox = o.bbox;
    if (!bbox || !(bbox.x1 > bbox.x0) || !(bbox.y1 > bbox.y0)) {
      return { routes: [], segments: [], vias: [], routed: 0, total: 0, failed: [], grid: 0, cols: 0, rows: 0, error: "板框无效" };
    }
    var rules = o.rules || {};
    var width = Number(rules.width) > 0 ? Number(rules.width) : 10;
    var clearance = Number(rules.clearance) >= 0 ? Number(rules.clearance) : 8;
    var holeClearance = Number(rules.holeClearance) > 0 ? Number(rules.holeClearance) : clearance;
    var viaHole = Number(rules.viaHole) > 0 ? Number(rules.viaHole) : 12;
    var viaDia = Number(rules.viaDia) > viaHole ? Number(rules.viaDia) : viaHole + 12;
    var layers = (rules.layers && rules.layers.length >= 2) ? rules.layers.slice(0, 2) : [1, 2];
    var L = layers.length;
    var viaCost = Number(rules.viaCost) > 0 ? Number(rules.viaCost) : 12;
    // 实测 EDA 孔距规则 1.1811mm≈46.5mil（Other Spacing: Hole vs Hole）。
    // 同网过孔也不能靠得比这更近，否则即使电气同网也会触发 DRC 孔距违规。
    var minViaPitch = Number(rules.minViaPitch) > 0 ? Number(rules.minViaPitch) : 46.5;
    var maxPins = Number(rules.maxPinsPerNet) > 0 ? Number(rules.maxPinsPerNet) : 48;
    var netLayerMap = rules.netLayers || {};
    var layerBias = Number(rules.layerBias) > 0 ? Number(rules.layerBias) : 2.4;

    var bw = bbox.x1 - bbox.x0, bh = bbox.y1 - bbox.y0;
    var want = Number(rules.grid) > 0 ? Number(rules.grid) : 20;
    var grid = Math.max(want, Math.ceil(Math.max(bw, bh) / 180));
    if (!isFinite(grid) || grid <= 0) grid = 20;
    var edge = (bbox.margin == null ? 15 : Number(bbox.margin) || 0) + width / 2 + clearance + 2;
    var x0 = bbox.x0 + edge, y0 = bbox.y0 + edge;
    var cols = Math.floor((bw - 2 * edge) / grid) + 1;
    var rows = Math.floor((bh - 2 * edge) / grid) + 1;
    if (cols < 3 || rows < 3) {
      return { routes: [], segments: [], vias: [], routed: 0, total: 0, failed: [], grid: grid, cols: cols, rows: rows, error: "可用板面太小" };
    }
    var N = cols * rows;

    function cellOf(x, y) {
      var ix = Math.round((Number(x) - x0) / grid);
      var iy = Math.round((Number(y) - y0) / grid);
      if (ix < 0) ix = 0; if (ix >= cols) ix = cols - 1;
      if (iy < 0) iy = 0; if (iy >= rows) iy = rows - 1;
      return iy * cols + ix;
    }
    function nodeX(ix) { return x0 + ix * grid; }
    function nodeY(iy) { return y0 + iy * grid; }
    function idxCell(c) { return c % cols; }
    function idxRow(c) { return (c / cols) | 0; }

    var obstacles = (o.obstacles || []).filter(function (r) {
      return r && isFinite(r.x0) && isFinite(r.y0) && isFinite(r.x1) && isFinite(r.y1);
    });
    var inflateT = clearance + width / 2 + 1;
    var inflateV = clearance + viaDia / 2 + 1;
    // 焊盘/插件孔本身是实体，走线只要不压上去即可；间距规则用于线-线、线-过孔。
    var inflatePad = width / 2 + 1;
    // 过孔不得落到焊盘上（含本网焊盘），与任意焊盘边缘保持 padViaKeep 安全距，
    // 换层过孔只能在焊盘外的自由格点打（dogbone 风格），避免 via-in-pad 与贴焊盘过孔。
    var padViaKeep = Number(rules.padViaKeep) > 0 ? Number(rules.padViaKeep) : Math.max(clearance, 10);
    var inflateViaPad = viaDia / 2 + padViaKeep;

    function markRect(mask, r, inf) {
      var ix0 = Math.max(0, Math.ceil((r.x0 - inf - x0) / grid));
      var ix1 = Math.min(cols - 1, Math.floor((r.x1 + inf - x0) / grid));
      var iy0 = Math.max(0, Math.ceil((r.y0 - inf - y0) / grid));
      var iy1 = Math.min(rows - 1, Math.floor((r.y1 + inf - y0) / grid));
      for (var iy = iy0; iy <= iy1; iy++) {
        for (var ix = ix0; ix <= ix1; ix++) mask[iy * cols + ix] = 1;
      }
    }
    function clearRect(mask, r, foreign) {
      var ix0 = Math.max(0, Math.floor((r.x0 - x0) / grid));
      var ix1 = Math.min(cols - 1, Math.ceil((r.x1 - x0) / grid));
      var iy0 = Math.max(0, Math.floor((r.y0 - y0) / grid));
      var iy1 = Math.min(rows - 1, Math.ceil((r.y1 - y0) / grid));
      for (var yy = iy0; yy <= iy1; yy++) {
        for (var xx = ix0; xx <= ix1; xx++) {
          var cell = yy * cols + xx;
          // 关键：不能把别的网络焊盘占的格清成可走，否则短线会压到异网焊盘
          if (foreign && foreign[cell]) continue;
          mask[cell] = 0;
        }
      }
    }
    function boardEdgeMask(m) {
      for (var ix = 0; ix < cols; ix++) { m[ix] = 1; m[(rows - 1) * cols + ix] = 1; }
      for (var iy = 0; iy < rows; iy++) { m[iy * cols] = 1; m[iy * cols + cols - 1] = 1; }
    }
    /** 按格点到线段精确距离标记占用，避免斜向短引线的包围盒把两侧整片格误封 */
    function markSegment(mask, sg, radius) {
      var rx0 = Math.min(sg.x1, sg.x2) - radius, rx1 = Math.max(sg.x1, sg.x2) + radius;
      var ry0 = Math.min(sg.y1, sg.y2) - radius, ry1 = Math.max(sg.y1, sg.y2) + radius;
      var ix0 = Math.max(0, Math.floor((rx0 - x0) / grid));
      var ix1 = Math.min(cols - 1, Math.ceil((rx1 - x0) / grid));
      var iy0 = Math.max(0, Math.floor((ry0 - y0) / grid));
      var iy1 = Math.min(rows - 1, Math.ceil((ry1 - y0) / grid));
      for (var iy = iy0; iy <= iy1; iy++) {
        for (var ix = ix0; ix <= ix1; ix++) {
          if (segDist(nodeX(ix), nodeY(iy), sg.x1, sg.y1, sg.x2, sg.y2) <= radius + 1e-6) mask[iy * cols + ix] = 1;
        }
      }
    }

    // 全板障碍（含所有网络的焊盘/孔），按层展开；再为指定网络清出自己的焊盘。
    // 焊盘只按实体膨胀放入 allMasks；异网电源/地的额外间距在每个网络构建 lm 时按
    // pairClearance 精确叠加（因为间距取决于当前网络，不能在全板掩码里统一）。
    var allMasks = [], i, li;
    for (li = 0; li < L; li++) {
      var m = new Uint8Array(N);
      for (i = 0; i < obstacles.length; i++) {
        var r = obstacles[i];
        // 元件占地只挡过孔，不挡走线（允许走线穿过元件下方）
        if (r.kind === 'comp') continue;
        if (r.layer != null && Number(r.layer) !== Number(layers[li])) continue;
        markRect(m, r, (r.kind === 'pad') ? inflatePad : inflateT);
      }
      boardEdgeMask(m);
      allMasks.push(m);
    }
    var allViaMask = new Uint8Array(N);
    for (i = 0; i < obstacles.length; i++) markRect(allViaMask, obstacles[i], (obstacles[i].kind === 'pad') ? inflateViaPad : inflateV);
    boardEdgeMask(allViaMask);

    // 焊盘对异网的额外间距：实体半宽已有 inflatePad，额外补 pairClearance 差额。
    var padClr = function (net, ob) { return pairClearance(rules, net, ob.net == null ? "" : ob.net) + width / 2 + 1; };
    var padViaClr = function (net, ob) { return Math.max(pairClearance(rules, net, ob.net == null ? "" : ob.net), holeClearance) + viaDia / 2 + 1; };

    // 已布异网走线/过孔的占用掩码（增量写入，不再每条边重扫历史线段）。
    // 走线→走线、过孔→过孔、走线→过孔、过孔→走线分别按校验口径留距，不能共用一套膨胀量。
    var usedMasks = [], usedViaMask = new Uint8Array(N);
    var usedViaTrackMask = new Uint8Array(N), usedTrackViaMask = new Uint8Array(N);
    for (li = 0; li < L; li++) usedMasks.push(new Uint8Array(N));

    function ownRects(net) {
      var out = [];
      for (var i = 0; i < obstacles.length; i++) {
        if (obstacles[i].net != null && String(obstacles[i].net) === String(net)) out.push(obstacles[i]);
      }
      return out;
    }

    function stubBlocked(pt, x, y, mask, net, layer) {
      var steps = Math.max(2, Math.ceil(Math.hypot(x - pt.x, y - pt.y) / (grid / 2)));
      for (var s = 0; s <= steps; s++) {
        var t = s / steps, px = pt.x + (x - pt.x) * t, py = pt.y + (y - pt.y) * t;
        if (mask[cellOf(px, py)]) return true;
      }
      for (var k = 0; k < obstacles.length; k++) {
        var r = obstacles[k];
        if (r.kind === 'comp') continue;
        if (r.net != null && String(r.net) === String(net)) continue;
        if (r.layer != null && Number(r.layer) !== Number(layer)) continue;
        // 异网电源/地焊盘按网络类间距加严，其他按实体宽度（短引线只要求不压上去）
        var sh = (r.kind === 'pad') ? padClr(net, r) - 1 : width / 2;
        if (segmentHitsRect(pt.x, pt.y, x, y, { x0: r.x0 - sh, x1: r.x1 + sh, y0: r.y0 - sh, y1: r.y1 + sh })) return true;
      }
      return false;
    }

    /** 焊盘接入格：就近 3×3，格点与引脚之间的短引线必须无阻 */
    function accessCells(pt, allowedLayers, masks, net, limit) {
      var base = cellOf(pt.x, pt.y), bx = idxCell(base), by = idxRow(base);
      var out = [];
      for (var radius = 0; radius <= 2 && out.length < limit; radius++) {
        for (var dy = -radius; dy <= radius; dy++) {
          for (var dx = -radius; dx <= radius; dx++) {
            if (Math.max(Math.abs(dx), Math.abs(dy)) !== radius) continue;
            var nx = bx + dx, ny = by + dy;
            if (nx <= 0 || ny <= 0 || nx >= cols - 1 || ny >= rows - 1) continue;
            var cell = ny * cols + nx, wx = nodeX(nx), wy = nodeY(ny);
            for (var a = 0; a < allowedLayers.length; a++) {
              var lok = layerOf(layers, allowedLayers[a]);
              if (lok < 0) continue;
              if (masks[lok][cell]) continue;
              if (stubBlocked(pt, wx, wy, masks[lok], net, allowedLayers[a])) continue;
              out.push({ cell: cell, li: lok, d: Math.abs(wx - pt.x) + Math.abs(wy - pt.y) });
            }
            if (out.length >= limit) break;
          }
          if (out.length >= limit) break;
        }
      }
      out.sort(function (u, v) { return u.d - v.d; });
      return out.slice(0, limit);
    }

    function layerStep(li, horizontal) {
      var layer = layers[li];
      if (layer === 1) return horizontal ? 1 : layerBias;
      if (layer === 2) return horizontal ? layerBias : 1;
      return 1;
    }

    var lastCame = null, lastMasks = null, lastVia = null, allowedIdx = null;
    // noHeuristic=true 时退化为 Dijkstra，用于「目标是已布主干任意格」的多目标 Steiner 接入，
    // 保证可采纳（不会因单一 gx/gy 高估而错失最近的主干 T 接点）。
    function runAstar(starts, goalSet, gx, gy, noHeuristic) {
      var gScore = new Float32Array(N * L);
      var cameFrom = new Int32Array(N * L);
      lastCame = cameFrom;
      lastMasks = masksLocal;
      lastVia = viaLocal;
      var closed = new Uint8Array(N * L);
      gScore.fill(Infinity); cameFrom.fill(-1);
      var heapF = [], heapS = [];
      function push(f, s) {
        heapF.push(f); heapS.push(s);
        var k = heapF.length - 1;
        while (k > 0) {
          var p = (k - 1) >> 1;
          if (heapF[p] <= f) break;
          heapF[k] = heapF[p]; heapS[k] = heapS[p]; k = p;
        }
        heapF[k] = f; heapS[k] = s;
      }
      function pop() {
        var sf = heapF[0], ss = heapS[0], lf = heapF.pop(), ls = heapS.pop();
        if (heapF.length) {
          var k = 0, n = heapF.length;
          while (true) {
            var l = k * 2 + 1, r = l + 1, m = k;
            if (l < n && heapF[l] < lf) m = l;
            if (r < n && heapF[r] < heapF[m]) m = r;
            if (m === k) break;
            heapF[k] = heapF[m]; heapS[k] = heapS[m]; k = m;
          }
          heapF[k] = lf; heapS[k] = ls;
        }
        return [sf, ss];
      }
      var oct = rules.octilinear === true;
      var DIAG = Math.SQRT2;
      function h(cell, li) {
        if (noHeuristic) return 0;
        var dx = Math.abs(idxCell(cell) - gx), dy = Math.abs(idxRow(cell) - gy);
        // octile 距离：8 邻域下的可采纳启发
        var d = dx + dy;
        return Math.max(0, d - 2);
      }
      for (var q = 0; q < starts.length; q++) {
        var st = starts[q].cell * L + starts[q].li;
        var g0 = starts[q].d * 0.5;
        var f0 = g0 + h(starts[q].cell, starts[q].li);
        if (g0 < gScore[st]) { gScore[st] = g0; cameFrom[st] = -2; push(f0, st); }
      }
      var guard = 0, maxExpand = N * L * 2;
      while (heapF.length && guard++ < maxExpand) {
        var top = pop(), s = top[1];
        if (closed[s]) continue;
        closed[s] = 1;
        if (goalSet[s]) return s;
        var li = s % L, cell = (s - li) / L, mask = masksLocal[li];
        var ix = idxCell(cell), iy = idxRow(cell), base = s;
        // 8 邻域（octilinear，借鉴 KiCadRoutingTools/FreeRouting）：H/V/45° 三向。
        // 顶层水平便宜、底层竖直便宜；对角防穿缝：两侧正交通道至少一格空闲。
        var dirs = [[1,0,0],[-1,0,0],[0,1,0],[0,-1,0]];
        for (var d = 0; d < dirs.length; d++) {
          var dx = dirs[d][0], dy = dirs[d][1], diag = dirs[d][2];
          var nx = ix + dx, ny = iy + dy;
          if (nx <= 0 || ny <= 0 || nx >= cols - 1 || ny >= rows - 1) continue;
          var nc = ny * cols + nx;
          if (mask[nc]) continue;
          if (diag) {
            // 对角不能从两个障碍格之间的缝穿过
            if (mask[iy * cols + nx] && mask[ny * cols + ix]) continue;
          }
          var ns = nc * L + li;
          // 对角方向取两正交层步均值 × √2，保持与层偏好一致
          var step = layerStep(li, d < 2);
          // 轻微转弯惩罚来自更好走直线，这里用直/斜步差自然体现
          var ng = gScore[s] + step;
          if (ng < gScore[ns]) { gScore[ns] = ng; cameFrom[ns] = base; push(ng + h(nc, li), ns); }
        }
        // 换层：过孔位必须两层都空且不被其他网络占用
        for (var lj = 0; lj < L; lj++) {
          if (lj === li || allowedIdx.indexOf(lj) < 0) continue;
          var ns2 = cell * L + lj;
          // 同网已有过孔格可直接复用换层（不新增过孔），避免同网过孔间距不足
          var reuseVia = ownViaCells && ownViaCells.has(cell);
          // 距本网已有过孔 < minViaPitch 的格禁止新打孔（否则 Hole vs Hole 违规），
          // 只能复用已有过孔格换层；ownViaPitch 在每打一个新孔后按孔距半径扩张。
          if (!reuseVia && (viaLocal[cell] || (ownViaPitch && ownViaPitch[cell]) || masksLocal[lj][cell])) continue;
          var ng2 = gScore[s] + (reuseVia ? 0.5 : viaCost);
          if (ng2 < gScore[ns2]) { gScore[ns2] = ng2; cameFrom[ns2] = base; push(ng2 + h(cell, lj), ns2); }
        }
      }
      return -1;
    }

    var masksLocal = null, viaLocal = null, ownViaCells = null, ownViaPitch = null;

    var routes = [], allSegs = [], allVias = [];
    var nets = (o.nets || []).filter(function (n) { return n && n.net != null && (n.points || []).length >= 2; });
    nets = nets.slice(0, Number(rules.maxNets) > 0 ? Number(rules.maxNets) : 128);
    var orderMode = String(rules.order || "short");
    function spanSort(x) {
      var p = x.points || [], mnx = Infinity, mxx = -Infinity, mny = Infinity, mxy = -Infinity;
      for (var si = 0; si < p.length; si++) {
        if (p[si].x < mnx) mnx = p[si].x; if (p[si].x > mxx) mxx = p[si].x;
        if (p[si].y < mny) mny = p[si].y; if (p[si].y > mxy) mxy = p[si].y;
      }
      return (mxx - mnx) + (mxy - mny);
    }
    // orderMode === "input" 时保留调用方传入顺序（拆线重布外层据此控制优先级，
    // 借鉴 KiCadRoutingTools 的 original ordering 与 FreeRouting 的 rip-up pass）。
    if (orderMode !== "input") nets.sort(function (a, b) {
      var pa = (a.points || []).length, pb = (b.points || []).length;
      var d, c;
      if (orderMode === "long") { d = spanSort(b) - spanSort(a); if (Math.abs(d) > 1e-9) return d; }
      else if (orderMode === "pins") { if (pa !== pb) return pb - pa; d = spanSort(a) - spanSort(b); if (Math.abs(d) > 1e-9) return d; }
      else if (orderMode === "name") { c = String(a.net).localeCompare(String(b.net)); if (c) return c; }
      else {
        d = spanSort(a) - spanSort(b); if (Math.abs(d) > 1e-9) return d;
        if (pa !== pb) return pb - pa;
      }
      return String(a.net).localeCompare(String(b.net));
    });

    for (var ni = 0; ni < nets.length; ni++) {
      var netObj = nets[ni];
      var net = String(netObj.net);
      var allowed = netLayerList(netLayerMap, netObj.net, layers);
      allowedIdx = [];
      for (var ai = 0; ai < allowed.length; ai++) { var ax = layerOf(layers, allowed[ai]); if (ax >= 0) allowedIdx.push(ax); }
      var pts = [];
      for (i = 0; i < netObj.points.length && pts.length < maxPins; i++) {
        var p = netObj.points[i];
        if (!p || !isFinite(p.x) || !isFinite(p.y)) continue;
        var dup = false;
        for (var j = 0; j < pts.length; j++) if (Math.abs(pts[j].x - p.x) < grid * 0.4 && Math.abs(pts[j].y - p.y) < grid * 0.4) { dup = true; break; }
        if (dup) continue;
        var pl = [];
        for (var a = 0; a < allowed.length; a++) {
          if (!p.layers || !p.layers.length || p.layers.indexOf(allowed[a]) >= 0) pl.push(allowed[a]);
        }
        if (!pl.length) pl = allowed.slice();
        pts.push({ x: Number(p.x), y: Number(p.y), layers: pl });
      }
      var route = { net: netObj.net, width: width, segments: [], vias: [], ok: pts.length >= 2, error: pts.length < 2 ? "焊盘点不足" : null };
      if (pts.length < 2) { routes.push(route); continue; }

      // 本网络副本：只清自己的焊盘；异网已布走线/过孔永久保留为障碍。
      var own = ownRects(netObj.net);
      masksLocal = [];
      for (li = 0; li < L; li++) {
        var lm = new Uint8Array(N);
        lm.set(allMasks[li]);
        for (var mk = 0; mk < N; mk++) if (usedMasks[li][mk] || usedViaTrackMask[mk]) lm[mk] = 1;
        // 异网焊盘永久占用：本网络清自己焊盘时也不能覆盖它们。
        // 异网电源/地焊盘按其网络类间距额外加严（实测 0.598mm），信号焊盘维持实体膨胀。
        var foreign = new Uint8Array(N);
        for (i = 0; i < obstacles.length; i++) {
          var ob = obstacles[i];
          if (ob.kind === 'comp') continue;
          if (ob.net != null && String(ob.net) === String(netObj.net)) continue;
          if (ob.layer != null && Number(ob.layer) !== Number(layers[li])) continue;
          var finf = (ob.kind === 'pad') ? padClr(netObj.net, ob) : inflateT;
          markRect(foreign, ob, finf);
          markRect(lm, ob, finf);
        }
        // 清自己焊盘/接入格时，绝不能把已布的异网走线/过孔覆盖清掉
        var protect = new Uint8Array(N);
        for (mk = 0; mk < N; mk++) if (foreign[mk] || usedMasks[li][mk] || usedViaTrackMask[mk]) protect[mk] = 1;
        for (i = 0; i < own.length; i++) {
          if (own[i].layer == null || Number(own[i].layer) === Number(layers[li])) clearRect(lm, own[i], protect);
        }
        for (i = 0; i < pts.length; i++) clearRect(lm, { x0: pts[i].x - grid * 0.5, x1: pts[i].x + grid * 0.5, y0: pts[i].y - grid * 0.5, y1: pts[i].y + grid * 0.5 }, protect);
        masksLocal.push(lm);
      }
      ownViaCells = new Set();
      ownViaPitch = new Uint8Array(N);
      // 承接上游已布过孔（如分档救援时主布阶段的孔）：同网孔可复用换层，
      // 且周边 minViaPitch 内禁止再打孔，消除跨阶段同网过孔重叠（Hole vs Hole）。
      var preVias = o.existingVias || [];
      for (var pv = 0; pv < preVias.length; pv++) {
        var ev = preVias[pv];
        if (!ev || ev.net == null || String(ev.net) !== String(netObj.net)) continue;
        if (!isFinite(ev.x) || !isFinite(ev.y)) continue;
        ownViaCells.add(cellOf(ev.x, ev.y));
        markRect(ownViaPitch, { x0: ev.x, x1: ev.x, y0: ev.y, y1: ev.y }, minViaPitch);
      }
      viaLocal = new Uint8Array(N);
      viaLocal.set(allViaMask);
      for (mk = 0; mk < N; mk++) if (usedViaMask[mk] || usedTrackViaMask[mk]) viaLocal[mk] = 1;
      var foreignVia = new Uint8Array(N);
      for (i = 0; i < obstacles.length; i++) {
        var ov = obstacles[i];
        if (ov.kind === 'comp') continue;
        if (ov.net != null && String(ov.net) === String(netObj.net)) continue;
        var vinf = (ov.kind === 'pad') ? padViaClr(netObj.net, ov) : inflateV;
        markRect(foreignVia, ov, vinf);
        markRect(viaLocal, ov, vinf);
      }
      // 关键：本网焊盘也不能打过孔（via-in-pad / 贴焊盘过孔会造成焊接与装配问题）。
      // allViaMask 已按 inflateViaPad 把所有焊盘（含本网）标为过孔禁区；此处不再 clearRect 放行，
      // 换层过孔只能在焊盘外自由格点打（dogbone），已有合法过孔格仍由 ownViaCells 复用。

      // 引脚逃线（escape / fanout，借鉴 FreeRouting fanout pass 与 KiCadRoutingTools fanout）：
      // 密集封装（如 USB-C 0.5mm 引脚）相邻异网焊盘在一侧按网络类加严后，焊盘近邻接入格会被
      // 完全封死，导致“焊盘无法接入网格”。这里对这类焊盘，沿“仅避让异网实体”的宽松通道做
      // BFS，找到一个能进入主网格自由空间的逃逸锚点，把引脚先引出再交给 A* 主路径。
      // escape 引线只保证不压异网实体铜与已布走线，不承诺满足加严间距（封装内_pin 出线受物理间距限制）。
      var escapeOn = rules.escape !== false;
      var escapes = []; // 与 pts 一一对应：null 或 { path:[{x,y,layer}], anchors:[{cell,li,d}] }
      function escapeFor(pt, idx) {
        // 先看近邻是否已能接入主网格；能则无需逃线
        if (accessCells(pt, pt.layers, masksLocal, netObj.net, 1).length) return null;
        // 宽松掩码：异网焊盘只按实体膨胀，不加严；保留已布异网走线为硬障碍
        var em = [];
        for (var el = 0; el < L; el++) {
          var eMask = new Uint8Array(N);
          eMask.set(allMasks[el]);
          for (var emk = 0; emk < N; emk++) if (usedMasks[el][emk] || usedViaTrackMask[emk]) eMask[emk] = 1;
          for (var eo = 0; eo < obstacles.length; eo++) {
            var er = obstacles[eo];
            if (er.kind === 'comp') continue;
            if (er.net != null && String(er.net) === String(netObj.net)) continue;
            if (er.layer != null && Number(er.layer) !== Number(layers[el])) continue;
            // 密集封装的小信号脚按实体放宽以保逃线；但大安装孔/插件固定脚（长边 > 52mil）
            // 必须按网络类留距，否则逃线会贴着 GND 大固定脚走，触发 Safe Spacing 违规。
            var bigSpan = Math.max(er.x1 - er.x0, er.y1 - er.y0) > 52;
            markRect(eMask, er, bigSpan ? padClr(netObj.net, er) : inflatePad);
          }
          for (var eown = 0; eown < own.length; eown++) {
            if (own[eown].layer == null || Number(own[eown].layer) === Number(layers[el])) clearRect(eMask, own[eown], null);
          }
          em.push(eMask);
        }
        var startCell = cellOf(pt.x, pt.y);
        var best = null, bestDist = Infinity;
        var maxSteps = Math.max(12, Math.round(Number(rules.escapeMax) > 0 ? Number(rules.escapeMax) : 160) / grid);
        for (var ea = 0; ea < pt.layers.length; ea++) {
          var eli = layerOf(layers, pt.layers[ea]);
          if (eli < 0) continue;
          var eMaskL = em[eli], mainL = masksLocal[eli];
          var seen = new Uint8Array(N), prev = new Int32Array(N);
          prev.fill(-1);
          var queue = [startCell], head = 0;
          seen[startCell] = 1;
          while (head < queue.length && head < N) {
            var cur = queue[head++];
            var cix = idxCell(cur), ciy = idxRow(cur);
            var dist = Math.abs(cix - idxCell(startCell)) + Math.abs(ciy - idxRow(startCell));
            // 逃逸成功条件：该格在主网格里可通行（masksLocal 为 0），且已在焊盘实体之外
            if (dist >= 1 && !mainL[cur] && dist < bestDist) {
              best = { cell: cur, li: eli, prev: prev, dist: dist };
              bestDist = dist;
              break;
            }
            if (dist >= maxSteps) continue;
            var dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
            for (var ed = 0; ed < 4; ed++) {
              var nx = cix + dirs[ed][0], ny = ciy + dirs[ed][1];
              if (nx <= 0 || ny <= 0 || nx >= cols - 1 || ny >= rows - 1) continue;
              var nc = ny * cols + nx;
              if (seen[nc] || eMaskL[nc]) continue;
              seen[nc] = 1; prev[nc] = cur; queue.push(nc);
            }
          }
          if (best) break;
        }
        if (!best) return null;
        // 回溯 escape 路径（格点序列）
        var chain = [], bcur = best.cell, guard = 0;
        while (bcur >= 0 && guard++ < N) { chain.push(bcur); bcur = best.prev[bcur]; }
        chain.reverse();
        var eps = [];
        for (var ci = 1; ci < chain.length; ci++) {
          eps.push({ x: nodeX(idxCell(chain[ci])), y: nodeY(idxRow(chain[ci])), layer: layers[best.li] });
        }
        var anchorCell = best.cell;
        return {
          path: eps,
          anchors: [{ cell: anchorCell, li: best.li, d: best.dist }],
          layer: layers[best.li]
        };
      }
      if (escapeOn) {
        for (var pidx = 0; pidx < pts.length; pidx++) escapes.push(escapeFor(pts[pidx], pidx));
      }

      // 主干生长顺序（Prim 式，借鉴 Steiner 树近似）：
      // 从基准焊盘出发，每次挑“离已布主干最近”的未接入焊盘，把它就近 T 接到主干任意格点。
      // 相比 MST 两两直连（多条并行线各自怼到同一焊盘），同一网络呈现「主干 + 分支」，
      // 后续分支直接并入已有走线，显著省铜与空间。
      var connectOrder = [];
      var connected = new Uint8Array(pts.length);
      var curAnchor = 0;
      for (var co = 0; co < pts.length; co++) {
        var bestIdx = -1, bestD = Infinity;
        for (var cj = 0; cj < pts.length; cj++) {
          if (connected[cj]) continue;
          // 首轮选最靠近板心的焊盘作主干种子，之后按到上一个接入点的邻近度延伸
          var d = co === 0
            ? Math.abs(pts[cj].x - (bbox.x0 + bbox.x1) / 2) + Math.abs(pts[cj].y - (bbox.y0 + bbox.y1) / 2)
            : Math.abs(pts[cj].x - pts[curAnchor].x) + Math.abs(pts[cj].y - pts[curAnchor].y);
          if (d < bestD) { bestD = d; bestIdx = cj; }
        }
        if (bestIdx < 0) break;
        connected[bestIdx] = 1;
        curAnchor = bestIdx;
        connectOrder.push(bestIdx);
      }

      function isPadPoint(x, y) {
        for (var pi = 0; pi < pts.length; pi++) if (Math.abs(pts[pi].x - x) < 1e-6 && Math.abs(pts[pi].y - y) < 1e-6) return true;
        return false;
      }
      function addSegment(segs, layer, x1, y1, x2, y2, isEscape) {
        // 亚 mil 毛刺段（焊盘中心与接入格的微小偏差）不落盘，肉眼不可见且不影响连通
        if (Math.hypot(x2 - x1, y2 - y1) < 1) return;
        var last = segs[segs.length - 1];
        // 焊盘点必须保留为线段端点，不能把两段边界合并成穿过焊盘的长线
        if (last && last.layer === layer && !isPadPoint(last.x2, last.y2)) {
          var d1x = last.x2 - last.x1, d1y = last.y2 - last.y1, d2x = x2 - x1, d2y = y2 - y1;
          // 只合并同向共线；反向折返（同网络两段共用接入格）不能合并，否则会抹掉焊盘连接
          if (Math.abs(d1x * d2y - d1y * d2x) < 1e-6 &&
            (d1x * d2x + d1y * d2y) > 0 &&
            Math.abs(last.x2 - x1) < 1e-6 && Math.abs(last.y2 - y1) < 1e-6) {
            last.x2 = x2; last.y2 = y2; return;
          }
        }
        segs.push({ layer: layer, x1: x1, y1: y1, x2: x2, y2: y2, net: netObj.net, escape: !!isEscape });
      }

      /**
       * 视线拉直（line-of-sight simplification / string pulling）：
       * 网格 A* 输出的是逐格阶梯折线，直接落盘会产生大量碎短段（如 THRES 那种十几段短线）。
       * 这里在同一铜层内，从当前点向后找最远的、方向为 0/45/90° 且沿途不越障碍的格点直连，
       * 把锯齿阶梯压缩成少数几条长直线；换层点（同坐标不同层）原样保留。
       */
      function lineClear(a, b, layer) {
        var dx = b.x - a.x, dy = b.y - a.y, adx = Math.abs(dx), ady = Math.abs(dy);
        if (!(adx < 1e-6 || ady < 1e-6 || Math.abs(adx - ady) < 1e-6)) return false;
        var li = layerOf(layers, layer);
        if (li < 0 || !masksLocal[li]) return false;
        var mask = masksLocal[li], d = Math.hypot(dx, dy);
        var steps = Math.max(2, Math.ceil(d / (grid / 3)));
        var nx = -dy, ny = dx, nl = Math.hypot(nx, ny) || 1;
        var ox = (nx / nl) * (width / 2), oy = (ny / nl) * (width / 2);
        for (var s = 0; s <= steps; s++) {
          var f = s / steps, px = a.x + dx * f, py = a.y + dy * f;
          if (mask[cellOf(px, py)] || mask[cellOf(px + ox, py + oy)] || mask[cellOf(px - ox, py - oy)]) return false;
        }
        return true;
      }
      function simplifyPath(full) {
        if (full.length < 3) return full;
        var out = [full[0]], i = 0;
        while (i < full.length - 1) {
          // 换层点（同坐标不同层）原样保留，不参与同层拉直
          if (Math.hypot(full[i + 1].x - full[i].x, full[i + 1].y - full[i].y) < 1e-6 &&
              full[i + 1].layer !== full[i].layer) {
            out.push(full[i + 1]); i++; continue;
          }
          var best = i + 1;
          for (var j = full.length - 1; j > i + 1; j--) {
            if (full[j].layer !== full[i].layer) continue;
            // j 之前不能跨越换层点（否则会把换层段抹掉）
            var crossLayer = false;
            for (var k = i + 1; k < j; k++) if (full[k].layer !== full[i].layer) { crossLayer = true; break; }
            if (crossLayer) continue;
            if (lineClear(full[i], full[j], full[i].layer)) { best = j; break; }
          }
          out.push(full[best]);
          i = best;
        }
        return out;
      }

      /**
       * 45° 倒角（chamfer / mitering，借鉴 KiCadRoutingTools / FreeRouting 的 45° 走线整理）：
       * 网格 A* 的 90° 直角拐角对高速信号不利（阻抗突变、反射、EMI）。把每个同层直角拐角
       * 削成一段 45° 斜线，沿斜线密集采样确认不越出异网障碍/已布走线的膨胀掩码后才采用；
       * 不安全则保留原直角，绝不牺牲布通率或引入 DRC 违规。
       */
      function chamferPath(full) {
        if (rules.chamfer45 === false || full.length < 3) return full;
        var out = [full[0]];
        for (var ci = 1; ci < full.length - 1; ci++) {
          var p0 = out[out.length - 1], p1 = full[ci], p2 = full[ci + 1];
          if (p0.layer !== p1.layer || p1.layer !== p2.layer) { out.push(p1); continue; }
          var d1x = p1.x - p0.x, d1y = p1.y - p0.y, L1 = Math.hypot(d1x, d1y);
          var d2x = p2.x - p1.x, d2y = p2.y - p1.y, L2 = Math.hypot(d2x, d2y);
          // 仅直角拐角（点积≈0）且两条邻边都足够长才倒角；
          // 短边/首尾引线参与倒角会产生尖角与亚 mil 毛刺段（如焊盘中心的极短斜引线）。
          var minLeg = Math.max(8, grid * 0.5);
          if (L1 < minLeg || L2 < minLeg || Math.abs(d1x * d2x + d1y * d2y) > 1e-6) { out.push(p1); continue; }
          var cli = layerOf(layers, p1.layer);
          if (cli < 0 || !masksLocal[cli]) { out.push(p1); continue; }
          var maxChamfer = Number(rules.chamferLen) > 0 ? Number(rules.chamferLen) : grid * 3;
          // 切距不超过邻边一半，保证 ax/bx 不越过相邻拐角，杜绝自交、反向与尖角。
          var t = Math.min(L1, L2, maxChamfer) / 2;
          var ax = p1.x - (d1x / L1) * t, ay = p1.y - (d1y / L1) * t;
          var bx = p1.x + (d2x / L2) * t, by = p1.y + (d2y / L2) * t;
          var mask = masksLocal[cli];
          var steps = Math.max(4, Math.ceil(Math.hypot(bx - ax, by - ay) / (grid / 3)));
          var safe = true;
          for (var s = 0; s <= steps; s++) {
            var f = s / steps, px = ax + (bx - ax) * f, py = ay + (by - ay) * f;
            if (mask[cellOf(px, py)]) { safe = false; break; }
            // 斜线两侧各留半线宽，避免擦过障碍角
            var nx = -(by - ay), ny = (bx - ax), nlen = Math.hypot(nx, ny) || 1;
            var ox = (nx / nlen) * (width / 2), oy = (ny / nlen) * (width / 2);
            if (mask[cellOf(px + ox, py + oy)] || mask[cellOf(px - ox, py - oy)]) { safe = false; break; }
          }
          if (!safe) { out.push(p1); continue; }
          out.push({ x: ax, y: ay, layer: p1.layer });
          out.push({ x: bx, y: by, layer: p1.layer });
        }
        out.push(full[full.length - 1]);
        return out;
      }

      /** 把任意角度的首尾短引线规范成 0/45/90° 折线（最多两段），杜绝锐角尖刺 */
      function stubPoints(a, b) {
        var dx = b.x - a.x, dy = b.y - a.y;
        var adx = Math.abs(dx), ady = Math.abs(dy);
        if (adx < 1e-6 && ady < 1e-6) return [];
        // 焊盘中心与接入格几乎重合（<6mil）：接入格已在焊盘内，省略引线，避免 1~4mil 碎刺段
        if (Math.max(adx, ady) < 6) return [];
        if (adx < 1e-6 || ady < 1e-6 || Math.abs(adx - ady) < 1e-6) return [b];
        var d = Math.min(adx, ady);
        var mx = a.x + (dx > 0 ? d : -d), my = a.y + (dy > 0 ? d : -d);
        return [{ x: mx, y: my, layer: b.layer }, b];
      }
      /** 把一段可能含任意角度短引线的路径展开为 0/45/90° 点列（保留换层点） */
      function normalizeStubPath(ptsList) {
        if (ptsList.length < 2) return ptsList;
        var res = [ptsList[0]];
        for (var ni = 1; ni < ptsList.length; ni++) {
          var prevPt = res[res.length - 1], b = ptsList[ni];
          if (Math.abs(prevPt.x - b.x) < 1e-6 && Math.abs(prevPt.y - b.y) < 1e-6) {
            if (prevPt.layer !== b.layer) res.push(b); // 换层点原样保留
            continue;
          }
          // 首/尾焊盘中心与接入格几乎重合（<4mil）：直接把起点吸附到接入格，
          // 否则焊盘中心会被连到下一个格点，产生亚 mil 噪点段。
          if (res.length === 1 && Math.hypot(b.x - prevPt.x, b.y - prevPt.y) < 6) {
            res[0] = b;
            continue;
          }
          var mid = stubPoints(prevPt, b);
          for (var mj = 0; mj < mid.length; mj++) res.push(mid[mj]);
        }
        // 尾端焊盘中心与接入格几乎重合（<4mil）：去掉尾点，避免亚 mil 噪点段
        if (res.length >= 2 && res[res.length - 1].layer === res[res.length - 2].layer &&
            Math.hypot(res[res.length - 1].x - res[res.length - 2].x, res[res.length - 1].y - res[res.length - 2].y) < 6) {
          res.pop();
        }
        return res;
      }

      // 先把所有 escape 引线写入 route.segments（从焊盘中心到逃逸锚点）
      for (var esi = 0; esi < escapes.length; esi++) {
        var esc = escapes[esi];
        if (!esc || !esc.path.length) continue;
        var ep = normalizeStubPath([{ x: pts[esi].x, y: pts[esi].y, layer: esc.layer }].concat(esc.path));
        for (var epk = 1; epk < ep.length; epk++) {
          addSegment(route.segments, ep[epk].layer, ep[epk - 1].x, ep[epk - 1].y, ep[epk].x, ep[epk].y, true);
        }
      }
      function anchorCells(pt, idx, isGoal) {
        var esc = escapes[idx];
        if (esc && esc.anchors.length) {
          var out = esc.anchors.slice();
          var near = accessCells(pt, pt.layers, masksLocal, netObj.net, 3);
          return out.concat(near);
        }
        return accessCells(pt, pt.layers, masksLocal, netObj.net, 6);
      }

      // treeGoal：已布主干上所有可 T 接的格点状态（cell*L+li）。
      // 每个新焊盘只从自身接入格出发，就近接入主干任意格，而非 MST 两两直连怼同一焊盘。
      var treeGoal = new Uint8Array(N * L);
      function addTreeGoal(cell, li) { treeGoal[cell * L + li] = 1; }
      function emitPath(full) {
        // 先视线拉直把阶梯压成长直线，再对必要直角做 45° 倒角
        full = chamferPath(simplifyPath(normalizeStubPath(full)));
        for (var fi = 1; fi < full.length; fi++) {
          if (full[fi].layer !== full[fi - 1].layer) continue;
          addSegment(route.segments, full[fi].layer, full[fi - 1].x, full[fi - 1].y, full[fi].x, full[fi].y);
        }
      }
      // 把本段新打的过孔写入 DRC 孔距禁区，避免后续分支在近处重复打孔；
      // 已有过孔自身格由 ownViaCells 放行，可直接复用换层（same-net via reuse）。
      function refreshViaBlocks() {
        for (var vi0 = 0; vi0 < route.vias.length; vi0++) {
          var vv0 = route.vias[vi0];
          var viaKeep = Math.max(clearance, holeClearance);
          var vr0 = { x0: vv0.x - viaDia / 2, x1: vv0.x + viaDia / 2, y0: vv0.y - viaDia / 2, y1: vv0.y + viaDia / 2 };
          markRect(viaLocal, vr0, viaKeep);
          markRect(ownViaPitch, { x0: vv0.x, x1: vv0.x, y0: vv0.y, y1: vv0.y }, minViaPitch);
        }
      }

      for (var e = 0; e < connectOrder.length; e++) {
        var idxNow = connectOrder[e];
        var P = pts[idxNow], escP = escapes[idxNow];
        var starts = anchorCells(P, idxNow, false);
        if (!starts.length) { route.ok = false; route.error = "焊盘无法接入网格"; continue; }

        var goalState;
        if (e === 0) {
          // 主干种子焊盘：只把焊盘中心引出到接入格（escape 已写入则用 escape 锚点）
          if (!(escP && escP.path.length)) {
            emitPath([{ x: P.x, y: P.y, layer: starts[0].layer === 0 ? layers[0] : layers[starts[0].li] },
                      { x: nodeX(idxCell(starts[0].cell)), y: nodeY(idxRow(starts[0].cell)), layer: layers[starts[0].li] }]);
          }
          for (i = 0; i < starts.length; i++) addTreeGoal(starts[i].cell, starts[i].li);
          if (escP && escP.anchors.length) {
            for (i = 0; i < escP.anchors.length; i++) addTreeGoal(escP.anchors[i].cell, escP.anchors[i].li);
          }
          continue;
        }

        // 目标 = 已布主干任意格（Dijkstra 多目标，保证就近 T 接）
        goalState = runAstar(starts, treeGoal, 0, 0, true);
        if (goalState < 0) {
          route.ok = false; route.error = "有 " + (connectOrder.length - e) + " 段未布通";
          continue;
        }

        var chain = [], cur = goalState, guard = 0;
        while (cur >= 0 && guard++ < N * L + 10) {
          var cli = cur % L, ccell = (cur - cli) / L;
          chain.push({ cell: ccell, li: cli });
          cur = lastCame[cur];
        }
        chain.reverse();
        var path = [];
        for (i = 0; i < chain.length; i++) {
          var cc = chain[i].cell, cl = layers[chain[i].li];
          var cx = nodeX(idxCell(cc)), cy = nodeY(idxRow(cc));
          if (path.length && path[path.length - 1].layer !== cl) {
            var prev = path[path.length - 1];
            var vcell = cellOf(prev.x, prev.y);
            if (!ownViaCells.has(vcell)) {
              route.vias.push({ net: netObj.net, x: prev.x, y: prev.y, hole: viaHole, diameter: viaDia, layers: [prev.layer, cl] });
              ownViaCells.add(vcell);
            }
          }
          path.push({ x: cx, y: cy, layer: cl });
        }
        // 仅起点（当前焊盘）补“焊盘中心→接入格”短引线；终点是主干格点，不补焊盘引线。
        if (path.length) {
          var full = path.slice();
          if (!(escP && escP.path.length)) full.unshift({ x: P.x, y: P.y, layer: path[0].layer });
          emitPath(full);
        }
        // 把这段路径与起点接入格纳入主干，供后续焊盘就近分支接入
        for (i = 0; i < starts.length; i++) addTreeGoal(starts[i].cell, starts[i].li);
        for (i = 0; i < chain.length; i++) addTreeGoal(chain[i].cell, chain[i].li);
        if (escP && escP.anchors.length) {
          for (i = 0; i < escP.anchors.length; i++) addTreeGoal(escP.anchors[i].cell, escP.anchors[i].li);
        }
        refreshViaBlocks();
      }

      // 合并到全局占用：异网后续网络必须绕开
      for (i = 0; i < route.segments.length; i++) {
        var sg = route.segments[i], lk = layerOf(layers, sg.layer);
        if (lk < 0) continue;
        var sgRect = { x0: Math.min(sg.x1, sg.x2) - width / 2, x1: Math.max(sg.x1, sg.x2) + width / 2, y0: Math.min(sg.y1, sg.y2) - width / 2, y1: Math.max(sg.y1, sg.y2) + width / 2 };
        // 走线挡走线：半宽 + 半宽 + 间距；走线挡过孔：再让过孔半宽
        markSegment(usedMasks[lk], sg, clearance + width);
        markSegment(usedTrackViaMask, sg, clearance + width / 2 + viaDia / 2);
      }
      for (i = 0; i < route.vias.length; i++) {
        var vv = route.vias[i];
        var vRect = { x0: vv.x - viaDia / 2, x1: vv.x + viaDia / 2, y0: vv.y - viaDia / 2, y1: vv.y + viaDia / 2 };
        markRect(usedViaMask, vRect, viaDia / 2 + clearance);
        markRect(usedViaTrackMask, vRect, width / 2 + clearance);
      }
      routes.push(route);
      for (i = 0; i < route.segments.length; i++) allSegs.push(route.segments[i]);
      for (i = 0; i < route.vias.length; i++) allVias.push(route.vias[i]);
    }

    var plan = { segments: allSegs, vias: allVias };
    var verify = verifyRoutePlan(plan, { bbox: bbox, obstacles: obstacles, rules: rules });
    return {
      routes: routes,
      segments: allSegs,
      vias: allVias,
      routed: routes.filter(function (r) { return r.ok && r.segments.length > 0; }).length,
      total: nets.length,
      failed: routes.filter(function (r) { return !r.ok; }).map(function (r) { return r.net; }),
      grid: grid, cols: cols, rows: rows,
      verify: verify,
      bbox: bbox
    };
  }

  /**
   * 校验一组外部给定的走线（例如 AI 求解结果）是否越界/压到其他网络障碍。
   * plan = { segments:[{net,layer,x1,y1,x2,y2,width?}], vias:[{net,x,y,hole,diameter}] }
   */
  function verifyRoutePlan(plan, opts) {
    var o = opts || {}, rules = o.rules || {};
    var bbox = o.bbox, clearance = Number(rules.clearance) >= 0 ? Number(rules.clearance) : 8;
    var padViaKeepVer = Number(rules.padViaKeep) > 0 ? Number(rules.padViaKeep) : Math.max(clearance, 10);
    var widthDefault = Number(rules.width) > 0 ? Number(rules.width) : 10;
    var edge = bbox ? (bbox.margin == null ? 15 : Number(bbox.margin) || 0) : 0;
    var errors = [];
    if (!plan) return { ok: false, errors: ["空方案"] };
    var segments = plan.segments || [], vias = plan.vias || [];
    var obstacles = o.obstacles || [];
    function inBoard(x, y) {
      if (!bbox) return true;
      return x >= bbox.x0 + edge && x <= bbox.x1 - edge && y >= bbox.y0 + edge && y <= bbox.y1 - edge;
    }
    var i, j;
    for (i = 0; i < segments.length; i++) {
      var s = segments[i];
      if (!s || !isFinite(s.x1) || !isFinite(s.y1) || !isFinite(s.x2) || !isFinite(s.y2)) { errors.push("线段坐标非法"); continue; }
      if (!inBoard(s.x1, s.y1) || !inBoard(s.x2, s.y2)) { errors.push("线段出板框：" + (s.net || "")); continue; }
      var halfFull = ((Number(s.width) > 0 ? Number(s.width) : widthDefault) / 2) + clearance;
      for (j = 0; j < obstacles.length; j++) {
        var r = obstacles[j];
        if (r.kind === 'comp') continue;
        // escape 引线是密集封装引脚的短出线：只保证不压异网实体铜，
        // 网络类加严间距由 EDA 规则另行约束，内部校验按实体口径放行，避免误判为重叠。
        var half = (r.kind === 'pad')
          ? (s.escape ? (((Number(s.width) > 0 ? Number(s.width) : widthDefault) / 2) + 1) : pairClearance(rules, s.net, r.net) + ((Number(s.width) > 0 ? Number(s.width) : widthDefault) / 2))
          : halfFull;
        if (r.net != null && s.net != null && String(r.net) === String(s.net)) continue;
        if (r.layer != null && s.layer != null && Number(r.layer) !== Number(s.layer)) continue;
        if (segmentHitsRect(s.x1, s.y1, s.x2, s.y2, { x0: r.x0 - half, x1: r.x1 + half, y0: r.y0 - half, y1: r.y1 + half })) {
          errors.push("走线压到其他网络/障碍：" + (s.net || "") + " @ " + Math.round(s.x1) + "," + Math.round(s.y1));
          break;
        }
      }
    }
    for (i = 0; i < segments.length; i++) {
      for (j = i + 1; j < segments.length; j++) {
        var a = segments[i], b = segments[j];
        if (!a || !b) continue;
        if (a.net != null && b.net != null && String(a.net) === String(b.net)) continue;
        if (Number(a.layer) !== Number(b.layer)) continue;
        // 精确线距：中心线间距必须 ≥ 两线半宽 + 间距。包围盒粗判会把斜向短引线误报为重叠。
        var ha = ((Number(a.width) > 0 ? Number(a.width) : widthDefault) / 2) + clearance / 2;
        var hb = ((Number(b.width) > 0 ? Number(b.width) : widthDefault) / 2) + clearance / 2;
        var dist = Math.min(
          segDist(a.x1, a.y1, b.x1, b.y1, b.x2, b.y2),
          segDist(a.x2, a.y2, b.x1, b.y1, b.x2, b.y2),
          segDist(b.x1, b.y1, a.x1, a.y1, a.x2, a.y2),
          segDist(b.x2, b.y2, a.x1, a.y1, a.x2, a.y2)
        );
        if (segmentsIntersect(a.x1, a.y1, a.x2, a.y2, b.x1, b.y1, b.x2, b.y2) || dist < ha + hb - 1e-6) {
          errors.push("走线互相冲突：" + (a.net || "") + " × " + (b.net || ""));
          break;
        }
      }
    }
    for (i = 0; i < vias.length; i++) {
      var v = vias[i];
      if (!v || !isFinite(v.x) || !isFinite(v.y)) { errors.push("过孔坐标非法"); continue; }
      if (!inBoard(v.x, v.y)) { errors.push("过孔出板框"); continue; }
      var vrFull = ((Number(v.diameter) > 0 ? Number(v.diameter) : 24) / 2) + clearance;
      var vHole = Number(rules.holeClearance) > 0 ? Number(rules.holeClearance) : clearance;
      for (j = 0; j < obstacles.length; j++) {
        var r2 = obstacles[j];
        // 元件占地是"软障碍"：只用于求解时避免过孔落在元件封装内，不是铜箔 DRC 对象。
        // 校验语义是 DRC 安全，必须和走线校验一样跳过 comp，否则会把合法过孔误判为违规。
        if (r2.kind === 'comp') continue;
        var sameNet = r2.net != null && v.net != null && String(r2.net) === String(v.net);
        var vDia = Number(v.diameter) > 0 ? Number(v.diameter) : 24;
        var vr = (r2.kind === 'pad')
          ? (sameNet
              ? (vDia / 2 + padViaKeepVer)
              : Math.max(pairClearance(rules, v.net, r2.net), vHole) + vDia / 2)
          : vrFull;
        // 同网焊盘也不允许过孔落到焊盘上（含 via-in-pad / 贴焊盘过孔）；
        // 仅非焊盘的同网障碍（元件软障碍已在上面跳过）可忽略。
        if (sameNet && r2.kind !== 'pad') continue;
        if (v.x >= r2.x0 - vr && v.x <= r2.x1 + vr && v.y >= r2.y0 - vr && v.y <= r2.y1 + vr) {
          errors.push(sameNet ? "过孔压到本网焊盘：" + (v.net || "") : "过孔压到其他网络/障碍：" + (v.net || ""));
          break;
        }
      }
    }
    return { ok: errors.length === 0, errors: errors.slice(0, 12) };
  }
  // <<LOCAL_ROUTER_END>>

  // ---------------------------------------------------------------------------
  // 本地布线接入层：从 EDA 读焊盘/孔/走线 → 网格求解 → 直接调 API 落线
  // ---------------------------------------------------------------------------

  function padLayerOf(obj) {
    var raw = 0;
    try { if (obj && obj.getState_Layer) raw = Number(obj.getState_Layer()); } catch (e) {}
    if (raw === 1) return 1;
    if (raw === 2) return 2;
    return 0; // 通孔（或未知）：两层都可接
  }

  function pinPadBox(x, y, shape, rot, hole) {
    var ext = padExtent(shape, rot, hole);
    var hw = ext.hw > 0 ? ext.hw : 0;
    var hh = ext.hh > 0 ? ext.hh : 0;
    return { x0: x - hw, x1: x + hw, y0: y - hh, y1: y + hh };
  }

  /** 读取布线/布局需要的几何：各网络焊盘点、焊盘/过孔/既有走线障碍 */
  async function readRouteGeometry() {
    var pinNets = {}, obstacles = [], fixed = [];
    var lines = [], arcs = [], vias = [];
    var comps = [];
    try { comps = (await eda.pcb_PrimitiveComponent.getAll()) || []; } catch (e) {}
    for (var i = 0; i < comps.length; i++) {
      var c = comps[i];
      var id, des;
      try { id = c.getState_PrimitiveId(); des = c.getState_Designator(); } catch (e1) { continue; }
      var pins = [];
      try { pins = (await eda.pcb_PrimitiveComponent.getAllPinsByPrimitiveId(id)) || []; } catch (e2) {}
      for (var k = 0; k < pins.length; k++) {
        var pin = pins[k];
        var x = 0, y = 0, shape = null, rot = 0, net = "";
        try { x = Number(pin.getState_X()); y = Number(pin.getState_Y()); } catch (e3) { continue; }
        try { shape = pin.getState_Pad ? pin.getState_Pad() : null; } catch (e4) {}
        try { rot = pin.getState_Rotation ? Number(pin.getState_Rotation()) : 0; } catch (e5) {}
        try { net = pin.getState_Net && pin.getState_Net() ? String(pin.getState_Net()) : ""; } catch (e6) {}
        if (!isFinite(x) || !isFinite(y)) continue;
        var pinHole = null;
        try { pinHole = pin.getState_Hole ? pin.getState_Hole() : null; } catch (eH) {}
        var lay = padLayerOf(pin);
        var box = pinPadBox(x, y, shape, rot, pinHole);
        box.net = net; box.kind = "pad"; box.layer = lay === 1 ? 1 : lay === 2 ? 2 : null;
        if (box.x1 > box.x0 || box.y1 > box.y0) obstacles.push(box);
        if (net) {
          if (!pinNets[net]) pinNets[net] = [];
          pinNets[net].push({ x: x, y: y, layers: lay === 1 ? [1] : lay === 2 ? [2] : [1, 2], designator: des || "", compId: id });
        }
      }
    }
    // 独立焊盘（测试点/安装孔/定位孔）
    try {
      if (eda.pcb_PrimitivePad && eda.pcb_PrimitivePad.getAll) {
        var pads = (await eda.pcb_PrimitivePad.getAll()) || [];
        for (var pi = 0; pi < pads.length; pi++) {
          var pd = pads[pi];
          var px = Number(pd.getState_X()), py = Number(pd.getState_Y());
          if (!isFinite(px) || !isFinite(py)) continue;
          var pshape = null, prot = 0, pnet = "";
          try { pshape = pd.getState_Pad ? pd.getState_Pad() : null; } catch (e7) {}
          try { prot = pd.getState_Rotation ? Number(pd.getState_Rotation()) : 0; } catch (e8) {}
          try { pnet = pd.getState_Net && pd.getState_Net() ? String(pd.getState_Net()) : ""; } catch (e9) {}
          var pHole = null;
          try { pHole = pd.getState_Hole ? pd.getState_Hole() : null; } catch (ePH) {}
          var play = padLayerOf(pd);
          var pb = pinPadBox(px, py, pshape, prot, pHole);
          if (!(pb.x1 > pb.x0) && !(pb.y1 > pb.y0)) { pb = { x0: px - 20, x1: px + 20, y0: py - 20, y1: py + 20 }; }
          pb.net = pnet; pb.kind = "pad"; pb.layer = play === 1 ? 1 : play === 2 ? 2 : null;
          obstacles.push(pb);
          if (pnet) {
            if (!pinNets[pnet]) pinNets[pnet] = [];
            pinNets[pnet].push({ x: px, y: py, layers: play === 1 ? [1] : play === 2 ? [2] : [1, 2], designator: "PAD", compId: "" });
          }
          var phw = Math.max(12, (pb.x1 - pb.x0) / 2), phh = Math.max(12, (pb.y1 - pb.y0) / 2);
          fixed.push({
            id: "fixed_pad_" + pi, designator: "", virtual: true, locked: true,
            x: px, y: py, hw: phw, hh: phh, hwL: phw, hwR: phw, hhB: phh, hhT: phh,
            padL: phw, padR: phw, padB: phh, padT: phh
          });
        }
      }
    } catch (e10) {}
    // 已有过孔（含通孔/插件孔）
    try {
      if (eda.pcb_PrimitiveVia && eda.pcb_PrimitiveVia.getAll) {
        var vv = (await eda.pcb_PrimitiveVia.getAll()) || [];
        for (var vi = 0; vi < vv.length; vi++) {
          var v = vv[vi];
          var vx = Number(v.getState_X()), vy = Number(v.getState_Y());
          var vdia = Number(v.getState_Diameter()) || 24, vhole = Number(v.getState_HoleDiameter()) || 12;
          var vnet = "";
          try { vnet = v.getState_Net && v.getState_Net() ? String(v.getState_Net()) : ""; } catch (e11) {}
          if (!isFinite(vx) || !isFinite(vy)) continue;
          var vid = "";
          try { vid = v.getState_PrimitiveId(); } catch (e12) {}
          vias.push({ id: vid, net: vnet, x: vx, y: vy, hole: vhole, diameter: vdia });
          obstacles.push({ x0: vx - vdia / 2, x1: vx + vdia / 2, y0: vy - vdia / 2, y1: vy + vdia / 2, net: vnet, kind: "via", layer: null });
          var vr = Math.max(8, vdia / 2 + 4);
          fixed.push({
            id: "fixed_via_" + vi, designator: "", virtual: true, locked: true,
            x: vx, y: vy, hw: vr, hh: vr, hwL: vr, hwR: vr, hhB: vr, hhT: vr,
            padL: vr, padR: vr, padB: vr, padT: vr
          });
        }
      }
    } catch (e13) {}
    // 既有走线/圆弧（用于避让与删除旧线）
    try {
      if (eda.pcb_PrimitiveLine && eda.pcb_PrimitiveLine.getAll) {
        var ll = (await eda.pcb_PrimitiveLine.getAll()) || [];
        for (var li = 0; li < ll.length; li++) {
          var ln = ll[li];
          var rec = {
            id: "", net: "", layer: 1, width: 10,
            x1: Number(ln.getState_StartX()), y1: Number(ln.getState_StartY()),
            x2: Number(ln.getState_EndX()), y2: Number(ln.getState_EndY())
          };
          try { rec.id = ln.getState_PrimitiveId(); } catch (e14) {}
          try { rec.net = ln.getState_Net && ln.getState_Net() ? String(ln.getState_Net()) : ""; } catch (e15) {}
          try { rec.layer = Number(ln.getState_Layer()) || 1; } catch (e16) {}
          try { rec.width = Number(ln.getState_LineWidth()) || 10; } catch (e17) {}
          if (isFinite(rec.x1) && isFinite(rec.y1) && isFinite(rec.x2) && isFinite(rec.y2)) lines.push(rec);
        }
      }
    } catch (e18) {}
    try {
      if (eda.pcb_PrimitiveArc && eda.pcb_PrimitiveArc.getAll) {
        var aa = (await eda.pcb_PrimitiveArc.getAll()) || [];
        for (var ai = 0; ai < aa.length; ai++) {
          var ar = aa[ai];
          var arec = {
            id: "", net: "", layer: 1, width: 10,
            x1: Number(ar.getState_StartX()), y1: Number(ar.getState_StartY()),
            x2: Number(ar.getState_EndX()), y2: Number(ar.getState_EndY()),
            angle: Number(ar.getState_ArcAngle ? ar.getState_ArcAngle() : 0) || 0
          };
          try { arec.id = ar.getState_PrimitiveId(); } catch (e19) {}
          try { arec.net = ar.getState_Net && ar.getState_Net() ? String(ar.getState_Net()) : ""; } catch (e20) {}
          try { arec.layer = Number(ar.getState_Layer()) || 1; } catch (e21) {}
          try { arec.width = Number(ar.getState_LineWidth()) || 10; } catch (e22) {}
          if (isFinite(arec.x1) && isFinite(arec.y1) && isFinite(arec.x2) && isFinite(arec.y2)) arcs.push(arec);
        }
      }
    } catch (e23) {}
    return { pinNets: pinNets, obstacles: obstacles, fixed: fixed, vias: vias, lines: lines, arcs: arcs };
  }

  function rectFromSegmentObj(sg) {
    var half = Math.max(1, (Number(sg.width) || 10) / 2);
    return {
      x0: Math.min(sg.x1, sg.x2) - half, x1: Math.max(sg.x1, sg.x2) + half,
      y0: Math.min(sg.y1, sg.y2) - half, y1: Math.max(sg.y1, sg.y2) + half,
      net: sg.net, layer: sg.layer == null ? null : Number(sg.layer), kind: "track"
    };
  }

  /** 网名=层 规则：支持 "NET=1, NET2=2"，留空则走默认（顶层优先、底层其次） */
  function parseNetLayers(text) {
    var out = {};
    String(text || "").split(/[,;\n]+/).forEach(function (item) {
      var m = /^\s*([^=:]+)\s*=\s*([12])\s*$/.exec(item);
      if (!m) return;
      out[m[1].trim()] = Number(m[2]);
    });
    return out;
  }

  /** 清空所有旧导线/圆弧/过孔（GND 铺铜保留，地孔随后由铺铜流程重建） */
  async function clearAllRouting(geom) {
    var out = { lines: 0, arcs: 0, vias: 0, errors: [] };
    var g = geom || {};
    if (eda.pcb_PrimitiveLine && eda.pcb_PrimitiveLine.delete) {
      var ids = (g.lines || []).map(function (x) { return x.id; }).filter(Boolean);
      if (ids.length) {
        try { await eda.pcb_PrimitiveLine.delete(ids); out.lines = ids.length; }
        catch (e) { out.errors.push("删除旧走线失败：" + String((e && e.message) || e)); }
      }
    }
    if (eda.pcb_PrimitiveArc && eda.pcb_PrimitiveArc.delete) {
      var aids = (g.arcs || []).map(function (x) { return x.id; }).filter(Boolean);
      if (aids.length) {
        try { await eda.pcb_PrimitiveArc.delete(aids); out.arcs = aids.length; }
        catch (e) { out.errors.push("删除旧圆弧失败：" + String((e && e.message) || e)); }
      }
    }
    if (eda.pcb_PrimitiveVia && eda.pcb_PrimitiveVia.delete) {
      var vids = (g.vias || []).map(function (x) { return x.id; }).filter(Boolean);
      if (vids.length) {
        try { await eda.pcb_PrimitiveVia.delete(vids); out.vias = vids.length; }
        catch (e) { out.errors.push("删除旧过孔失败：" + String((e && e.message) || e)); }
      }
    }
    return out;
  }

  function routeWithRescue(bbox, nets, obstacles, o) {
    var base = {
      grid: o.grid || 20, clearance: o.clearance == null ? 8 : o.clearance,
      width: o.width || 10, viaHole: o.viaHole || 12, viaDia: o.viaDia || 24,
      layers: [1, 2], netLayers: o.layerRules || {},
      powerClearance: 24, holeClearance: 28, escape: true
    };
    var orderList = ["short", "pins", "long", "name"];
    function rankOf(p) {
      return (p.verify && p.verify.ok ? 0 : 1e6) + ((p.failed && p.failed.length) || 0) * 100 - (p.routed || 0);
    }
    function rescue(rMain) {
      var failed = (rMain.failed || []).slice();
      if (!failed.length) return rMain;
      // 已布铜转异网障碍，失败网络按信号口径补布（借鉴 KiCadRoutingTools net_rescue）
      var obs2 = obstacles.slice();
      var hw = (base.width || 10) / 2 + (base.clearance || 8);
      var si, sg, vv;
      for (si = 0; si < rMain.segments.length; si++) {
        sg = rMain.segments[si];
        obs2.push({ x0: Math.min(sg.x1, sg.x2) - hw, x1: Math.max(sg.x1, sg.x2) + hw, y0: Math.min(sg.y1, sg.y2) - hw, y1: Math.max(sg.y1, sg.y2) + hw, net: sg.net, kind: "track", layer: sg.layer });
      }
      for (si = 0; si < rMain.vias.length; si++) {
        vv = rMain.vias[si];
        obs2.push({ x0: vv.x - base.viaDia / 2, x1: vv.x + base.viaDia / 2, y0: vv.y - base.viaDia / 2, y1: vv.y + base.viaDia / 2, net: vv.net, kind: "via", layer: null });
      }
      var rescueNets = [];
      for (si = 0; si < nets.length; si++) if (failed.indexOf(String(nets[si].net)) >= 0) rescueNets.push(nets[si]);
      var rRules = {};
      for (var k2 in base) if (Object.prototype.hasOwnProperty.call(base, k2)) rRules[k2] = base[k2];
      rRules.powerClearance = base.clearance; rRules.holeClearance = base.clearance;
      var bestR = null, bestRRank = Infinity;
      var grids = [base.grid, 10, 5];
      for (var gi = 0; gi < grids.length; gi++) {
        for (var ri = 0; ri < orderList.length; ri++) {
          rRules.order = orderList[ri]; rRules.grid = grids[gi];
          var rr = routeBoard({ bbox: bbox, nets: rescueNets, obstacles: obs2, existingVias: rMain.vias || [], rules: rRules });
          var rrk = rankOf(rr);
          if (rrk < bestRRank) { bestRRank = rrk; bestR = rr; }
          if (rr.verify && rr.verify.ok && rr.failed && rr.failed.length === 0) break;
        }
        if (bestR && bestR.verify && bestR.verify.ok && bestR.failed && bestR.failed.length === 0) break;
      }
      if (!bestR || !bestR.segments.length) return rMain;
      var merged = {
        routes: rMain.routes.concat(bestR.routes),
        segments: rMain.segments.concat(bestR.segments),
        vias: rMain.vias.concat(bestR.vias),
        bbox: bbox,
        routed: rMain.routed + (bestR.routed || 0),
        total: rMain.total,
        failed: (bestR.failed || []).slice()
      };
      // 救援段按信号口径布，合并方案也按信号口径校验重叠/压线（保证不产生真实铜重叠），
      // 电源/地加严间距由主布阶段尽量满足，救援段是保连通的受控妥协。
      var verifyRules = {};
      for (var vk in base) if (Object.prototype.hasOwnProperty.call(base, vk)) verifyRules[vk] = base[vk];
      verifyRules.powerClearance = base.clearance;
      verifyRules.holeClearance = base.clearance;
      merged.verify = verifyRoutePlan({ segments: merged.segments, vias: merged.vias }, { bbox: bbox, obstacles: obstacles, rules: verifyRules });
      if (merged.failed.length < failed.length || (merged.verify && merged.verify.ok)) {
        merged.grid = rMain.grid; merged.cols = rMain.cols; merged.rows = rMain.rows;
        return merged;
      }
      return rMain;
    }
    var plan = null, bestRank = Infinity;
    for (var oi = 0; oi < orderList.length; oi++) {
      var rules = {};
      for (var k in base) if (Object.prototype.hasOwnProperty.call(base, k)) rules[k] = base[k];
      rules.order = orderList[oi];
      var cand = rescue(routeBoard({ bbox: bbox, nets: nets, obstacles: obstacles, rules: rules }));
      if (cand.error) return cand;
      var rk = rankOf(cand);
      if (rk < bestRank) { bestRank = rk; plan = cand; }
      if (cand.verify && cand.verify.ok && cand.failed && cand.failed.length === 0) break;
    }
    return plan;
  }

  /**
   * 本地求解并写回布线：全量清空旧导线/过孔 → 网格布线 → 直接建走线与过孔。
   * 每次布线都从干净板面开始，避免旧线互相重叠。必须在事务组内调用。
   */
  async function applyLocalRouting(geom, routeNets, opts) {
    var o = opts || {};
    var res = { routed: 0, total: 0, failed: [], segments: 0, vias: 0, errors: [], width: o.width || 10 };
    if (!geom || !geom.pinNets) { res.errors.push("未读到焊盘几何"); return res; }
    var bbox = o.bbox || null;
    if (!bbox) { res.errors.push("缺少板框"); return res; }
    var routeSet = {};
    (routeNets && routeNets.length ? routeNets : Object.keys(geom.pinNets)).forEach(function (n) { routeSet[String(n)] = true; });

    // 组装待布网络
    var nets = [];
    for (var key in routeSet) {
      if (!Object.prototype.hasOwnProperty.call(routeSet, key)) continue;
      var pts = geom.pinNets[key];
      if (pts && pts.length >= 2) nets.push({ net: key, points: pts, width: o.width || 10 });
    }
    res.total = nets.length;
    if (!nets.length) { res.cleared = await clearAllRouting(geom); return res; }

    // 所有旧导线/过孔都会在落盘前被清空，因此障碍只取焊盘/独立焊盘/固定铜皮；
    // 旧过孔本身不作为障碍（否则上一次布线残留的孔会挡住这一次的求解）。
    var obstacles = geom.obstacles.filter(function (r) { return r && r.kind !== "via"; });

    // 分档求解 + 引脚逃线 + 失败网络救援（与面板同源）
    var plan = routeWithRescue(bbox, nets, obstacles, o);
    // 求不出/校验不过：板面一条都不动，保留已有走线与进度，等待下一次增量重试
    if (plan.error) { res.errors.push(plan.error); res.error = plan.error; return res; }
    if (plan.verify && !plan.verify.ok) {
      res.errors.push("布线方案未通过校验：" + (plan.verify.errors || []).join("；"));
      res.error = res.errors.join("；");
      return res;
    }

    var groupId = null;
    if (o.groupName) {
      try {
        var g = await eda.pcb_Document.beginCommandGroup(o.groupName);
        groupId = g && g.groupId;
      } catch (e0) {}
    }
    try {
      // 全量清空：本次布线从零开始，旧线和旧孔一律不保留
      res.cleared = await clearAllRouting(geom);
      if (!eda.pcb_PrimitiveLine || !eda.pcb_PrimitiveLine.create) {
        res.errors.push("当前 EDA 不支持直接创建走线");
      } else {
        for (var i = 0; i < plan.segments.length; i++) {
          var sg = plan.segments[i];
          try {
            await eda.pcb_PrimitiveLine.create(sg.net, sg.layer, sg.x1, sg.y1, sg.x2, sg.y2, o.width || 10);
            res.segments++;
          } catch (e4) {
            if (res.errors.length < 5) res.errors.push("建线失败 " + sg.net + "：" + String((e4 && e4.message) || e4));
          }
        }
        for (var j = 0; j < plan.vias.length; j++) {
          var v = plan.vias[j];
          if (!eda.pcb_PrimitiveVia || !eda.pcb_PrimitiveVia.create) break;
          try {
            await eda.pcb_PrimitiveVia.create(v.net, v.x, v.y, v.hole, v.diameter);
            res.vias++;
          } catch (e5) {
            if (res.errors.length < 5) res.errors.push("建过孔失败 " + v.net + "：" + String((e5 && e5.message) || e5));
          }
        }
        // 写回后逐条以原值 modify 一次：EDA 的连接性判定不认批量 create 出来的新铜，
        // 会让接触过孔的线被报“同网对象断开”；modify 触发重新注册，消除这批量误报。
        if (res.segments || res.vias) {
          try {
            if (eda.pcb_PrimitiveLine && eda.pcb_PrimitiveLine.getAll && eda.pcb_PrimitiveLine.modify) {
              var allNow = (await eda.pcb_PrimitiveLine.getAll()) || [];
              for (var mi = 0; mi < allNow.length; mi++) {
                var ml = allNow[mi], mw = 0, mid = "";
                try { mw = Number(ml.getState_LineWidth()) || (o.width || 10); mid = ml.getState_PrimitiveId(); } catch (em0) {}
                if (!mid) continue;
                try { await eda.pcb_PrimitiveLine.modify(mid, { lineWidth: mw }); } catch (em1) {}
              }
            }
            if (eda.pcb_PrimitiveVia && eda.pcb_PrimitiveVia.getAll && eda.pcb_PrimitiveVia.modify) {
              var vNow = (await eda.pcb_PrimitiveVia.getAll()) || [];
              for (var mj = 0; mj < vNow.length; mj++) {
                var mv = vNow[mj], mvd = 24, mvh = 12, mvid = "";
                try { mvd = Number(mv.getState_Diameter()) || 24; mvh = Number(mv.getState_HoleDiameter()) || 12; mvid = mv.getState_PrimitiveId(); } catch (em2) {}
                if (!mvid) continue;
                try { await eda.pcb_PrimitiveVia.modify(mvid, { diameter: mvd, holeDiameter: mvh }); } catch (em3) {}
              }
            }
          } catch (em4) {}
        }
      }
      if (groupId) { await eda.pcb_Document.commitCommandGroup(groupId); groupId = null; }
    } catch (e6) {
      if (groupId) { try { await eda.pcb_Document.rollbackCommandGroup(groupId); } catch (e7) {} }
      res.errors.push(String((e6 && e6.message) || e6));
    }
    res.routed = plan.routed;
    res.total = plan.total;
    res.failed = plan.failed;
    res.grid = plan.grid;
    res.cols = plan.cols;
    res.rows = plan.rows;
    res.verify = plan.verify;
    return res;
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

  // <<PLACEMENT_START>>
  /**
   * 全局排布器（纯函数，无 EDA 依赖）。
   *
   * 设计目标（v0.9.14）：
   *   1. 不再只做 ±120mil 微调：按“连接目标 + 原位锚定”在整板内为每个可动元件选位，
   *      多元件时也不会互相顶着乱跑；
   *   2. 芯片（U/IC/MCU 或 >=5 焊盘）占地整块禁止其他元件进入，不只靠 DRC；
   *   3. 锁定元件（面板勾选 / 连接器）原位不动，并作为已放置障碍参与避让；
   *   4. 结果确定性：固定网格、固定顺序、固定评分，不依赖随机数。
   *
   * 供入口与面板通过 dev/sync-router.js 同步同一份实现。
   */

  function plBox(c) {
    var l = c.hwL == null ? (c.hw == null ? 0 : c.hw) : c.hwL;
    var r = c.hwR == null ? (c.hw == null ? 0 : c.hw) : c.hwR;
    var b = c.hhB == null ? (c.hh == null ? 0 : c.hh) : c.hhB;
    var t = c.hhT == null ? (c.hh == null ? 0 : c.hh) : c.hhT;
    return { x0: c.x - l, x1: c.x + r, y0: c.y - b, y1: c.y + t };
  }

  function plBoxAt(c, x, y) {
    var l = c.hwL == null ? (c.hw == null ? 0 : c.hw) : c.hwL;
    var r = c.hwR == null ? (c.hw == null ? 0 : c.hw) : c.hwR;
    var b = c.hhB == null ? (c.hh == null ? 0 : c.hh) : c.hhB;
    var t = c.hhT == null ? (c.hh == null ? 0 : c.hh) : c.hhT;
    return { x0: x - l, x1: x + r, y0: y - b, y1: y + t };
  }

  function plHit(a, b, gap) {
    var g = Number(gap) || 0;
    return a.x0 < b.x1 + g && b.x0 < a.x1 + g && a.y0 < b.y1 + g && b.y0 < a.y1 + g;
  }

  function isChipComponent(c) {
    if (!c) return false;
    if (c.chip != null) return !!c.chip;
    var des = String(c.designator || "");
    if (/^(U|IC|MCU|SOC|CPU|FPGA|DSP)\d*/i.test(des)) return true;
    return (Number(c.padCount) || 0) >= 5;
  }

  /** 旋转角归一到 0/90/180/270 */
  function plNormRot(deg) {
    var r = ((Number(deg) || 0) % 360 + 360) % 360;
    return Math.round(r / 90) * 90 % 360;
  }

  /**
   * 板边连接器（USB / TYPE-C）朝向与贴边规划（纯函数，供面板写回 rotation/x/y）。
   *
   * 实际装配要求：USB 口必须朝板外、紧贴板边，前方留出插拔/焊接空间，不能被其他元件挡住。
   * 判据：Type-C 卧贴母座的密排信号脚位于舌片根部，开口在其反方向。用信号脚排质心
   * 相对元件中心的偏移反推开口朝向，再旋转 0/90/180/270 使其指向最近板边外侧，
   * 并平移贴边（留 margin + 外壳余量）。仅处理可判定的 USB/TYPE-C 连接器，其余返回 null。
   *
   * c = { id, designator, x, y, rotation, footprint, connector, padPins:[{x,y,hole,padType}] }
   * 返回 { id, designator, rotation, x, y, edge, delta } 或 null
   */
  function planEdgeConnector(c, bbox, gap) {
    if (!c || !c.connector || !bbox || !(bbox.x1 > bbox.x0) || !(bbox.y1 > bbox.y0)) return null;
    var fp = String(c.footprint || "");
    var des = String(c.designator || "");
    if (!/TYPE-C|TYPEC|USB/i.test(fp) && !/^(USB|J)\d*$/i.test(des)) return null;
    var pins = c.padPins || [];
    // 信号脚：无插件孔、且为密排矩形小焊盘（排除 4 个大 SLOT 固定脚）
    var sig = pins.filter(function (q) { return q && !q.hole && /RECT/i.test(String(q.padType || "")); });
    if (sig.length < 2) return null;
    var sx = 0, sy = 0;
    for (var i = 0; i < sig.length; i++) { sx += sig[i].x; sy += sig[i].y; }
    // 当前开口方向 = 元件中心 - 信号脚排质心（信号脚在舌片根部，开口在对侧）
    var openX = c.x - sx / sig.length, openY = c.y - sy / sig.length;
    if (Math.hypot(openX, openY) < 1) return null;
    var m = bbox.margin == null ? 15 : Number(bbox.margin) || 15;
    // 选最近板边作为开口目标外法线
    var edges = [
      { edge: "top", d: c.y - bbox.y0, nx: 0, ny: -1 },
      { edge: "bottom", d: bbox.y1 - c.y, nx: 0, ny: 1 },
      { edge: "left", d: c.x - bbox.x0, nx: -1, ny: 0 },
      { edge: "right", d: bbox.x1 - c.x, nx: 1, ny: 0 }
    ].sort(function (a, b) { return a.d - b.d; });
    var target = edges[0];
    var curAng = Math.atan2(openY, openX);
    var tgtAng = Math.atan2(target.ny, target.nx);
    var delta = plNormRot((tgtAng - curAng) * 180 / Math.PI);
    var rot = plNormRot((c.rotation || 0) + delta);
    // 按 delta 旋转所有焊盘与包围盒，找开口侧外沿，贴到目标板边
    var rad = delta * Math.PI / 180, cs = Math.cos(rad), sn = Math.sin(rad);
    function rotPt(px, py) {
      var dx = px - c.x, dy = py - c.y;
      return { x: c.x + dx * cs - dy * sn, y: c.y + dx * sn + dy * cs };
    }
    var minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (i = 0; i < pins.length; i++) {
      var q = rotPt(pins[i].x, pins[i].y);
      var hw = Number(pins[i].hw) || 0, hh = Number(pins[i].hh) || 0;
      if (q.x - hw < minX) minX = q.x - hw;
      if (q.x + hw > maxX) maxX = q.x + hw;
      if (q.y - hh < minY) minY = q.y - hh;
      if (q.y + hh > maxY) maxY = q.y + hh;
    }
    if (!isFinite(minX)) return null;
    var bodyExtra = Math.max(4, Math.min(20, Number(gap) || 10) / 2);
    var shiftX = 0, shiftY = 0;
    if (target.edge === "top") shiftY = (bbox.y0 + m + bodyExtra) - minY;
    else if (target.edge === "bottom") shiftY = (bbox.y1 - m - bodyExtra) - maxY;
    else if (target.edge === "left") shiftX = (bbox.x0 + m + bodyExtra) - minX;
    else shiftX = (bbox.x1 - m - bodyExtra) - maxX;
    return {
      id: c.id, designator: des, edge: target.edge,
      rotation: rot, delta: delta,
      x: Math.round((c.x + shiftX) * 10) / 10,
      y: Math.round((c.y + shiftY) * 10) / 10
    };
  }

  /** 芯片禁布：非芯片元件不得进入芯片占地（加 gap + chipExtra），芯片之间只按 gap 避让 */
  function chipKeepoutIssues(comps, gap, chipExtra) {
    var g = Number(gap) >= 0 ? Number(gap) : 20;
    var ex = Number(chipExtra) >= 0 ? Number(chipExtra) : 8;
    var out = [];
    for (var i = 0; i < (comps || []).length; i++) {
      var a = comps[i];
      if (!a || !isChipComponent(a)) continue;
      var A = plBox(a);
      for (var j = 0; j < (comps || []).length; j++) {
        if (i === j) continue;
        var b = comps[j];
        if (!b) continue;
        var add = isChipComponent(b) ? 0 : ex;
        if (plHit(A, plBox(b), g + add)) {
          out.push({ type: "CHIP_UNDER", chip: a.id, chipDes: a.designator || "", comp: b.id, compDes: b.designator || "" });
        }
      }
    }
    return out;
  }

  /** 放置后自检：边界 / 重叠 / 芯片禁布 */
  function plPlacementIssues(comps, bbox, gap, chipExtra) {
    var g = Number(gap) >= 0 ? Number(gap) : 20;
    var issues = [];
    var m = bbox && bbox.margin != null ? Number(bbox.margin) || 0 : 15;
    for (var i = 0; i < (comps || []).length; i++) {
      var c = comps[i];
      if (!c) continue;
      if (bbox) {
        var b = plBoxAt(c, c.x, c.y);
        if (b.x0 < bbox.x0 + m - 0.01 || b.x1 > bbox.x1 - m + 0.01 ||
          b.y0 < bbox.y0 + m - 0.01 || b.y1 > bbox.y1 - m + 0.01) {
          issues.push({ type: "OUT_OF_BOARD", id: c.id, des: c.designator || "" });
        }
      }
      for (var j = i + 1; j < (comps || []).length; j++) {
        var d = comps[j];
        if (!d) continue;
        if (plHit(plBox(c), plBox(d), g)) {
          issues.push({ type: "OVERLAP", a: c.id, b: d.id, aDes: c.designator || "", bDes: d.designator || "" });
        }
      }
    }
    var chip = chipKeepoutIssues(comps, g, chipExtra);
    return issues.concat(chip);
  }

  /**
   * 全局排布：
   * opts = {
   *   comps, obstacles, nets, bbox,
   *   gap, grid, chipExtra, lockedIds
   * }
   * 返回 { positions, moves, unresolved, stats }
   */
  function placeAll(opts) {
    var o = opts || {};
    var comps = o.comps || [], obstacles = o.obstacles || [];
    var nets = o.nets || [], bbox = o.bbox;
    var gap = Number(o.gap) >= 0 ? Number(o.gap) : 20;
    var grid = Number(o.grid) > 0 ? Number(o.grid) : 10;
    var chipExtra = Number(o.chipExtra) >= 0 ? Number(o.chipExtra) : 8;
    var lockedIds = o.lockedIds || null;
    var obsGap = Math.max(2, Math.min(gap, 10));
    if (!bbox || !(bbox.x1 > bbox.x0) || !(bbox.y1 > bbox.y0)) {
      return { positions: [], moves: [], unresolved: (comps || []).map(function (c) { return { id: c.id, des: c.designator || "", reason: "板框无效" }; }), stats: { placed: 0, error: "板框无效" } };
    }
    var m = bbox.margin == null ? 15 : Number(bbox.margin) || 0;
    var inner = { x0: bbox.x0 + m, x1: bbox.x1 - m, y0: bbox.y0 + m, y1: bbox.y1 - m };

    function isFixed(c) {
      if (!c) return true;
      // 连接器（尤其 USB/TYPE-C）装配位由 planEdgeConnector 定，永远不可被全局排布挪动
      if (c.connector) return true;
      if (lockedIds) return !!lockedIds[c.designator] || !!c.fixed;
      return !!(c.locked || c.connector);
    }

    var origById = {}, compById = {};
    for (var i = 0; i < comps.length; i++) {
      var c = comps[i];
      if (!c || c.id == null) continue;
      compById[c.id] = c;
      origById[c.id] = { x: Number(c.x), y: Number(c.y) };
    }
    function cloneAt(c, x, y) {
      return {
        id: c.id, designator: c.designator || "", x: x, y: y,
        hw: c.hw, hh: c.hh, hwL: c.hwL, hwR: c.hwR, hhB: c.hhB, hhT: c.hhT,
        padL: c.padL, padR: c.padR, padB: c.padB, padT: c.padT,
        padCount: c.padCount, chip: isChipComponent(c), virtual: !!c.virtual, connector: !!c.connector
      };
    }
    var placed = [];
    var movable = [];
    var unresolved = [];
    for (i = 0; i < comps.length; i++) {
      c = comps[i];
      if (!c || c.id == null) continue;
      if (isFixed(c)) placed.push(cloneAt(c, Number(c.x), Number(c.y)));
      else movable.push(c);
    }

    // 障碍（未归属丝印、既有过孔/独立焊盘）矩形
    var obsBoxes = [];
    for (i = 0; i < obstacles.length; i++) {
      var ob = obstacles[i];
      if (!ob) continue;
      obsBoxes.push(plBoxAt(ob, Number(ob.x) || 0, Number(ob.y) || 0));
    }

    // 连接关系：同一网络的两两元件互为邻居
    var neighbors = {}, compNets = {};
    for (var ni = 0; ni < nets.length; ni++) {
      var net = nets[ni];
      var pins = (net && net.pins) ? net.pins.filter(function (id) { return compById[id]; }) : [];
      if (pins.length < 2) continue;
      for (var a = 0; a < pins.length; a++) {
        var ida = pins[a];
        if (!compNets[ida]) compNets[ida] = [];
        compNets[ida].push(pins);
        if (!neighbors[ida]) neighbors[ida] = {};
        for (var b = 0; b < pins.length; b++) {
          if (a === b) continue;
          neighbors[ida][pins[b]] = (neighbors[ida][pins[b]] || 0) + 1;
        }
      }
    }

    var weldGap = Math.max(12, Math.round(gap * 1.2));
    function conflicts(cand, x, y, list, selfId) {
      var box = plBoxAt(cand, x, y);
      var candChip = isChipComponent(cand);
      for (var k = 0; k < list.length; k++) {
        var p = list[k];
        if (selfId != null && p.id === selfId) continue;
        var add = (candChip || isChipComponent(p)) ? (candChip && isChipComponent(p) ? 0 : chipExtra) : 0;
        // 连接器（尤其 USB）留出焊接/插拔操作空间，其他元件不得紧贴其本体
        if (p.connector) add = Math.max(add, weldGap);
        if (plHit(box, plBox(p), gap + add)) return true;
      }
      for (k = 0; k < obsBoxes.length; k++) if (plHit(box, obsBoxes[k], obsGap)) return true;
      return false;
    }

    function targetOf(c) {
      var orig = origById[c.id] || { x: 0, y: 0 };
      var nb = neighbors[c.id] || {};
      var sx = 0, sy = 0, sw = 0;
      for (var id in nb) {
        if (!Object.prototype.hasOwnProperty.call(nb, id)) continue;
        var p = null;
        for (var k = 0; k < placed.length; k++) if (placed[k].id === id) { p = placed[k]; break; }
        var pos = p ? { x: p.x, y: p.y } : (origById[id] || null);
        if (!pos) continue;
        var w = nb[id];
        sx += pos.x * w; sy += pos.y * w; sw += w;
      }
      if (sw <= 0) return { x: orig.x, y: orig.y };
      return { x: orig.x * 0.25 + (sx / sw) * 0.75, y: orig.y * 0.25 + (sy / sw) * 0.75 };
    }

    function scoreAt(c, x, y, target) {
      var orig = origById[c.id] || { x: x, y: y };
      var s = Math.abs(x - target.x) + Math.abs(y - target.y);
      // HPWL：未放置的邻居仍按原位估算，给全局布线方向一个稳定参考
      var seen = {};
      var lists = compNets[c.id] || [];
      for (var li = 0; li < lists.length; li++) {
        var pinList = lists[li];
        var key = pinList.join(",");
        if (seen[key]) continue;
        seen[key] = true;
        var minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
        for (var pi = 0; pi < pinList.length; pi++) {
          var id = pinList[pi];
          var px, py;
          if (id === c.id) { px = x; py = y; }
          else {
            var found = null;
            for (var pk = 0; pk < placed.length; pk++) if (placed[pk].id === id) { found = placed[pk]; break; }
            var q = found || origById[id];
            if (!q) continue;
            px = q.x; py = q.y;
          }
          if (px < minX) minX = px; if (px > maxX) maxX = px;
          if (py < minY) minY = py; if (py > maxY) maxY = py;
        }
        if (isFinite(minX)) s += ((maxX - minX) + (maxY - minY)) * 0.35;
      }
      s += (Math.abs(x - orig.x) + Math.abs(y - orig.y)) * 0.06;
      return s;
    }

    function bestPlacement(c, target, list, selfId) {
      var l = c.hwL == null ? (c.hw == null ? 0 : c.hw) : c.hwL;
      var r = c.hwR == null ? (c.hw == null ? 0 : c.hw) : c.hwR;
      var b = c.hhB == null ? (c.hh == null ? 0 : c.hh) : c.hhB;
      var t = c.hhT == null ? (c.hh == null ? 0 : c.hh) : c.hhT;
      var xmin = inner.x0 + l, xmax = inner.x1 - r;
      var ymin = inner.y0 + b, ymax = inner.y1 - t;
      if (xmax < xmin || ymax < ymin) return null;
      var gx0 = Math.ceil(xmin / grid) * grid, gy0 = Math.ceil(ymin / grid) * grid;
      var gx1 = Math.floor(xmax / grid) * grid, gy1 = Math.floor(ymax / grid) * grid;
      if (gx1 < gx0 || gy1 < gy0) {
        gx0 = gx1 = (xmin + xmax) / 2; gy0 = gy1 = (ymin + ymax) / 2;
      }
      var best = null, bestScore = Infinity;
      for (var y = gy0; y <= gy1 + 1e-6; y += grid) {
        for (var x = gx0; x <= gx1 + 1e-6; x += grid) {
          if (conflicts(c, x, y, list, selfId)) continue;
          var sc = scoreAt(c, x, y, target);
          if (sc < bestScore - 1e-9) {
            bestScore = sc; best = { x: x, y: y, score: sc };
          }
        }
      }
      return best;
    }

    function areaOf(c) {
      return ((c.hwL == null ? c.hw || 0 : c.hwL) + (c.hwR == null ? c.hw || 0 : c.hwR)) *
        ((c.hhB == null ? c.hh || 0 : c.hhB) + (c.hhT == null ? c.hh || 0 : c.hhT));
    }
    function byDes(a, b) { return String(a.designator || "").localeCompare(String(b.designator || "")); }
    var chipsMov = movable.filter(isChipComponent).sort(function (a, b) {
      return (areaOf(b) - areaOf(a)) || byDes(a, b);
    });
    var othersMov = movable.filter(function (c) { return !isChipComponent(c); }).sort(function (a, b) {
      return ((Number(b.padCount) || 0) - (Number(a.padCount) || 0)) || byDes(a, b);
    });
    var order = chipsMov.concat(othersMov);

    for (i = 0; i < order.length; i++) {
      c = order[i];
      var target = targetOf(c);
      var hit = bestPlacement(c, target, placed, null);
      if (!hit) {
        // 原坐标能放就保留，否则标记未解并仍把原位当障碍，绝不硬塞重叠
        var ox = Number(c.x), oy = Number(c.y);
        var fit = !conflicts(c, ox, oy, placed, null) && ox >= inner.x0 && ox <= inner.x1 && oy >= inner.y0 && oy <= inner.y1;
        if (!fit) { unresolved.push({ id: c.id, des: c.designator || "", reason: "板内无空闲位置" }); }
        placed.push(cloneAt(c, ox, oy));
      } else {
        placed.push(cloneAt(c, hit.x, hit.y));
      }
    }

    // 二次优化：在已放好的布局上按连通关系就近微调，仍保持全部硬约束
    function findPlaced(id) {
      for (var k = 0; k < placed.length; k++) if (placed[k].id === id) return placed[k];
      return null;
    }
    var refineOrder = order.slice().reverse();
    for (var pass = 0; pass < 2; pass++) {
      for (i = 0; i < refineOrder.length; i++) {
        c = compById[refineOrder[i].id];
        var cur = findPlaced(c.id);
        if (!cur) continue;
        var curIdx = placed.indexOf(cur);
        var c0 = cloneAt(c, cur.x, cur.y);
        var t2 = targetOf(c0);
        // 当前分
        var curScore = scoreAt(c0, cur.x, cur.y, t2);
        var better = bestPlacement(c0, t2, placed, cur.id);
        if (better && better.score < curScore - 1) {
          placed[curIdx] = cloneAt(c, better.x, better.y);
        }
      }
    }

    // 扁平结果
    var positions = [], moves = [];
    for (i = 0; i < placed.length; i++) {
      var p = placed[i];
      if (isFixed(compById[p.id])) continue;
      var org = origById[p.id];
      if (!org) continue;
      positions.push({ id: p.id, x: p.x, y: p.y });
      if (Math.abs(p.x - org.x) > 0.01 || Math.abs(p.y - org.y) > 0.01) {
        moves.push({
          id: p.id, designator: p.designator, x: p.x, y: p.y,
          dx: p.x - org.x, dy: p.y - org.y, reason: "本地重排"
        });
      }
    }
    var issues = plPlacementIssues(placed.concat(obstacles), bbox, gap, chipExtra);
    return {
      positions: positions,
      moves: moves,
      unresolved: unresolved,
      issues: issues,
      placed: placed,
      stats: {
        total: comps.length, movable: order.length, fixed: comps.length - order.length,
        chips: comps.filter(isChipComponent).length, moved: moves.length,
        overlaps: issues.filter(function (x) { return x.type === "OVERLAP"; }).length,
        chipUnder: issues.filter(function (x) { return x.type === "CHIP_UNDER"; }).length
      }
    };
  }
  // <<PLACEMENT_END>>

  // <<RETURN_PATH_START>>
  /**
   * M5 地回流完整性审查器（纯几何走廊采样，非电磁仿真）
   *
   * 依据社区分享的实现说明整理，融合进本插件的 GND 铺铜 / 地孔能力：
   *   1. 定参考层：按叠层物理顺序只看走线层相邻层；相邻层须有目标地网络实铺铜，
   *      且层角色为地平面类（GROUND_PLANE / GND / INTERNAL_PLANE 等）。两侧都有地铜时
   *      按介质厚度选薄的一侧；等厚或厚度未知则不选、判无法判定——不猜。
   *   2. 电源模块回流走廊（主判断）：分输入半（Cin 地→IC 地）与输出半（IC 地→Cout 地），
   *      各取最近一对地焊盘：电容地网≠芯片地网→RETURN_PATH_BROKEN；沿两焊盘连线在参考层
   *      地铜上按 5mil 步长采样，出现 ≥1.2mm 无地铜空缺且表层同位置也没地铜补上→
   *      RETURN_PATH_SPLIT（DCDC ERROR / LDO WARN）；没断但焊盘间距 DCDC>12mm / LDO>15mm→
   *      LONG_GND_RETURN_LOOP（WARN）。
   *   3. 覆盖率与跨分割：IC / 电感 / 走线下方参考层地铜覆盖率 <85% WARN、<50% ERROR；
   *      信号线跨参考层槽 REF_PLANE_SLOT_CROSSING、开关节点跨分割 SW_NODE_SPLIT_CROSSING、
   *      跨地域 CROSS_GROUND_DOMAIN；多地系统另查 AGND/DGND/PGND 分类与桥接元件，
   *      不自动判不同地名是错。

   *   4. A/B/C 回流风险裁决：A=数据能确定（完整或确定断裂，A 不等于好）、B=潜在风险、
   *      C=数据缺失无法判。任一半确定断裂则整体 A（断），一半无法判则整体 C，其余 B；
   *      再映射四态 PASS/REVIEW/WARN/FAIL，REVIEW/UNKNOWN 不算确认问题。
   *
   * 明确局限（与说明一致）：只测几何连续性和距离，不测阻抗、环路电感、实际电流路径和
   * 频率相关回流；走廊是直线采样，真实回流绕行路径没建模；1.2mm/12mm/15mm 是经验阈值，
   * 不是器件手册值。能确定的是「地铜断没断、远不远」，不能确定「回流质量好不好」。
   *
   * 本模块不依赖 EDA API，纯函数输出结构化结论；面板采集 EDA 数据后调用，测试可直接构造输入。
   */

  const MM_TO_MIL = 39.3701;

  /** 默认经验阈值（与 M5 说明一致，单位 mm；内部按 mil 比较） */
  const DEFAULT_THRESHOLDS = {
    stepMil: 5,            // 走廊采样步长
    splitGapMm: 1.2,       // 参考层无地铜空缺判断裂的阈值
    dcdcMaxMm: 12,         // DCDC 输入/输出半回路地焊盘间距 WARN 阈值
    ldoMaxMm: 15,          // LDO 间距 WARN 阈值
    coverageWarnPct: 85,   // 覆盖率 WARN 阈值（低于此值）
    coverageErrPct: 50,    // 覆盖率 ERROR 阈值（低于此值）
    cutMarginMil: 6        // 异网割裂铜/孔对采样点的安全外扩
  };

  /** 明确的局限说明，随报告一起输出，避免把几何判断当成电磁仿真结论 */
  const LIMITATIONS = [
    '只测几何连续性与距离，不测阻抗、环路电感、实际电流路径与频率相关回流',
    '回流走廊为两焊盘直线采样，真实回流的绕行路径未建模',
    '1.2mm 空缺 / 12mm(DCDC) / 15mm(LDO) 为经验阈值，非器件手册值',
    '参考层铺铜以轮廓多边形 + 异网走线/过孔/插件孔割裂近似，实际填充以 EDA 铺铜重建结果为准',
    'A 仅表示数据足以确定（完整或断裂），不代表回流质量好；REVIEW/UNKNOWN 不算确认问题'
  ];

  const GROUND_PLANE_ROLE = /^(GROUND_PLANE|GND|INTERNAL_PLANE|INNER_GND|POWER_GROUND|PLANE)$/i;

  /** 判断是否为地网络（与面板 isGroundNet 口径保持同源一致） */
  function isGroundNetM5(net) {
    const s = String(net == null ? '' : net).trim().toLowerCase();
    if (!s) return false;
    if (/^(gnd|agnd|dgnd|pgnd|sgnd|fgnd|gnda|gndd|earth|pe|chassis|vss|vssa|vssd|vssio|地)$/.test(s)) return true;
    return /(^|[^a-z0-9])(gnd|vss|earth|地)([^a-z0-9]|$)/.test(s) ||
      /^(agnd|dgnd|pgnd|sgnd|fgnd)[0-9_-]/.test(s);
  }

  /** 地网分类（多地系统统计用，不自动判不同地名是错） */
  function groundDomainOf(net) {
    const s = String(net == null ? '' : net).trim().toLowerCase();
    if (/^agnd/.test(s)) return 'AGND';
    if (/^dgnd/.test(s)) return 'DGND';
    if (/^pgnd/.test(s)) return 'PGND';
    if (/^(gnd|vss|地|earth|pe|chassis)/.test(s) || isGroundNetM5(s)) return 'GND';
    return '';
  }

  function num(v, d = 0) {
    const n = Number(v);
    return Number.isFinite(n) ? Math.round(n * 100) / 100 : d;
  }

  /** 贡献值合并，避免 NaN 传播 */
  function toMil(mm, fallback) {
    const n = Number(mm);
    return Number.isFinite(n) && n > 0 ? n * MM_TO_MIL : fallback;
  }

  /**
   * 第 1 层：定参考层。
   * 只看走线层在叠层物理顺序中的相邻层；相邻层须有目标地网络实铺铜且层角色为地平面类。
   * 两侧都有地铜时按介质厚度选薄的一侧；等厚或厚度未知则不选，判无法判定——不猜。
   *
   * @param {object} o
   * @param {number} o.signalLayer  走线所在铜层 layerId（如 1/2/15）
   * @param {object} o.stackup      含 layers:[{layerId,kind,layerType,thickness,zIndex,...}]，
   *                                dielectric 层的 thickness 视为与相邻铜层的介质厚度
   * @param {Array}  o.groundCopper [{layer, net}] 有实铺铜的层与目标地网
   * @param {Array}  [o.groundNets] 目标地网络名；默认取 groundCopper 中所有地网
   * @returns {{status:'OK'|'UNKNOWN', ok:boolean, layer:number|null, hMil:number|null,
   *             net:string|null, reason:string, candidates:Array}}
   */
  function chooseReference(o) {
    const opt = o || {};
    const layers = (opt.stackup && opt.stackup.layers || []).slice()
      .sort((a, b) => (Number(a.zIndex) || 0) - (Number(b.zIndex) || 0));
    const copperIdx = layers.map((L, i) => ({ L, i })).filter(x => x.L && x.L.kind === 'copper');
    const pos = copperIdx.findIndex(x => Number(x.L.layerId) === Number(opt.signalLayer));
    const empty = { status: 'UNKNOWN', ok: false, layer: null, hMil: null, net: null, reason: '', candidates: [] };
    if (pos < 0) { empty.reason = '走线层不在叠层铜层中'; return empty; }

    const targetNets = (opt.groundNets && opt.groundNets.length ? opt.groundNets : [])
      .filter(isGroundNetM5);
    const copperOn = new Map();
    for (const g of (opt.groundCopper || [])) {
      if (!isGroundNetM5(g.net)) continue;
      if (!targetNets.length || targetNets.indexOf(g.net) >= 0) {
        const key = String(g.layer);
        if (!copperOn.has(key)) copperOn.set(key, g.net);
      }
    }
    // 槽厚：铜层与相邻铜层之间的介质总厚度（取中间 dielectric 层 thickness 之和）
    function dielectricBetween(iA, iB) {
      let h = 0, known = true, count = 0;
      for (let i = Math.min(iA, iB) + 1; i < Math.max(iA, iB); i++) {
        const L = layers[i];
        if (L && L.kind === 'dielectric') {
          const th = Number(L.thickness);
          if (Number.isFinite(th) && th > 0) h += th; else known = false;
          count++;
        }
      }
      return count > 0 && known ? h : null;
    }
    function isPlaneRole(L) {
      const role = String(L && (L.layerType || L.role || '')).trim();
      return GROUND_PLANE_ROLE.test(role) || /GND|GROUND|PLANE/i.test(String(L && L.layerName || ''));
    }

    // 相邻铜层（物理顺序上的前一/后一铜层）
    const neighbors = [];
    for (const delta of [-1, 1]) {
      const j = pos + delta;
      if (j < 0 || j >= copperIdx.length) continue;
      const nL = copperIdx[j].L, nIdx = copperIdx[j].i;
      const net = copperOn.get(String(nL.layerId)) || null;
      if (!net) continue;                    // 相邻层没有目标地网实铺铜
      if (!isPlaneRole(nL)) continue;        // 层角色非地平面类
      const hMil = dielectricBetween(copperIdx[pos].i, nIdx);
      neighbors.push({ layer: Number(nL.layerId), net, hMil, side: delta < 0 ? 'top' : 'bottom' });
    }
    const out = { ...empty, candidates: neighbors };
    if (!neighbors.length) { out.reason = '相邻层无目标地网实铺铜或层角色非地平面类'; return out; }
    const known = neighbors.filter(n => n.hMil != null);
    if (!known.length) { out.reason = '相邻地平面层介质厚度未知，无法判定'; return out; }

    // 两侧都有地铜：按介质厚度选薄的一侧；等厚则不选
    let pick = null;
    if (known.length === 1) {
      pick = known[0];
    } else {
      known.sort((a, b) => a.hMil - b.hMil);
      if (Math.abs(known[0].hMil - known[1].hMil) < 1e-6) {
        out.reason = '两侧地平面介质等厚，按不猜原则无法选定参考层';
        return out;
      }
      pick = known[0];
    }
    return {
      status: 'OK', ok: true, layer: pick.layer, hMil: num(pick.hMil, 2),
      net: pick.net, reason: pick.hMil != null ? '相邻层地铜，按较薄介质选定' : '唯一相邻地铜层',
      candidates: neighbors
    };
  }

  /**
   * 采样点是否落在某层地铜内，且未被异网割裂铜/孔覆盖。
   * 地铜形状支持 rects:[{x0,y0,x1,y1}] 或 polygon:[x0,y0,x1,y1,...]。
   * cuts 为异网走线/过孔/插件孔：{layer, x0,y0,x1,y1, net, width?}，仅同层异网才割裂。
   */
  function pointInGroundCopper(x, y, layer, groundCopper, cuts, cutMarginMil) {
    const margin = cutMarginMil != null ? Number(cutMarginMil) : DEFAULT_THRESHOLDS.cutMarginMil;
    const shapes = (groundCopper || []).filter(g => Number(g.layer) === Number(layer));
    let covered = false;
    for (const g of shapes) {
      if (g.rects && g.rects.length) {
        for (const r of g.rects) {
          if (x >= r.x0 && x <= r.x1 && y >= r.y0 && y <= r.y1) { covered = true; break; }
        }
      } else if (g.polygon && g.polygon.length >= 6) {
        if (pointInPolygon(x, y, g.polygon)) { covered = true; break; }
      }
      if (covered) break;
    }
    if (!covered) return false;
    for (const c of (cuts || [])) {
      if (Number(c.layer) !== Number(layer)) continue;
      if (isGroundNetM5(c.net)) continue;    // 同网铜不割裂
      const m = margin + (Number(c.width) || 0) / 2;
      if (x >= c.x0 - m && x <= c.x1 + m && y >= c.y0 - m && y <= c.y1 + m) return false;
    }
    return true;
  }

  /** 射线法：点是否在多边形内（polygon 为扁平 [x0,y0,x1,y1,...]） */
  function pointInPolygon(x, y, poly) {
    let inside = false;
    const n = Math.floor(poly.length / 2);
    for (let i = 0, j = n - 1; i < n; j = i++) {
      const xi = Number(poly[i * 2]), yi = Number(poly[i * 2 + 1]);
      const xj = Number(poly[j * 2]), yj = Number(poly[j * 2 + 1]);
      if (((yi > y) !== (yj > y)) && (x < (xj - xi) * (y - yi) / (yj - yi) + xi)) inside = !inside;
    }
    return inside;
  }

  /**
   * 第 2 层走廊采样原语：沿 p0→p1 以 stepMil 步长采样某层地铜，
   * 返回连续覆盖段与无地铜空缺段（含长度 mil 与中点坐标）。
   */
  function segmentCopperRuns(p0, p1, layer, groundCopper, cuts, opts) {
    const o = opts || {};
    const step = Math.max(1, Number(o.stepMil) || DEFAULT_THRESHOLDS.stepMil);
    const margin = o.cutMarginMil != null ? Number(o.cutMarginMil) : DEFAULT_THRESHOLDS.cutMarginMil;
    const dist = Math.hypot(p1.x - p0.x, p1.y - p0.y);
    const steps = Math.max(1, Math.ceil(dist / step));
    const samples = [];
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const x = p0.x + (p1.x - p0.x) * t, y = p0.y + (p1.y - p0.y) * t;
      samples.push({
        d: dist * t, x, y,
        covered: pointInGroundCopper(x, y, layer, groundCopper, cuts, margin)
      });
    }
    // 按连续相同覆盖状态的采样分组；段边界落在相邻两采样点中点，降低离散误差
    const runs = [], gaps = [];
    function record(startD, endD, covered) {
      const t = ((startD + endD) / 2) / (dist || 1);
      const rec = { covered, start: startD, end: endD, length: endD - startD,
        mid: { x: p0.x + (p1.x - p0.x) * t, y: p0.y + (p1.y - p0.y) * t } };
      (covered ? runs : gaps).push(rec);
    }
    let gStart = 0, gCov = samples[0].covered;
    for (let i = 1; i < samples.length; i++) {
      if (samples[i].covered === gCov) continue;
      const boundary = (samples[i - 1].d + samples[i].d) / 2;
      record(gStart, boundary, gCov);
      gStart = boundary; gCov = samples[i].covered;
    }
    record(gStart, dist, gCov);
    return { dist, step, samples: samples.length, runs, gaps };
  }

  /** 从一组焊盘中找与目标地网一致且距离锚点最近的一对地焊盘 */
  function nearestGroundPair(srcPads, dstPads, allowedNets) {
    let best = null;
    for (const a of (srcPads || [])) {
      if (!isGroundNetM5(a.net)) continue;
      if (allowedNets && allowedNets.length && allowedNets.indexOf(a.net) < 0) continue;
      for (const b of (dstPads || [])) {
        if (!isGroundNetM5(b.net)) continue;
        if (allowedNets && allowedNets.length && allowedNets.indexOf(b.net) < 0) continue;
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        if (!best || d < best.dist) best = { a, b, dist: d };
      }
    }
    return best;
  }

  /**
   * 第 3 层：电源模块回流走廊（主判断）。
   * 每个模块分输入半（Cin 地→IC 地）、输出半（IC 地→Cout 地），各取最近一对地焊盘。
   * @returns {{halves:Array, findings:Array}}
   */
  function checkReturnCorridors(o) {
    const opt = o || {};
    const th = { ...DEFAULT_THRESHOLDS, ...(opt.thresholds || {}) };
    const splitGapMil = toMil(th.splitGapMm, DEFAULT_THRESHOLDS.splitGapMm * MM_TO_MIL);
    const ref = opt.reference || { status: 'UNKNOWN', ok: false };
    const groundCopper = opt.groundCopper || [];
    const cuts = opt.cuts || [];
    const topLayer = opt.topLayer != null ? Number(opt.topLayer) : 1;
    const findings = [], halves = [];

    for (const m of (opt.modules || [])) {
      const type = String(m.type || 'DCDC').toUpperCase();
      const maxMm = type === 'LDO' ? th.ldoMaxMm : th.dcdcMaxMm;
      const maxMil = maxMm * MM_TO_MIL;
      const parts = [
        { key: 'input', label: '输入半', from: m.cinPads || [], to: m.icPads || [] },
        { key: 'output', label: '输出半', from: m.icPads || [], to: m.coutPads || [] }
      ];
      for (const part of parts) {
        const pair = nearestGroundPair(part.from, part.to, opt.groundNets);
        const base = { module: m.name || m.id || 'PWR', type, half: part.key, label: part.label };
        if (!pair) {
          halves.push({ ...base, certainty: 'C', severity: 'UNKNOWN', issue: 'NO_GND_PAIR',
            reason: '未找到成对的地焊盘（数据缺失，无法判定）' });
          findings.push({ ...base, code: 'RETURN_PATH_UNKNOWN', severity: 'UNKNOWN',
            message: base.module + base.label + '：缺少成对地焊盘，无法判定回流走廊' });
          continue;
        }
        const a = pair.a, b = pair.b;
        // 电容地网络与芯片地网络不一致
        if (a.net !== b.net) {
          halves.push({ ...base, certainty: 'A', severity: 'ERROR', issue: 'RETURN_PATH_BROKEN',
            a, b, distMil: num(pair.dist, 1), netA: a.net, netB: b.net });
          findings.push({ ...base, code: 'RETURN_PATH_BROKEN', severity: 'ERROR',
            a, b, distMil: num(pair.dist, 1), netA: a.net, netB: b.net,
            message: base.module + base.label + '：电容地网 ' + a.net + ' 与芯片地网 ' + b.net + ' 不一致，回流路径断开' });
          continue;
        }
        if (!ref.ok) {
          halves.push({ ...base, certainty: 'C', severity: 'UNKNOWN', issue: 'REF_UNKNOWN',
            a, b, distMil: num(pair.dist, 1), reason: ref.reason || '参考层无法确定' });
          findings.push({ ...base, code: 'RETURN_PATH_UNKNOWN', severity: 'UNKNOWN',
            message: base.module + base.label + '：参考层无法确定（' + (ref.reason || '数据不足') + '），按不猜原则不作结论' });
          continue;
        }
        const runs = segmentCopperRuns(a, b, ref.layer, groundCopper, cuts, {
          stepMil: th.stepMil, cutMarginMil: th.cutMarginMil
        });
        // 参考层出现 ≥1.2mm 无地铜空缺，且表层同位置也没地铜补上
        let split = null;
        for (const g of runs.gaps) {
          if (g.length < splitGapMil) continue;
          const topCovered = pointInGroundCopper(g.mid.x, g.mid.y, topLayer, groundCopper, cuts, th.cutMarginMil);
          if (!topCovered) { split = { ...g, topPatched: false }; break; }
        }
        if (split) {
          const sev = type === 'LDO' ? 'WARN' : 'ERROR';
          halves.push({ ...base, certainty: 'A', severity: sev, issue: 'RETURN_PATH_SPLIT',
            a, b, distMil: num(pair.dist, 1), gapMm: num(split.length / MM_TO_MIL, 2),
            gapMid: { x: num(split.mid.x, 1), y: num(split.mid.y, 1) } });
          findings.push({ ...base, code: 'RETURN_PATH_SPLIT', severity: sev,
            gapMm: num(split.length / MM_TO_MIL, 2), gapMid: { x: num(split.mid.x, 1), y: num(split.mid.y, 1) },
            message: base.module + base.label + '：参考层地铜存在 ' + num(split.length / MM_TO_MIL, 2) +
              'mm 无铜空缺且表层未补（中点 ' + num(split.mid.x, 0) + ',' + num(split.mid.y, 0) + '）' });
          continue;
        }
        if (pair.dist > maxMil) {
          halves.push({ ...base, certainty: 'B', severity: 'WARN', issue: 'LONG_GND_RETURN_LOOP',
            a, b, distMil: num(pair.dist, 1), distMm: num(pair.dist / MM_TO_MIL, 2), limitMm: maxMm });
          findings.push({ ...base, code: 'LONG_GND_RETURN_LOOP', severity: 'WARN',
            distMm: num(pair.dist / MM_TO_MIL, 2), limitMm: maxMm,
            message: base.module + base.label + '：地焊盘间距 ' + num(pair.dist / MM_TO_MIL, 2) +
              'mm 超过 ' + (type === 'LDO' ? 'LDO 15mm' : 'DCDC 12mm') + ' 经验阈值' });
          continue;
        }
        // 没断、不超长：确定完整（A 仅表示数据能确定，不等于回流质量好）
        const largestGap = runs.gaps.reduce((mx, g) => Math.max(mx, g.length), 0);
        halves.push({ ...base, certainty: 'A', severity: 'OK', issue: 'CONTINUOUS',
          a, b, distMil: num(pair.dist, 1), maxGapMm: num(largestGap / MM_TO_MIL, 2) });
      }
    }
    return { halves, findings };
  }

  /**
   * 第 4 层 A/B/C 风险裁决：
   *   任一半确定断裂（ERROR）→ 整体 A（断）；一半无法判（C）→ 整体 C；其余 B。
   *   再映射四态 PASS/REVIEW/WARN/FAIL；REVIEW/UNKNOWN 不算确认问题。
   */
  function returnRiskVerdict(halves) {
    const list = halves || [];
    if (!list.length) return { risk: 'C', state: 'UNKNOWN', confirmedIssue: false,
      summary: '无电源模块回流走廊数据，无法判定' };
    const broken = list.some(h => h.severity === 'ERROR');
    const unknown = list.some(h => h.certainty === 'C');
    const warn = list.some(h => h.severity === 'WARN');
    let risk, state;
    if (broken) { risk = 'A'; state = 'FAIL'; }
    else if (unknown) { risk = 'C'; state = 'UNKNOWN'; }
    else if (warn) { risk = 'B'; state = 'WARN'; }
    else { risk = 'B'; state = 'PASS'; }
    const summary = state === 'FAIL' ? '存在确定断裂的回流走廊' :
      state === 'UNKNOWN' ? '数据缺失或部分无法确定，需人工复核' :
      state === 'WARN' ? '回流走廊连续但存在潜在风险' : '回流走廊几何连续（不代表阻抗/电感达标）';
    return { risk, state, confirmedIssue: state === 'FAIL', summary,
      counts: { total: list.length, ok: list.filter(h => h.severity === 'OK').length,
        warn: list.filter(h => h.severity === 'WARN').length,
        error: list.filter(h => h.severity === 'ERROR').length,
        unknown: list.filter(h => h.severity === 'UNKNOWN').length } };
  }

  /**
   * 覆盖率与跨分割检查（第 3 层补充）：
   *   IC / 电感 / 走线下方参考层地铜覆盖率低于阈值；信号线跨参考层槽、
   *   开关节点跨分割、跨地域；多地系统查分类与桥接元件，不自动判不同地名是错。
   */
  function checkCoverageAndSplits(o) {
    const opt = o || {};
    const th = { ...DEFAULT_THRESHOLDS, ...(opt.thresholds || {}) };
    const ref = opt.reference || { status: 'UNKNOWN', ok: false };
    const groundCopper = opt.groundCopper || [], cuts = opt.cuts || [];
    const findings = [];
    const coverage = [];
    const margin = th.cutMarginMil;

    function coverageOf(box, layer) {
      const step = Math.max(8, th.stepMil * 2);
      let total = 0, hit = 0;
      for (let x = box.x0 + step / 2; x <= box.x1; x += step) {
        for (let y = box.y0 + step / 2; y <= box.y1; y += step) {
          total++;
          if (pointInGroundCopper(x, y, layer, groundCopper, cuts, margin)) hit++;
        }
      }
      return total ? (hit / total) * 100 : 0;
    }

    if (ref.ok) {
      for (const item of (opt.coverageBoxes || [])) {
        const pct = coverageOf(item.box, ref.layer);
        let severity = 'OK';
        if (pct < th.coverageErrPct) severity = 'ERROR';
        else if (pct < th.coverageWarnPct) severity = 'WARN';
        coverage.push({ name: item.name || '区域', pct: num(pct, 1), severity });
        if (severity !== 'OK') findings.push({
          code: 'REF_COVERAGE_LOW', severity,
          message: (item.name || '区域') + '：参考层(第 ' + ref.layer + ' 层)地铜覆盖率 ' +
            num(pct, 1) + '%（阈值 ' + th.coverageWarnPct + '% WARN / ' + th.coverageErrPct + '% ERROR）'
        });
      }
    }

    // 信号线 / 开关节点跨参考层槽：沿线采样参考层，若出现 ≥1.2mm 无地铜空缺
    const splitGapMil = toMil(th.splitGapMm, DEFAULT_THRESHOLDS.splitGapMm * MM_TO_MIL);
    for (const tr of (opt.traces || [])) {
      if (!ref.ok || Number(tr.layer) !== Number(opt.signalLayer)) continue;
      if (isGroundNetM5(tr.net)) continue;
      const a = { x: tr.x1, y: tr.y1 }, b = { x: tr.x2, y: tr.y2 };
      const runs = segmentCopperRuns(a, b, ref.layer, groundCopper, cuts, {
        stepMil: th.stepMil, cutMarginMil: th.cutMarginMil
      });
      const big = runs.gaps.filter(g => g.length >= splitGapMil);
      if (!big.length) continue;
      const isSw = !!tr.swNet || /^(SW|LX|PH|BOOST|SWITCH)/i.test(String(tr.net || ''));
      const code = isSw ? 'SW_NODE_SPLIT_CROSSING' : 'REF_PLANE_SLOT_CROSSING';
      findings.push({ code, severity: isSw ? 'ERROR' : 'WARN', net: tr.net,
        gapMm: num(Math.max(...big.map(g => g.length)) / MM_TO_MIL, 2),
        message: (isSw ? '开关节点 ' : '信号线 ') + tr.net + ' 跨参考层地铜槽，最大空缺 ' +
          num(Math.max(...big.map(g => g.length)) / MM_TO_MIL, 2) + 'mm' });
    }

    // 多地系统分类与桥接元件：只统计提示，不自动判不同地名是错
    const domains = {};
    for (const n of (opt.groundNets || [])) {
      const d = groundDomainOf(n);
      if (d) (domains[d] = domains[d] || []).push(n);
    }
    const domainNames = Object.keys(domains);
    if (domainNames.length > 1) {
      findings.push({ code: 'MULTI_GROUND_DOMAIN', severity: 'REVIEW',
        domains: domainNames, bridges: (opt.bridges || []).slice(),
        message: '多地系统 ' + domainNames.join('/') + '（桥接元件 ' + (opt.bridges || []).join('、') +
          ' 或隔离意图需人工确认，不自动判不同地名为错）' });
      if (!(opt.bridges || []).length) {
        findings.push({ code: 'CROSS_GROUND_DOMAIN', severity: 'REVIEW',
          message: '存在 ' + domainNames.join('/') + ' 多地网络，未发现桥接元件，需核对跨地域回流' });
      }
    }
    return { coverage, findings };
  }

  /**
   * 顶层入口：串起四层判断，输出结构化结论（含明确局限）。
   * 输入坐标统一为 mil；阈值以 mm 给出（见 DEFAULT_THRESHOLDS）。
   */
  function auditReturnPaths(input) {
    const inp = input || {};
    const th = { ...DEFAULT_THRESHOLDS, ...(inp.thresholds || {}) };
    const groundNets = (inp.groundNets || []).filter(isGroundNetM5);
    const ref = chooseReference({
      signalLayer: inp.signalLayer != null ? inp.signalLayer : 1,
      stackup: inp.stackup, groundCopper: inp.groundCopper, groundNets
    });
    const corridors = checkReturnCorridors({
      modules: inp.modules, reference: ref, groundCopper: inp.groundCopper,
      cuts: inp.cuts, groundNets, topLayer: inp.topLayer != null ? inp.topLayer : 1, thresholds: th
    });
    const cs = checkCoverageAndSplits({
      reference: ref, groundCopper: inp.groundCopper, cuts: inp.cuts,
      coverageBoxes: inp.coverageBoxes, traces: inp.traces,
      signalLayer: inp.signalLayer != null ? inp.signalLayer : 1,
      groundNets, bridges: inp.bridges, thresholds: th
    });
    const verdict = returnRiskVerdict(corridors.halves);
    const findings = corridors.findings.concat(cs.findings);
    const severityRank = { ERROR: 3, WARN: 2, REVIEW: 1, UNKNOWN: 0, OK: 0 };
    const worst = findings.reduce((m, f) => Math.max(m, severityRank[f.severity] || 0), 0);
    const state = verdict.state === 'FAIL' || worst >= 3 ? 'FAIL' :
      verdict.state === 'UNKNOWN' ? 'UNKNOWN' :
      verdict.state === 'WARN' || worst >= 2 ? 'WARN' :
      verdict.state === 'PASS' ? 'PASS' : 'REVIEW';
    return {
      reference: ref, corridors, coverage: cs.coverage, findings,
      verdict: { ...verdict, state, confirmedIssue: state === 'FAIL' },
      limitations: LIMITATIONS.slice(),
      thresholds: th
    };
  }
  // <<RETURN_PATH_END>>

  /**
   * 四向半宽。丝印只在一侧时不能对称撑大 —— 否则元件另一侧会虚假冲突，
   * 优化器为了"躲开不存在的重叠"会把整板拉开。
   */
  function boxOf(c) {
    var l = c.hwL == null ? c.hw : c.hwL;
    var r = c.hwR == null ? c.hw : c.hwR;
    var b = c.hhB == null ? c.hh : c.hhB;
    var t = c.hhT == null ? c.hh : c.hhT;
    return { x0: c.x - l, x1: c.x + r, y0: c.y - b, y1: c.y + t };
  }

  /** 两个元件是否重叠（含最小间距），AABB 判据 */
  function overlaps(a, b, gap) {
    var g = gap == null ? MIN_GAP : gap;
    var A = boxOf(a), B = boxOf(b);
    return A.x0 < B.x1 + g && B.x0 < A.x1 + g && A.y0 < B.y1 + g && B.y0 < A.y1 + g;
  }

  /** 重叠面积：平方增长，轻微挤压也有明确惩罚 */
  function overlapAreaOf(comps, gap) {
    var g = gap == null ? MIN_GAP : gap;
    var area = 0;
    for (var i = 0; i < comps.length; i++) {
      for (var j = i + 1; j < comps.length; j++) {
        var A = boxOf(comps[i]), B = boxOf(comps[j]);
        var ox = Math.min(A.x1, B.x1) + g - Math.max(A.x0, B.x0);
        var oy = Math.min(A.y1, B.y1) + g - Math.max(A.y0, B.y0);
        if (ox > 0 && oy > 0) area += ox * oy;
      }
    }
    return area;
  }

  /** 布局合法性：元件/丝印占位两两不重叠，且不出板框 */
  function placementIssues(comps, bbox, gap) {
    var g = gap == null ? MIN_GAP : gap;
    var issues = [];
    for (var i = 0; i < comps.length; i++) {
      if (outOfBoardOf([comps[i]], bbox) > 0.01) issues.push({ type: "OUT_OF_BOARD", id: comps[i].id });
      for (var j = i + 1; j < comps.length; j++) {
        if (overlaps(comps[i], comps[j], g)) issues.push({ type: "OVERLAP", a: comps[i].id, b: comps[j].id });
      }
    }
    return issues;
  }

  /** 重叠修复：沿最小平移轴把可动件推开，锁定件不动；返回剩余问题 */
  function repairPlacement(comps, bbox, gap, maxRounds) {
    var g = gap == null ? MIN_GAP : gap;
    var rounds = Math.max(1, Math.min(60, Number(maxRounds) > 0 ? Number(maxRounds) : 30));
    function clamp(c, x, y) {
      if (!bbox) return { x: x, y: y };
      var m = bbox.margin == null ? 15 : bbox.margin;
      var b = boxOf(c);
      var dx = x - c.x, dy = y - c.y;
      var l = b.x0 + dx, r = b.x1 + dx, d = b.y0 + dy, u = b.y1 + dy;
      if (l < bbox.x0 + m) dx += bbox.x0 + m - l;
      if (r > bbox.x1 - m) dx -= r - (bbox.x1 - m);
      if (d < bbox.y0 + m) dy += bbox.y0 + m - d;
      if (u > bbox.y1 - m) dy -= u - (bbox.y1 - m);
      return { x: c.x + dx, y: c.y + dy };
    }
    for (var round = 0; round < rounds; round++) {
      var issues = placementIssues(comps, bbox, g);
      var overlapsLeft = issues.filter(function (x) { return x.type === "OVERLAP"; });
      if (!overlapsLeft.length) break;
      for (var k = 0; k < overlapsLeft.length; k++) {
        var a = null, b = null;
        for (var i = 0; i < comps.length; i++) {
          if (comps[i].id === overlapsLeft[k].a) a = comps[i];
          if (comps[i].id === overlapsLeft[k].b) b = comps[i];
        }
        if (!a || !b) continue;
        var A = boxOf(a), B = boxOf(b);
        var ox = Math.min(A.x1, B.x1) + g - Math.max(A.x0, B.x0);
        var oy = Math.min(A.y1, B.y1) + g - Math.max(A.y0, B.y0);
        if (ox <= 0 || oy <= 0) continue;
        var ma = !a.locked && !a.virtual, mb = !b.locked && !b.virtual;
        if (!ma && !mb) continue;
        var share = ma && mb ? 0.5 : 1;
        var sx = 0, sy = 0;
        if (ox <= oy) sx = (A.x + A.x > B.x + B.x ? 1 : -1) * ox * share;
        else sy = (A.y + A.y > B.y + B.y ? 1 : -1) * oy * share;
        if (ma) { var pa = clamp(a, a.x + sx, a.y + sy); a.x = pa.x; a.y = pa.y; }
        if (mb) { var pb = clamp(b, b.x - sx, b.y - sy); b.x = pb.x; b.y = pb.y; }
      }
    }
    return placementIssues(comps, bbox, g);
  }

  /** 布线前的 DRC 只看摆放/铜皮类问题；未布通属于布线阶段，放行 */
  function placementDrcBad(drc) {
    if (!drc || drc.state === "error") return false;
    var bad = 0;
    var groups = (drc.groups || []);
    for (var i = 0; i < groups.length; i++) {
      if (/clearance|physical|panel|creepage|silk|overlap/i.test(groups[i].name || "")) bad += Number(groups[i].count) || 0;
    }
    if (!groups.length) {
      for (var k in (drc.counts || {})) if (/clearance|physical|panel|creepage|silk|overlap/i.test(k)) bad += Number(drc.counts[k]) || 0;
    }
    return bad > 0;
  }

  function outOfBoardOf(comps, bbox) {
    if (!bbox) return 0;
    var m = bbox.margin == null ? 15 : bbox.margin;
    var l = bbox.x0 + m, r = bbox.x1 - m, d = bbox.y0 + m, u = bbox.y1 - m;
    var out = 0;
    for (var i = 0; i < comps.length; i++) {
      var b = boxOf(comps[i]);
      if (b.x0 < l) out += l - b.x0;
      if (b.x1 > r) out += b.x1 - r;
      if (b.y0 < d) out += d - b.y0;
      if (b.y1 > u) out += b.y1 - u;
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
  function costOf(comps, nets, bbox, gap) {
    var wl = wirelengthOf(comps, nets);
    var area = overlapAreaOf(comps, gap);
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

    // 位移惩罚：布局求解以「少动、就近」为先，避免把整板洗乱
    var disp = 0;
    for (var di = 0; di < comps.length; di++) {
      var dc = comps[di];
      if (dc.ox == null || dc.oy == null) continue;
      disp += Math.sqrt((dc.x - dc.ox) * (dc.x - dc.ox) + (dc.y - dc.oy) * (dc.y - dc.oy));
    }

    return {
      total: wl + 0.06 * area + 30 * out + 20 * drift + 0.6 * disp,
      wl: wl,
      overlap: area,
      out: out,
      drift: drift,
      disp: disp
    };
  }

  /** 夹进板框并按网格吸附 */
  function clampInto(comp, bbox) {
    if (!bbox) return;
    var m = bbox.margin == null ? 15 : bbox.margin;
    var l = bbox.x0 + m, r = bbox.x1 - m, d = bbox.y0 + m, u = bbox.y1 - m;
    var b = boxOf(comp);
    if (b.x0 < l) comp.x += l - b.x0;
    if (b.x1 > r) comp.x -= b.x1 - r;
    if (b.y0 < d) comp.y += d - b.y0;
    if (b.y1 > u) comp.y -= b.y1 - u;
    // 比可用区还大的元件只能居中
    if (b.x1 - b.x0 > r - l) comp.x = (bbox.x0 + bbox.x1) / 2;
    if (b.y1 - b.y0 > u - d) comp.y = (bbox.y0 + bbox.y1) / 2;

    comp.x = Math.round(comp.x / GRID) * GRID;
    comp.y = Math.round(comp.y / GRID) * GRID;
  }

  function collides(comp, comps, selfIndex, gap) {
    var g = gap == null ? MIN_GAP : gap;
    for (var i = 0; i < comps.length; i++) {
      if (i === selfIndex) continue;
      if (overlaps(comp, comps[i], g)) return true;
    }
    return false;
  }

  /**
   * 模拟退火：任何会造成重叠的移动直接拒绝
   * 这样输出不会"挤成一坨"，这是硬约束不是罚分
   */
  function anneal(opts) {
    var maxShift = opts.maxShift == null ? 120 : opts.maxShift;
    var gap = opts.gap == null ? MIN_GAP : opts.gap;
    var comps = opts.comps.map(function (c) {
      return {
        id: c.id,
        x: c.x,
        y: c.y,
        hw: c.hw,
        hh: c.hh,
        hwL: c.hwL,
        hwR: c.hwR,
        hhB: c.hhB,
        hhT: c.hhT,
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

    var cur = costOf(comps, nets, bbox, gap).total;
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

      if (collides(c, comps, idx, gap)) {
        c.x = ox;
        c.y = oy;
        rejected++;
        continue;
      }

      var nx = costOf(comps, nets, bbox, gap).total;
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
   * 1) 锁定件先占位 2) 逐个夹进板框 3) 冲突则螺旋外推 / 沿分离轴推开
   * 4) 推不开就**原地不动**，绝不把元件堆到别人身上
   *
   * 返回的 positions 只含"确实要动且不冲突"的元件；
   * frozen 的（原来就在这、或解不开的）不返回，调用方应保持其原位。
   */
  function legalize(positions, comps, bbox, gap) {
    var g = gap == null ? MIN_GAP : gap;
    var byId = {};
    var i;
    for (i = 0; i < comps.length; i++) {
      byId[comps[i].id] = {
        id: comps[i].id,
        x: comps[i].x,
        y: comps[i].y,
        hw: comps[i].hw,
        hh: comps[i].hh,
        hwL: comps[i].hwL,
        hwR: comps[i].hwR,
        hhB: comps[i].hhB,
        hhT: comps[i].hhT,
        locked: comps[i].locked
      };
    }

    var placed = [];
    var unresolved = [];
    var given = {};
    for (i = 0; i < positions.length; i++) given[positions[i].id] = true;

    // 锁定件 + 本次没给坐标的元件都当固定障碍，且不进入返回值（免得被误移）
    for (i = 0; i < comps.length; i++) {
      if (comps[i].locked || !given[comps[i].id]) {
        byId[comps[i].id].frozen = true;
        placed.push(byId[comps[i].id]);
      }
    }

    for (i = 0; i < positions.length; i++) {
      var p = positions[i];
      var c = byId[p.id];
      if (!c || c.locked) continue;

      var cand = {
        id: c.id, x: p.x, y: p.y,
        hw: c.hw, hh: c.hh,
        hwL: c.hwL, hwR: c.hwR, hhB: c.hhB, hhT: c.hhT
      };
      clampInto(cand, bbox);

      if (!collides(cand, placed, -1, g)) { placed.push(cand); continue; }

      var found = spiralFree(cand, placed, bbox, g);
      if (!found) {
        // pushOut 是就地修改，失败时必须还原，否则会把焊盘推到别人身上
        var bx = cand.x, by = cand.y;
        found = pushOut(cand, placed, bbox, g);
        if (!found) { cand.x = bx; cand.y = by; }
      }

      if (found) {
        placed.push(found);
      } else {
        // 解不开：保持原位当障碍，不写进返回值
        unresolved.push(c.id);
        var stay = byId[c.id];
        stay.frozen = true;
        placed.push(stay);
      }
    }

    // 终检：万一还有内部重叠（浮点/网格吸附），把后来者剔除，保证输出干净
    for (i = 1; i < placed.length; i++) {
      var cur = placed[i];
      if (cur.frozen) continue;
      for (var j = 0; j < i; j++) {
        if (overlaps(cur, placed[j], g)) {
          cur.frozen = true;
          unresolved.push(cur.id);
          break;
        }
      }
    }

    var out = [];
    for (i = 0; i < placed.length; i++) {
      if (placed[i].frozen) continue;
      out.push({ id: placed[i].id, x: placed[i].x, y: placed[i].y });
    }
    return { positions: out, unresolved: unresolved };
  }

  /** 螺旋外推找最近的不冲突位置（固定小步长，避免跳过近处空当） */
  function spiralFree(comp, placed, bbox, gap) {
    var g = gap == null ? MIN_GAP : gap;
    var step = 25;
    for (var ring = 1; ring <= 80; ring++) {
      for (var a = 0; a < 16; a++) {
        var ang = (a / 16) * Math.PI * 2;
        var cand = {
          id: comp.id,
          x: comp.x + Math.cos(ang) * step * ring,
          y: comp.y + Math.sin(ang) * step * ring,
          hw: comp.hw,
          hh: comp.hh,
          hwL: comp.hwL,
          hwR: comp.hwR,
          hhB: comp.hhB,
          hhT: comp.hhT
        };
        clampInto(cand, bbox);
        if (!collides(cand, placed, -1, g)) return cand;
      }
    }
    return null;
  }

  /**
   * 沿分离轴把元件推离障碍。密集区里环形搜索常常找不到空位，
   * 这条兜底专门处理"本来就压在一起"的情况。
   * 返回 null 表示推不开（板太小或四面被围死）。
   */
  function pushOut(comp, placed, bbox, gap) {
    var g = gap == null ? MIN_GAP : gap;
    for (var iter = 0; iter < 80; iter++) {
      var hit = null, bestOv = 1e9;
      var A = boxOf(comp);
      for (var i = 0; i < placed.length; i++) {
        var B = boxOf(placed[i]);
        var ox = Math.min(A.x1, B.x1) + g - Math.max(A.x0, B.x0);
        var oy = Math.min(A.y1, B.y1) + g - Math.max(A.y0, B.y0);
        if (ox <= 0 || oy <= 0) continue;
        var ov = Math.min(ox, oy);
        if (ov < bestOv) { bestOv = ov; hit = { b: placed[i], ox: ox, oy: oy }; }
      }
      if (!hit) return comp;

      var px = comp.x, py = comp.y, dir;
      if (hit.ox <= hit.oy) {
        dir = comp.x === hit.b.x ? 1 : comp.x < hit.b.x ? -1 : 1;
        comp.x += dir * (hit.ox + 1);
      } else {
        dir = comp.y === hit.b.y ? 1 : comp.y < hit.b.y ? -1 : 1;
        comp.y += dir * (hit.oy + 1);
      }
      clampInto(comp, bbox);

      // 被板边夹住就反向再推一次，否则会在这里空转
      if (Math.abs(comp.x - px) < 0.5 && Math.abs(comp.y - py) < 0.5) {
        if (hit.ox <= hit.oy) comp.x -= dir * 2 * (hit.ox + 1);
        else comp.y -= dir * 2 * (hit.oy + 1);
        clampInto(comp, bbox);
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

  function holeExtent(hole) {
    if (!hole || hole.length < 3) return null;
    var w = Number(hole[1]) || 0, h = Number(hole[2]) || 0;
    if (w <= 0 || h <= 0) return null;
    return { w: w, h: h };
  }
  /**
   * 焊盘外形 → 旋转后半宽/半高。
   * 关键：OVAL 焊盘的 getState_Pad() 第二项可能是孔径(mm)，而非焊盘宽度(mil)；
   * 插件孔的真正尺寸在 getState_Hole()（如 SLOT 27.6×59.1 mil）。若只看 Pad 会把
   * 27.6mil 宽的固定脚误算成 0.55mil，导致走线直接压到孔上、器件重叠。
   * 这里同时考虑外形与孔，取两者包络，并对 OVAL 小孔径做符号修正。
   */
  function padExtent(padShape, rotationDeg, hole) {
    var w = 0, h = 0;
    if (padShape && padShape.length >= 3) {
      var t = String(padShape[0] || "").toUpperCase();
      w = Number(padShape[1]) || 0;
      h = Number(padShape[2]) || 0;
      // OVAL 且宽是孔径量级(<2mil)：这是插件孔，宽高以 Hole 为准
      if (t === "OVAL" && w > 0 && w < 2) { w = 0; h = 0; }
    }
    var he = holeExtent(hole);
    if (he) { w = Math.max(w, he.w); h = Math.max(h, he.h); }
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

  // ---------------------------------------------------------------------------
  // 丝印占位：只按焊盘算间距会把位号丝印压在一起，必须把丝印也算进占地
  // ---------------------------------------------------------------------------
  var SILK_FONT = 40;     // 1.0mm ≈ 39.4mil，嘉立创常用丝印字高（0.8mm 偏小会压字）
  var SILK_MAX_EXT = 120; // 相对元件原点的单侧外扩上限，防止孤立文字把占位撑爆
  var SILK_GAP = 10;      // 丝印之间额外留的安全间距（mil），0 时只剩元件最小间距

  /**
   * 读 PCB 丝印文字（位号/值）。不同版本 getter 命名不一致，逐个试探；
   * 全都没有就返回空数组，由 applySilkFactor 回退到"按位号长度估算"。
   */
  /**
   * 读 PCB 上的位号文字。
   *
   * 关键：位号**不是** pcb_PrimitiveString（那是自由文本），而是挂在器件下的
   * pcb_PrimitiveAttribute，key 为 "Designator"。它带 x/y/alignMode/fontSize，
   * 所以既能算占位，也能真的移动或隐藏（见 applyDesignatorPlan / hideDesignators）。
   */
  async function readSilkTexts() {
    var out = [];
    var api = null;
    try { api = eda.pcb_PrimitiveAttribute; } catch (e) { return out; }
    if (!api || !api.getAll) return out;

    var list = [];
    try { list = (await api.getAll()) || []; } catch (e) { return out; }

    for (var i = 0; i < list.length; i++) {
      var a = list[i];
      if (!a) continue;

      var key = "";
      try { key = String(a.getState_Key ? a.getState_Key() : ""); } catch (e1) {}
      // 位号是 Designator；其它可见属性（Name/型号等）也是丝印文字，当障碍处理
      var isDes = !key || /^(designator|位号)$/i.test(key);

      var vis = true;
      try { vis = a.getState_ValueVisible ? !!a.getState_ValueVisible() : true; } catch (e2) {}
      if (!vis) continue;

      var txt = "";
      try { txt = String(a.getState_Value ? a.getState_Value() : ""); } catch (e3) {}
      if (!txt) continue;

      var layer = null;
      try { layer = a.getState_Layer ? Number(a.getState_Layer()) : null; } catch (e4) {}
      // 3 = 顶层丝印，4 = 底层丝印
      if (layer != null && layer !== 3 && layer !== 4) continue;

      var x = 0, y = 0, fs = 0, rot = 0, align = 5;
      try { x = Number(a.getState_X()) || 0; } catch (e5) {}
      try { y = Number(a.getState_Y()) || 0; } catch (e6) {}
      try { fs = Number(a.getState_FontSize()) || 0; } catch (e7) {}
      if (!(fs > 0)) fs = SILK_FONT;
      try { rot = Number(a.getState_Rotation ? a.getState_Rotation() : 0) || 0; } catch (e8) {}
      try { align = Number(a.getState_AlignMode ? a.getState_AlignMode() : 5) || 5; } catch (e9) {}

      // 字宽 ≈ 0.68 字高 + 少量边距，行高 1.2 字高；旋转后取轴对齐包络
      var w = txt.length * fs * 0.68 + fs * 0.25;
      var h = fs * 1.2;
      var rad = (((rot % 180) + 180) % 180) * Math.PI / 180;
      var mark = {
        id: a.getState_PrimitiveId ? a.getState_PrimitiveId() : null,
        text: txt,
        isDes: isDes,
        layer: layer,
        fs: fs,
        rot: rot,
        align: align,
        x: x,
        y: y,
        hw: (Math.abs(w * Math.cos(rad)) + Math.abs(h * Math.sin(rad))) / 2,
        hh: (Math.abs(w * Math.sin(rad)) + Math.abs(h * Math.cos(rad))) / 2
      };
      var ctr = textCenterFromAnchor(mark);
      mark.cx = ctr.x;
      mark.cy = ctr.y;
      out.push(mark);
    }
    return out;
  }

  /**
   * 文本锚点 → 外框中心。alignMode 1~9：先左右（左中右），再上下（上中下）。
   * y 轴向上，所以 TOP 的框在锚点下方。
   */
  function textCenterFromAnchor(mark) {
    var a = Number(mark.align) || 5;
    if (a < 1 || a > 9) a = 5;
    // 枚举是"列优先"：1 左中右的上，2 左中右的中，3 左中右的下……
    var col = Math.floor((a - 1) / 3); // 0 左 / 1 中 / 2 右
    var row = (a - 1) % 3;             // 0 上 / 1 中 / 2 下
    var dx = col === 0 ? mark.hw : col === 2 ? -mark.hw : 0;
    var dy = row === 0 ? -mark.hh : row === 2 ? mark.hh : 0;
    return { x: mark.x + dx, y: mark.y + dy };
  }

  /** 矩形工具：位号排布要算大量 AABB，独立出来免得和四向 boxOf 混用 */
  function rectOf(x, y, hw, hh) {
    return { x0: x - hw, x1: x + hw, y0: y - hh, y1: y + hh };
  }
  function rectHit(a, b, gap) {
    var g = gap || 0;
    return a.x0 < b.x1 + g && a.x1 + g > b.x0 && a.y0 < b.y1 + g && a.y1 + g > b.y0;
  }
  function rectInBoard(r, bbox, edge) {
    if (!bbox) return true;
    var m = edge == null ? (bbox.margin == null ? 15 : bbox.margin) : edge;
    return r.x0 >= bbox.x0 + m && r.x1 <= bbox.x1 - m && r.y0 >= bbox.y0 + m && r.y1 <= bbox.y1 - m;
  }

  /** 位号与文字内容是否匹配：整串相等，或按分隔符切开后含该位号（避免 R1 误配 R10） */
  function silkMatches(designator, text) {
    var d = String(designator || "").trim().toUpperCase();
    var t = String(text || "").trim().toUpperCase();
    if (!d || !t) return false;
    if (d === t) return true;
    var tokens = t.split(/[\s=:_,;|/\\()\[\]]+/);
    for (var i = 0; i < tokens.length; i++) if (tokens[i] === d) return true;
    return false;
  }

  /**
   * 把丝印归属到元件，记录"含丝印"的四向占地。
   * 四向而不是对称：位号只放在元件下方时，上方不该被凭空占用。
   * 幂等：焊盘尺寸只存一次，重复调用不会越滚越大。
   */
  function markSilk(comps, marks) {
    var i, k;
    var info = { marks: (marks || []).length, owned: 0, estimated: 0, unowned: [] };

    for (i = 0; i < comps.length; i++) {
      var c0 = comps[i];
      if (c0.padL == null) {
        c0.padL = c0.hwL == null ? c0.hw : c0.hwL;
        c0.padR = c0.hwR == null ? c0.hw : c0.hwR;
        c0.padB = c0.hhB == null ? c0.hh : c0.hhB;
        c0.padT = c0.hhT == null ? c0.hh : c0.hhT;
      }
      c0.silkL = 0; c0.silkR = 0; c0.silkB = 0; c0.silkT = 0;
      c0.silkText = null;
      c0.silkId = null;
      c0.silkMark = null;
    }

    for (k = 0; k < (marks || []).length; k++) {
      var m = marks[k];
      if (!m) continue;
      var owner = null;
      for (i = 0; i < comps.length; i++) {
        if (silkMatches(comps[i].designator, m.text)) { owner = comps[i]; break; }
      }
      if (!owner) {
        // 内容认不出位号时，归给 200mil 内最近的元件；再远就是板级注释，单独当障碍
        var best = 1e9;
        for (i = 0; i < comps.length; i++) {
          var dx0 = m.x - comps[i].x, dy0 = m.y - comps[i].y;
          var d = Math.sqrt(dx0 * dx0 + dy0 * dy0);
          if (d < best && d < 200) { best = d; owner = comps[i]; }
        }
      }
      if (!owner) { info.unowned.push(m); continue; }

      // 文字外框相对元件原点的四向距离；负值说明在另一侧，忽略该侧
      var mx = m.cx == null ? m.x : m.cx;
      var my = m.cy == null ? m.y : m.cy;
      var sL = owner.x - (mx - m.hw);
      var sR = (mx + m.hw) - owner.x;
      var sB = owner.y - (my - m.hh);
      var sT = (my + m.hh) - owner.y;
      sL = Math.min(Math.max(sL, 0), owner.padL + SILK_MAX_EXT);
      sR = Math.min(Math.max(sR, 0), owner.padR + SILK_MAX_EXT);
      sB = Math.min(Math.max(sB, 0), owner.padB + SILK_MAX_EXT);
      sT = Math.min(Math.max(sT, 0), owner.padT + SILK_MAX_EXT);
      if (sL > owner.silkL) owner.silkL = sL;
      if (sR > owner.silkR) owner.silkR = sR;
      if (sB > owner.silkB) owner.silkB = sB;
      if (sT > owner.silkT) owner.silkT = sT;
      if (!owner.silkText) {
        owner.silkText = m.text;
        owner.silkId = m.id;
        owner.silkMark = m;
      }
      info.owned++;
    }

    for (i = 0; i < comps.length; i++) {
      var c = comps[i];
      if (c.silkL > 0 || c.silkR > 0) continue;
      // 没读到真实文字：按位号长度估一个最小书写空间（字宽 0.72 字高）
      var est = (String(c.designator).length * SILK_FONT * 0.72) / 2;
      var w = Math.min(est, c.padL + 48);
      c.silkL = Math.max(w, c.padL);
      c.silkR = Math.max(w, c.padR);
      c.silkB = Math.max(SILK_FONT * 0.65, c.padB);
      c.silkT = Math.max(SILK_FONT * 0.65, c.padT);
      info.estimated++;
    }
    return info;
  }

  /**
   * 未归属的文字（板级注释、没有位号的丝印）不能直接丢掉 ——
   * 它们照样占地方，做成不可移动的障碍件，布局时绕开。
   */
  function buildSilkObstacles(unowned) {
    var out = [];
    for (var i = 0; i < (unowned || []).length; i++) {
      var m = unowned[i];
      if (!m) continue;
      out.push({
        id: "silk_" + i,
        designator: "",
        silkText: m.text,
        virtual: true,
        locked: true,
        anchorR: null,
        x: m.x, y: m.y,
        hw: m.hw, hh: m.hh,
        hwL: m.hw, hwR: m.hw, hhB: m.hh, hhT: m.hh,
        padL: m.hw, padR: m.hw, padB: m.hh, padT: m.hh,
        silkL: m.hw, silkR: m.hw, silkB: m.hh, silkT: m.hh
      });
    }
    return out;
  }

  /** 给元件挂上自己的位号图元（按位号内容匹配），返回挂上的数量 */
  function attachMarks(comps, marks) {
    var n = 0;
    for (var i = 0; i < comps.length; i++) {
      var c = comps[i];
      c.silkId = null;
      c.silkMark = null;
      c.silkText = null;
      if (c.virtual) continue;
      for (var k = 0; k < (marks || []).length; k++) {
        var m = marks[k];
        if (m && m.id && silkMatches(c.designator, m.text)) {
          c.silkId = m.id;
          c.silkMark = m;
          c.silkText = m.text;
          n++;
          break;
        }
      }
    }
    return n;
  }

  /** 未旋转时的原始文字尺寸：宽 = 字数×字宽 + 边距，高 = 1.2×字号 */
  function textSize0(mark) {
    var fs = Number(mark && mark.fs) || SILK_FONT;
    var n = String((mark && mark.text) || "").length;
    return { w0: n * fs * 0.68 + fs * 0.25, h0: fs * 1.2 };
  }

  /** 旋转角归一到 0/90/180/270，避免 450° / -90° 把包络算错 */
  function normRot(rot) {
    var r = Math.round((Number(rot) || 0) / 90) * 90;
    return ((r % 360) + 360) % 360;
  }

  /** 给定旋转角的轴对齐半宽/半高：0/180 原样，90/270 交换 */
  function textBoxAt(w0, h0, rot) {
    var swap = normRot(rot) === 90;
    return { hw: (swap ? h0 : w0) / 2, hh: (swap ? w0 : h0) / 2 };
  }

  function hitsAny(rect, list, gap) {
    for (var i = 0; i < (list || []).length; i++) if (rectHit(rect, list[i], gap)) return true;
    return false;
  }

  /** orientation: auto（优先水平，放不下才整体竖排）/ horizontal / vertical */
  function normalizeOrientation(value) {
    var v = String(value == null ? "auto" : value).toLowerCase();
    if (v === "horizontal" || v === "h" || v === "水平" || v === "0") return "horizontal";
    if (v === "vertical" || v === "v" || v === "垂直" || v === "竖排" || v === "90") return "vertical";
    return "auto";
  }

  /**
   * 位号排布：按焊盘/已放位号/板框的硬约束，找一个**全板同向**的位置。
   *
   * 方向不是逐件自由选：auto 先整板试水平，只有水平出现挤不开的位号才整板试竖排。
   * 水平/竖直强制档则只试单一方向。这样看板时所有位号朝向一致，不会横竖混排。
   *
   * 候选打分会优先保留原位（哪怕只是原地转向），其次是离元件近的位置，
   * 避免"取第一个合法方位"导致位号被甩到奇怪的角上。
   * orientationOnly=true 时只在原位附近微调，适合「只统一方向」菜单。
   */
  function planDesignators(comps, marks, opts) {
    var o = opts || {};
    var bbox = o.bbox || null;
    var clearance = o.clearance == null ? 12 : Math.max(0, Number(o.clearance) || 0);
    var padGap = o.padGap == null ? 6 : Math.max(0, Number(o.padGap) || 0);
    var edge = o.edge == null ? (bbox && bbox.margin != null ? bbox.margin : 15) : o.edge;
    var orient = normalizeOrientation(o.orientation);
    var orientationOnly = !!o.orientationOnly;
    var ringStep = o.ringStep == null ? 20 : Math.max(1, Number(o.ringStep) || 20);
    var corners = o.corners !== false;
    var rotPenalty = o.rotPenalty == null ? 30 : Number(o.rotPenalty) || 0;
    var keepBonus = o.keepBonus == null ? 160 : Number(o.keepBonus) || 0;
    var rots = orient === "horizontal" ? [0] : orient === "vertical" ? [90] : [0, 90];

    // 焊盘是硬障碍（含自己的），只算一次
    var padRects = [];
    for (var i = 0; i < comps.length; i++) {
      var c = comps[i];
      if (c.virtual) continue;
      var pL = c.padL == null ? c.hw : c.padL;
      var pR = c.padR == null ? c.hw : c.padR;
      var pB = c.padB == null ? c.hh : c.padB;
      var pT = c.padT == null ? c.hh : c.padT;
      padRects.push({ x0: c.x - pL, x1: c.x + pR, y0: c.y - pB, y1: c.y + pT, id: c.id });
    }

    attachMarks(comps, marks);
    var tasks = [];
    for (i = 0; i < comps.length; i++) {
      var cc = comps[i];
      if (cc.virtual || !cc.silkMark) continue;
      var area = ((cc.padL || cc.hw) + (cc.padR || cc.hw)) * ((cc.padB || cc.hh) + (cc.padT || cc.hh));
      tasks.push({ comp: cc, mark: cc.silkMark, area: area });
    }
    // 大件先占位：它四周最紧，晚占就没地方了
    tasks.sort(function (a, b) { return b.area - a.area; });

    function planForRotation(rot) {
      var res = {
        moves: [], kept: 0, failed: [], boxes: [], pads: padRects.length, pairsAfter: 0,
        orientation: rot === 0 ? "horizontal" : "vertical", rotation: rot,
        horizontal: 0, vertical: 0, rotated: 0, unchanged: 0
      };
      var placed = [];

      for (var i = 0; i < tasks.length; i++) {
        var comp = tasks[i].comp;
        var mk = tasks[i].mark;
        var sz = textSize0(mk);
        var curRot = normRot(mk.rot);
        var tb = textBoxAt(sz.w0, sz.h0, rot);
        var hw = tb.hw, hh = tb.hh;
        var pL = comp.padL == null ? comp.hw : comp.padL;
        var pR = comp.padR == null ? comp.hw : comp.padR;
        var pB = comp.padB == null ? comp.hh : comp.padB;
        var pT = comp.padT == null ? comp.hh : comp.padT;
        var px0 = comp.x - pL, px1 = comp.x + pR;
        var py0 = comp.y - pB, py1 = comp.y + pT;

        // 原位（含"原地转向"）永远先试：统一方向不该顺带把位号甩远
        var cands = [{
          x: mk.cx, y: mk.cy, rot: rot, pen: -keepBonus,
          why: rot === curRot ? "原位" : "原地转向"
        }];

        if (orientationOnly) {
          // 只统一方向：允许 10/20/30mil 的就近避让，不做整板重排
          var steps = [10, 20, 30];
          for (var s = 0; s < steps.length; s++) {
            var d0 = steps[s];
            cands.push({ x: mk.cx + d0, y: mk.cy, rot: rot, pen: s * 8, why: "右移" });
            cands.push({ x: mk.cx - d0, y: mk.cy, rot: rot, pen: s * 8, why: "左移" });
            cands.push({ x: mk.cx, y: mk.cy + d0, rot: rot, pen: s * 8, why: "上移" });
            cands.push({ x: mk.cx, y: mk.cy - d0, rot: rot, pen: s * 8, why: "下移" });
          }
        } else {
          var rings = [clearance, clearance + hh + ringStep, clearance + hh + ringStep + Math.max(2 * ringStep, hh + ringStep + 10)];
          for (var r = 0; r < rings.length; r++) {
            var g = rings[r];
            var dirs = [
              { x: comp.x, y: py0 - g - hh, why: "下方" },
              { x: comp.x, y: py1 + g + hh, why: "上方" },
              { x: px1 + g + hw, y: comp.y, why: "右侧" },
              { x: px0 - g - hw, y: comp.y, why: "左侧" }
            ];
            if (corners) dirs = dirs.concat([
              { x: px1 + g + hw, y: py0 - g - hh, why: "右下" },
              { x: px0 - g - hw, y: py0 - g - hh, why: "左下" },
              { x: px1 + g + hw, y: py1 + g + hh, why: "右上" },
              { x: px0 - g - hw, y: py1 + g + hh, why: "左上" }
            ]);
            for (var d = 0; d < dirs.length; d++) {
              cands.push({
                x: dirs[d].x, y: dirs[d].y, rot: rot,
                pen: r * 10 + (/[角]/.test(dirs[d].why) ? 12 : 0),
                why: dirs[d].why
              });
            }
          }
        }

        var best = null;
        for (var k = 0; k < cands.length; k++) {
          var cd = cands[k];
          var rect = rectOf(cd.x, cd.y, hw, hh);
          if (!rectInBoard(rect, bbox, edge)) continue;
          if (hitsAny(rect, padRects, padGap)) continue;
          if (hitsAny(rect, placed, clearance)) continue;

          var dComp = Math.sqrt((cd.x - comp.x) * (cd.x - comp.x) + (cd.y - comp.y) * (cd.y - comp.y));
          var dOld = Math.sqrt((cd.x - mk.cx) * (cd.x - mk.cx) + (cd.y - mk.cy) * (cd.y - mk.cy));
          var score = dComp + dOld * 0.15 + cd.pen + (rot !== curRot ? rotPenalty : 0);
          if (!best || score < best.score) best = { cand: cd, rect: rect, score: score };
        }

        var pick = best ? best.cand : null;
        var finalRot = pick ? rot : curRot;
        if (!pick) {
          // 挤不开就留原位：宁可留着，也不要把位号甩到板外
          pick = { x: mk.cx, y: mk.cy, rot: curRot, why: "unresolved" };
          res.failed.push(comp.designator);
        }
        placed.push(rectOf(pick.x, pick.y, hw, hh));

        if (finalRot === 0) res.horizontal++; else res.vertical++;
        if (finalRot !== curRot) res.rotated++;
        if (pick.why === "原位") { res.kept++; res.unchanged++; }
        else if (pick.why === "unresolved") { /* 只计入 failed */ }
        else {
          res.moves.push({
            id: mk.id,
            designator: comp.designator,
            x: Math.round(pick.x),
            y: Math.round(pick.y),
            fromX: Math.round(mk.cx),
            fromY: Math.round(mk.cy),
            rot: finalRot,
            fromRot: curRot,
            why: pick.why
          });
        }
      }

      res.boxes = placed;
      var pairs = 0;
      for (var a = 0; a < placed.length; a++) {
        for (var b = a + 1; b < placed.length; b++) if (rectHit(placed[a], placed[b], 0)) pairs++;
      }
      res.pairsAfter = pairs;
      return res;
    }

    var plans = [];
    for (var p = 0; p < rots.length; p++) plans.push(planForRotation(rots[p]));
    var chosen = plans[0];
    if (orient === "auto" && plans.length > 1) {
      // 水平优先：只有水平真的挤不开更多位号，才整板改竖排
      if (plans[1].failed.length < plans[0].failed.length) chosen = plans[1];
    }
    return chosen;
  }

  /**
   * 把位号排布落到画布：改 x/y 并统一成居中对齐（居中后坐标即外框中心，几何可预测）。
   * 传 groupId 时并入调用方的命令组，方便整组撤销。
   */
  async function applyDesignatorPlan(plan, groupId) {
    if (!plan || !plan.moves || !plan.moves.length) return 0;
    var own = null;
    var n = 0;
    try {
      if (!groupId) {
        var g = await eda.pcb_Document.beginCommandGroup("AI布局-位号排布");
        own = g && g.groupId;
        groupId = own;
      }
      for (var i = 0; i < plan.moves.length; i++) {
        var m = plan.moves[i];
        if (!m || !m.id) continue;
        await eda.pcb_PrimitiveAttribute.modify(m.id, {
          x: m.x, y: m.y, alignMode: 5,
          rotation: m.rot == null ? 0 : normRot(m.rot)
        });
        n++;
      }
      if (own) {
        await eda.pcb_Document.commitCommandGroup(own);
        own = null;
        await eda.pcb_Document.save();
      }
      return n;
    } catch (e) {
      if (own) { try { await eda.pcb_Document.rollbackCommandGroup(own); } catch (e2) {} }
      throw e;
    }
  }

  /**
   * 隐藏/恢复位号（等效"布局时删掉位号"，但可撤销、不丢信息）。
   * 只动 valueVisible，Key 与器件属性都保留，出生产文件不受影响。
   */
  async function hideDesignators(marks, hide, groupId) {
    var list = [];
    for (var i = 0; i < (marks || []).length; i++) if (marks[i] && marks[i].id) list.push(marks[i]);
    if (!list.length) return 0;
    var own = null;
    var n = 0;
    try {
      if (!groupId) {
        var g = await eda.pcb_Document.beginCommandGroup(hide ? "AI布局-隐藏位号" : "AI布局-显示位号");
        own = g && g.groupId;
        groupId = own;
      }
      for (i = 0; i < list.length; i++) {
        await eda.pcb_PrimitiveAttribute.modify(list[i].id, { valueVisible: !hide });
        n++;
      }
      if (own) {
        await eda.pcb_Document.commitCommandGroup(own);
        own = null;
        await eda.pcb_Document.save();
      }
      return n;
    } catch (e) {
      if (own) { try { await eda.pcb_Document.rollbackCommandGroup(own); } catch (e2) {} }
      throw e;
    }
  }

  /**
   * 位号处理模式：
   *   place   位号跟着元件重排（元件占位只算焊盘，位号自己找空位）
   *   ignore  完全不管位号（可顺手隐藏）
   *   reserve 不移动位号，把位号折进元件占位（上一版行为）
   */
  function resolveSilkMode(mode, hide) {
    var m = String(mode || "place").toLowerCase();
    if (m !== "place" && m !== "ignore" && m !== "reserve") m = "place";
    return {
      mode: m,
      hide: !!hide,
      silkFactor: m === "reserve" ? 1 : 0,
      gapScale: m === "place" ? 1.4 : 1,
      movesDesignators: m === "place"
    };
  }

  /**
   * 按密度折算占地：占位 = 焊盘 + (含丝印 + 安全间距 - 焊盘) × factor
   * factor 0 = 只看焊盘（极密）/ 0.5 = 丝印折半（紧凑）/ 1 = 完整留出丝印（标准、宽松）
   * silkGap：丝印之间额外留的间距，避免两个位号"刚好贴着"
   */
  function applySilkFactor(comps, factor, silkGap) {
    var f = factor == null ? 1 : Math.max(0, Math.min(1, factor));
    var sg = silkGap == null ? SILK_GAP : Math.max(0, Number(silkGap) || 0);
    for (var i = 0; i < comps.length; i++) {
      var c = comps[i];
      if (c.padL == null) {
        c.padL = c.hwL == null ? c.hw : c.hwL;
        c.padR = c.hwR == null ? c.hw : c.hwR;
        c.padB = c.hhB == null ? c.hh : c.hhB;
        c.padT = c.hhT == null ? c.hh : c.hhT;
      }
      if (c.silkL == null) { c.silkL = c.padL; c.silkR = c.padR; c.silkB = c.padB; c.silkT = c.padT; }
      // 安全间距只加在"有丝印外扩"的那一侧，纯焊盘侧不额外膨胀
      var gL = c.silkL > c.padL ? sg : 0;
      var gR = c.silkR > c.padR ? sg : 0;
      var gB = c.silkB > c.padB ? sg : 0;
      var gT = c.silkT > c.padT ? sg : 0;
      c.hwL = c.padL + Math.max(0, c.silkL + gL - c.padL) * f;
      c.hwR = c.padR + Math.max(0, c.silkR + gR - c.padR) * f;
      c.hhB = c.padB + Math.max(0, c.silkB + gB - c.padB) * f;
      c.hhT = c.padT + Math.max(0, c.silkT + gT - c.padT) * f;
      c.hw = (c.hwL + c.hwR) / 2;
      c.hh = (c.hhB + c.hhT) / 2;
    }
    return f;
  }

  /**
   * 密度档位 → 最小间距(mil) + 丝印折算系数
   * 间距越大、丝印越完整，越不容易压丝印
   */
  var DENSITY_PRESETS = {
    loose: { label: "宽松", gap: 36, silk: 1 },
    normal: { label: "标准", gap: 20, silk: 1 },
    dense: { label: "紧凑", gap: 10, silk: 0.5 },
    tight: { label: "极密", gap: 4, silk: 0 }
  };

  function resolveDensity(key, customGap, silkOn) {
    var p = DENSITY_PRESETS[key] || DENSITY_PRESETS.normal;
    var gap = Number(customGap);
    if (!isFinite(gap) || gap < 0) gap = p.gap;
    var silk = silkOn === false ? 0 : p.silk;
    return { key: key || "normal", label: p.label, gap: gap, silk: silk };
  }


  /* ---------------------------------------------------------------------- *
   * GND 交给铺铜：网络识别 / 布线参数 / 铺铜轮廓 / 地孔阵列
   * 这些是纯函数，Node 单测可直接调用；eda.* 只在 async 函数内部访问。
   * ---------------------------------------------------------------------- */

  /** 识别地网络：GND / AGND / DGND / VSS / PE / EARTH / 地 及带下标的变体 */
  function isGroundNet(net) {
    var s = String(net == null ? "" : net).trim().toLowerCase();
    if (!s) return false;
    if (/^(gnd|agnd|dgnd|pgnd|sgnd|fgnd|gnda|gndd|earth|pe|chassis|vss|vssa|vssd|vssio|地)$/.test(s)) return true;
    // ANALOG_GND / GND_1 / GND-PWR / VSS_1 这类带前后缀的也算地
    return /(^|[^a-z0-9])(gnd|vss|earth|地)([^a-z0-9]|$)/.test(s) ||
      /^(agnd|dgnd|pgnd|sgnd|fgnd)[0-9_-]/.test(s);
  }

  /** 把网络表拆成「要布线的信号网」与「交给铺铜的地网」 */
  function splitNetsByGround(nets) {
    var signal = [], ground = [];
    var list = Array.isArray(nets) ? nets : [];
    for (var i = 0; i < list.length; i++) {
      var n = list[i] && (list[i].net || list[i].name);
      if (!n) continue;
      (isGroundNet(n) ? ground : signal).push(String(n));
    }
    return { signal: signal, ground: ground };
  }

  /** 构造 autoRouting 入参：GND 用 ignoreNets 排除，必要时用 RoutingNets 限定 */
  function routingPropCandidates(o) {
    var opt = o || {};
    var base = { existingPrimitiveMode: opt.mode === "keep" ? "keep" : "remove", optimization: 1 };
    var signal = (opt.signal || []).slice(0);
    var ground = (opt.ground || []).slice(0);
    var list = [];
    if (opt.repair) {
      if (ground.length) {
        var rp = Object.assign({}, base);
        rp.RoutingNets = ground;
        list.push(rp);
      }
      return list;
    }
    if (opt.skipGround !== false && ground.length) {
      var p = Object.assign({}, base);
      if (signal.length) p.RoutingNets = signal;
      p.ignoreNets = ground;
      list.push(p);
      // 老版本不认 ignoreNets 时，退回「只布信号网」，绝不退化成"连 GND 一起布"
      if (signal.length) {
        var q = Object.assign({}, base);
        q.RoutingNets = signal;
        list.push(q);
      }
      return list;
    }
    list.push(Object.assign({}, base));
    return list;
  }

  /** 铺铜轮廓：必须显式顶点，['R',...] 模式在 pour 上生成不了铜皮 */
  function pourOutline(bbox, inset) {
    if (!bbox) return null;
    var m = Number(inset);
    if (!isFinite(m) || m < 0) m = 22;
    var x0 = Number(bbox.x0) + m, y0 = Number(bbox.y0) + m;
    var x1 = Number(bbox.x1) - m, y1 = Number(bbox.y1) - m;
    if (!isFinite(x0) || !isFinite(y0) || !isFinite(x1) || !isFinite(y1) || x1 <= x0 || y1 <= y0) return null;
    return [x0, y0, "L", x1, y0, x1, y1, x0, y1, x0, y0];
  }

  /** 需要铺 GND 的铜层：顶/底 + 可选内层（INNER_1=15, INNER_2=16） */
  function planGroundLayers(layers, innerPlanes) {
    var total = Math.max(0, Math.round(Number(layers) || 0));
    var out = [];
    if (total >= 1) out.push(1);
    if (total >= 2) out.push(2);
    var want = Math.max(0, Math.min(2, Math.round(Number(innerPlanes) || 0)));
    for (var i = 0; i < want && total >= 4 + 2 * i; i++) out.push(15 + i);
    return out;
  }

  function pointToSegmentDistance(px, py, x1, y1, x2, y2) {
    var dx = x2 - x1, dy = y2 - y1;
    var len2 = dx * dx + dy * dy;
    var t = len2 > 0 ? ((px - x1) * dx + (py - y1) * dy) / len2 : 0;
    t = Math.max(0, Math.min(1, t));
    var qx = x1 + t * dx, qy = y1 + t * dy;
    return Math.sqrt((px - qx) * (px - qx) + (py - qy) * (py - qy));
  }

  /**
   * 地孔网格：落点避开元件/焊盘包围盒、已有走线与已有地孔，离板边留余量。
   * 只输出坐标与孔径，实际创建在 async 函数里做，保证纯函数可测。
   */
  function planGroundVias(o) {
    var opt = o || {};
    var bbox = opt.bbox || null;
    if (!bbox) return { vias: [], candidates: 0, blocked: 0 };

    var pitch = Number(opt.pitch);
    if (!isFinite(pitch) || pitch <= 0) pitch = 250;
    pitch = Math.max(80, Math.min(1200, pitch));
    var hole = Number(opt.hole);
    if (!isFinite(hole) || hole <= 0) hole = 12;
    hole = Math.max(4, Math.min(60, hole));
    var dia = Number(opt.diameter);
    if (!isFinite(dia) || dia <= hole) dia = hole + 12;
    dia = Math.max(hole + 4, Math.min(160, dia));
    var gap = Number(opt.clearance);
    if (!isFinite(gap) || gap < 0) gap = 8;
    var edge = Number(opt.edge);
    if (!isFinite(edge) || edge < 0) edge = 12;
    var grid = Number(opt.grid) || 10;
    var limit = Math.max(0, Math.min(2000, Number(opt.limit) || 400));
    var radius = dia / 2 + gap;
    var margin = (bbox.margin == null ? 15 : (Number(bbox.margin) || 0)) + edge + radius;
    var x0 = Number(bbox.x0) + margin, x1 = Number(bbox.x1) - margin;
    var y0 = Number(bbox.y0) + margin, y1 = Number(bbox.y1) - margin;

    var vias = [], blocked = 0, candidates = 0;
    var comps = opt.comps || [], tracks = opt.tracks || [], existing = opt.existingVias || [];
    for (var gx = Math.ceil(x0 / grid) * grid; gx <= x1; gx += pitch) {
      for (var gy = Math.ceil(y0 / grid) * grid; gy <= y1; gy += pitch) {
        candidates++;
        var bad = false, i, c, rect;
        for (i = 0; i < comps.length; i++) {
          c = comps[i];
          if (!c) continue;
          if (c.x0 != null && c.x1 != null) rect = c; // 直接给包围盒的焊盘/插件孔障碍
          else rect = {
            x0: c.x - (c.hwL == null ? (c.padL == null ? c.hw || 0 : c.padL) : c.hwL),
            x1: c.x + (c.hwR == null ? (c.padR == null ? c.hw || 0 : c.padR) : c.hwR),
            y0: c.y - (c.hhB == null ? (c.padB == null ? c.hh || 0 : c.padB) : c.hhB),
            y1: c.y + (c.hhT == null ? (c.padT == null ? c.hh || 0 : c.padT) : c.hhT)
          };
          if (gx >= rect.x0 - radius && gx <= rect.x1 + radius &&
              gy >= rect.y0 - radius && gy <= rect.y1 + radius) { bad = true; break; }
        }
        if (!bad) {
          for (i = 0; i < tracks.length; i++) {
            var t = tracks[i];
            if (!t) continue;
            if (pointToSegmentDistance(gx, gy, t.x1, t.y1, t.x2, t.y2) <= radius + (t.width || 0) / 2) { bad = true; break; }
          }
        }
        if (!bad) {
          for (i = 0; i < existing.length; i++) {
            var v = existing[i];
            if (!v || !isFinite(v.x) || !isFinite(v.y)) continue;
            if (Math.sqrt((gx - v.x) * (gx - v.x) + (gy - v.y) * (gy - v.y)) < dia + 2) { bad = true; break; }
          }
        }
        if (bad) { blocked++; continue; }
        vias.push({
          x: Math.round(gx), y: Math.round(gy),
          hole: hole, diameter: dia, net: opt.net || "GND"
        });
        if (vias.length >= limit) break;
      }
      if (vias.length >= limit) break;
    }
    return { vias: vias, candidates: candidates, blocked: blocked, pitch: pitch, hole: hole, diameter: dia };
  }

  /**
   * 地焊盘补孔：均匀地孔阵列常常落在走线/元件之间，够不到被走线割裂的顶层 GND 焊盘。
   * 这里对每个顶层 GND 焊盘在焊盘内找一处不与异网走线/焊盘/已有孔冲突的位置补地孔，
   * 让焊盘经通孔连到底层铺铜（via-in-pad）。通孔焊盘本身已贯穿，跳过。
   */
  function planPadVias(o) {
    var opt = o || {}, pads = opt.pads || [], tracks = opt.tracks || [];
    var gndList = opt.gndPads || pads.filter(function (p) { return !p || !p.net || /^(gnd|agnd|dgnd|pgnd|sgnd|vss|地)$/i.test(String(p.net).trim()); });
    var existing = opt.existingVias || [], net = opt.net || "GND";
    var hole = Number(opt.hole) > 0 ? Number(opt.hole) : 12;
    var dia = Number(opt.diameter) > hole ? Number(opt.diameter) : hole + 12;
    var clr = Number(opt.clearance) >= 0 ? Number(opt.clearance) : 8;
    var limit = Math.max(0, Math.min(200, Number(opt.limit) || 60));
    var out = [], i;
    function nearVia(x, y) {
      for (var k = 0; k < existing.length; k++) {
        var v = existing[k];
        if (!v || !isFinite(v.x) || !isFinite(v.y)) continue;
        if (Math.hypot(x - v.x, y - v.y) <= dia) return true;
      }
      return false;
    }
    for (i = 0; i < gndList.length && out.length < limit; i++) {
      var p = gndList[i];
      if (!p || !p.box || p.through) continue;
      var b = p.box, cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2;
      var hw = (b.x1 - b.x0) / 2, hh = (b.y1 - b.y0) / 2;
      // 过孔不得压在焊盘上（含本网焊盘，via-in-pad 会造成焊接与装配问题）；
      // 优先在焊盘外沿 + 安全距处旁路打孔，靠铺铜把焊盘连到底层地平面。
      var gap = dia / 2 + clr;
      var cand = [
        { x: cx, y: b.y0 - gap }, { x: cx, y: b.y1 + gap },
        { x: b.x0 - gap, y: cy }, { x: b.x1 + gap, y: cy },
        { x: b.x0 - gap, y: b.y0 - gap }, { x: b.x1 + gap, y: b.y1 + gap }
      ];
      var placed = false;
      for (var ci = 0; ci < cand.length; ci++) {
        var x = cand[ci].x, y = cand[ci].y;
        if (nearVia(x, y)) { continue; }
        var bad = false;
        for (var t = 0; t < tracks.length; t++) {
          var tr = tracks[t];
          if (pointToSegmentDistance(x, y, tr.x1, tr.y1, tr.x2, tr.y2) <= dia / 2 + (tr.width || 0) / 2 + clr) { bad = true; break; }
        }
        if (bad) continue;
        // 任意焊盘（含同网）都不允许被过孔压到或贴近
        for (var q = 0; q < pads.length; q++) {
          var ob = pads[q];
          if (!ob || !ob.box) continue;
          var bx = ob.box;
          if (x >= bx.x0 - gap && x <= bx.x1 + gap &&
              y >= bx.y0 - gap && y <= bx.y1 + gap) { bad = true; break; }
        }
        if (bad) continue;
        out.push({ x: Math.round(x), y: Math.round(y), hole: hole, diameter: dia, net: net, bypass: true });
        existing.push(out[out.length - 1]);
        placed = true;
        break;
      }
      // GND 焊盘不打过孔（via-in-pad 会造成焊接漏锡/装配缺陷）：旁路孔放不下时
      // 绝不退回焊盘内打孔，而是把这些孤岛焊盘记录下来，稍后用同网导线连到其它 GND 焊盘共地。
      if (!placed && opt.orphans) opt.orphans.push({ x: cx, y: cy, box: b });
    }
    return out;
  }

  /**
   * 孤立 GND 焊盘共地导线：铺铜 + 焊盘外旁路孔之后仍可能有个别 GND 焊盘被走线割裂而
   * 无法连通。这里用同网导线把每个孤立 GND 焊盘就近连到最近的“已连通 GND 锚点”
   * （其它 GND 焊盘中心或已打地孔），实现共地，绝不在 GND 焊盘上打过孔。
   * 仅允许 0/45/90° 折线，且逐段避开异网焊盘与异网走线。
   */
  function planGndTieTraces(o) {
    var opt = o || {}, orphans = opt.orphans || [], anchors = opt.anchors || [];
    var pads = opt.pads || [], tracks = opt.tracks || [], net = opt.net || "GND";
    var width = Number(opt.width) > 0 ? Number(opt.width) : 10;
    var clr = Number(opt.clearance) >= 0 ? Number(opt.clearance) : 8;
    var layer = opt.layer || 1;
    var out = [], used = anchors.slice();
    function segBad(x1, y1, x2, y2) {
      for (var q = 0; q < pads.length; q++) {
        var ob = pads[q];
        if (!ob || !ob.box || !ob.net || String(ob.net) === String(net)) continue;
        var bx = ob.box, pad = width / 2 + clr;
        if (segRectDist(x1, y1, x2, y2, { x0: bx.x0 - pad, x1: bx.x1 + pad, y0: bx.y0 - pad, y1: bx.y1 + pad }) === 0) return true;
      }
      for (var t = 0; t < tracks.length; t++) {
        var tr = tracks[t]; if (!tr || (tr.net && String(tr.net) === String(net))) continue;
        if (segRectDist(x1, y1, x2, y2, {
          x0: Math.min(tr.x1, tr.x2) - width / 2 - clr, x1: Math.max(tr.x1, tr.x2) + width / 2 + clr,
          y0: Math.min(tr.y1, tr.y2) - width / 2 - clr, y1: Math.max(tr.y1, tr.y2) + width / 2 + clr
        }) === 0) return true;
      }
      return false;
    }
    function routeTie(a, b) {
      var dx = b.x - a.x, dy = b.y - a.y, adx = Math.abs(dx), ady = Math.abs(dy);
      var cands;
      if (adx < 1e-6 || ady < 1e-6 || Math.abs(adx - ady) < 1e-6) {
        cands = [[{ x: a.x, y: a.y }, { x: b.x, y: b.y }]];
      } else {
        var d = Math.min(adx, ady), mx = a.x + (dx > 0 ? d : -d), my = a.y + (dy > 0 ? d : -d);
        cands = [
          [{ x: a.x, y: a.y }, { x: mx, y: my }, { x: b.x, y: b.y }],
          [{ x: a.x, y: a.y }, { x: b.x, y: a.y }, { x: b.x, y: b.y }],
          [{ x: a.x, y: a.y }, { x: a.x, y: b.y }, { x: b.x, y: b.y }]
        ];
        // 45° 折线再加两种「先走长边再 45° 收尾」的变体，提升绕开密集走线的成功率
        if (adx > ady) {
          var sx = b.x - (dx > 0 ? ady : -ady);
          cands.push([{ x: a.x, y: a.y }, { x: sx, y: a.y }, { x: b.x, y: b.y }]);
        } else {
          var sy = b.y - (dy > 0 ? adx : -adx);
          cands.push([{ x: a.x, y: a.y }, { x: a.x, y: sy }, { x: b.x, y: b.y }]);
        }
      }
      for (var ci = 0; ci < cands.length; ci++) {
        var path = cands[ci], ok = true;
        for (var k = 1; k < path.length; k++) {
          if (segBad(path[k - 1].x, path[k - 1].y, path[k].x, path[k].y)) { ok = false; break; }
        }
        if (ok) {
          for (var m = 1; m < path.length; m++) {
            if (Math.hypot(path[m].x - path[m - 1].x, path[m].y - path[m - 1].y) >= 1) {
              out.push({ net: net, layer: layer, x1: path[m - 1].x, y1: path[m - 1].y, x2: path[m].x, y2: path[m].y });
            }
          }
          return true;
        }
      }
      return false;
    }
    for (var i = 0; i < orphans.length; i++) {
      var o0 = orphans[i];
      // 按曼哈顿距离排序所有候选锚点，逐个尝试直到找到一条无障碍导线，避免最近的被挡就放弃
      var order = [];
      for (var j = 0; j < used.length; j++) {
        var u = used[j];
        if (Math.hypot(u.x - o0.x, u.y - o0.y) < 1e-6) continue;
        order.push({ u: u, dd: Math.abs(u.x - o0.x) + Math.abs(u.y - o0.y) });
      }
      order.sort(function (p, q) { return p.dd - q.dd; });
      for (var oi = 0; oi < order.length && order[oi].dd <= 900; oi++) {
        if (routeTie(o0, order[oi].u)) { used.push({ x: o0.x, y: o0.y }); break; }
      }
    }
    return out;
  }

  /** 按候选参数逐档试布线：老版本 EDA 不认 ignoreNets 时退回基础参数 */
  async function autoRoutingWithFallback(candidates) {
    var last = null;
    for (var i = 0; i < candidates.length; i++) {
      try {
        var r = await eda.pcb_Document.autoRouting(candidates[i]);
        return {
          props: candidates[i],
          routed: r ? Number(r.successNetsCount) || 0 : 0,
          total: r ? Number(r.totalNetsCount) || 0 : 0,
          failed: (r && r.failedNets) || [],
          error: null
        };
      } catch (e) { last = e; }
    }
    return { props: null, routed: 0, total: 0, failed: [], error: String((last && last.message) || last || "autoRouting 失败") };
  }

  /**
   * 建 GND 铺铜 + 地孔阵列。
   * 必须在「remove 模式」信号布线之后执行，否则新建的地孔会被下一次布线清掉。
   */
  async function ensureGroundInfrastructure(o) {
    var opt = o || {};
    var res = {
      net: opt.net || "GND", layers: [], pours: 0, reused: 0, rebuilt: 0,
      vias: 0, viaPlan: null, tieTraces: 0, tieLines: 0, errors: []
    };
    var cfg = opt.cfg || {};
    if (!res.net) return res;

    // 每次 GND 处理前先清空旧 GND 过孔，再从零重建铺铜与地孔阵列，
    // 避免上一轮残留的地孔累积、与新孔/焊盘过近或压在焊盘上。
    try {
      if (eda.pcb_PrimitiveVia && eda.pcb_PrimitiveVia.getAll && eda.pcb_PrimitiveVia.delete) {
        var allV0 = (await eda.pcb_PrimitiveVia.getAll()) || [];
        var gndIds = [];
        for (var gv = 0; gv < allV0.length; gv++) {
          var gvn = "";
          try { gvn = String(allV0[gv].getState_Net && allV0[gv].getState_Net() || ""); } catch (eGv) {}
          if (isGroundNet(gvn)) {
            var gid = allV0[gv].getState_PrimitiveId && allV0[gv].getState_PrimitiveId();
            if (gid) gndIds.push(gid);
          }
        }
        if (gndIds.length) {
          await eda.pcb_PrimitiveVia.delete(gndIds);
          res.clearedVias = gndIds.length;
        }
      }
    } catch (eClrGnd) { res.errors.push("清空旧 GND 过孔失败：" + String((eClrGnd && eClrGnd.message) || eClrGnd)); }
    if (eda.pcb_PrimitivePour && eda.pcb_MathPolygon) {
      var outline = pourOutline(opt.bbox, cfg.gndPourInset);
      if (!outline) {
        res.errors.push("板框无效，跳过 GND 铺铜");
      } else {
        var layers = planGroundLayers(opt.copperLayers, cfg.gndInnerPlanes);
        for (var i = 0; i < layers.length; i++) {
          var ly = layers[i], old = [];
          try { old = (await eda.pcb_PrimitivePour.getAll(res.net, ly)) || []; } catch (e) { res.errors.push("读取第 " + ly + " 层铺铜失败"); }
          if (old.length) { res.reused++; continue; }
          try {
            var poly = eda.pcb_MathPolygon.createPolygon(outline);
            var made = await eda.pcb_PrimitivePour.create(
              res.net, ly, poly, "solid", false,
              "AI_GND_L" + ly, 0, 8, false
            );
            if (made) { res.layers.push(ly); res.pours++; }
          } catch (e2) {
            res.errors.push("第 " + ly + " 层铺铜失败：" + String((e2 && e2.message) || e2));
          }
        }
        try {
          var built = await eda.pcb_PrimitivePour.rebuildAllCopperRegions();
          res.rebuilt = built ? built.length : 0;
          if (!res.rebuilt) res.errors.push("铺铜重建返回 0，请检查轮廓是否内缩板框");
        } catch (e3) {
          res.errors.push("铺铜重建失败：" + String((e3 && e3.message) || e3));
        }
      }
    } else {
      res.errors.push("当前 EDA 版本不支持铺铜 API");
    }

    if (cfg.gndVias !== false && eda.pcb_PrimitiveVia) {
      var oldVias = [], trackObstacles = [];
      try {
        var vv = (await eda.pcb_PrimitiveVia.getAll()) || [];
        for (var k = 0; k < vv.length; k++) {
          try { oldVias.push({ x: vv[k].getState_X(), y: vv[k].getState_Y() }); } catch (e4) {}
        }
      } catch (e5) {}
      try {
        if (eda.pcb_PrimitiveLine && eda.pcb_PrimitiveLine.getAll) {
          var ll = (await eda.pcb_PrimitiveLine.getAll()) || [];
          for (var j = 0; j < ll.length; j++) {
            try {
              trackObstacles.push({
                x1: ll[j].getState_StartX(), y1: ll[j].getState_StartY(),
                x2: ll[j].getState_EndX(), y2: ll[j].getState_EndY(),
                width: Number(ll[j].getState_LineWidth()) || 0
              });
            } catch (e6) {}
          }
        }
      } catch (e7) {}

      var plan = planGroundVias({
        bbox: opt.bbox, comps: opt.comps, tracks: trackObstacles, existingVias: oldVias,
        pitch: cfg.gndViaPitch, hole: cfg.gndViaHole, diameter: cfg.gndViaDia,
        clearance: 8, edge: 12, net: res.net
      });
      // 读取 GND 焊盘几何，给铺铜够不到的顶层地焊盘补 via-in-pad
      var gndPads = [], allPads = [], gndName = String(res.net || "GND");
      function isGnd(n) { return isGroundNet(n); }
      try {
        var gc = (await eda.pcb_PrimitiveComponent.getAll()) || [];
        for (var gi = 0; gi < gc.length; gi++) {
          var gpins = [];
          try { gpins = (await eda.pcb_PrimitiveComponent.getAllPinsByPrimitiveId(gc[gi].getState_PrimitiveId())) || []; } catch (eg) {}
          for (var gp = 0; gp < gpins.length; gp++) {
            var pin = gpins[gp];
            var pn = "";
            try { pn = pin.getState_Net && pin.getState_Net() ? String(pin.getState_Net()) : ""; } catch (eg2) {}
            var ph = null;
            try { ph = pin.getState_Hole ? pin.getState_Hole() : null; } catch (eg3) {}
            var play = padLayerOf(pin);
            var pbox = pinPadBox(Number(pin.getState_X()), Number(pin.getState_Y()),
              pin.getState_Pad ? pin.getState_Pad() : null,
              pin.getState_Rotation ? Number(pin.getState_Rotation()) : 0, ph);
            var prec = { box: pbox, net: pn, through: play === 0 || !!ph };
            allPads.push(prec);
            if (isGnd(pn)) gndPads.push(prec);
          }
        }
      } catch (eg4) {}
      try {
        if (eda.pcb_PrimitivePad && eda.pcb_PrimitivePad.getAll) {
          var gps = (await eda.pcb_PrimitivePad.getAll()) || [];
          for (var gq = 0; gq < gps.length; gq++) {
            var pd2 = gps[gq], dn = "";
            try { dn = pd2.getState_Net && pd2.getState_Net() ? String(pd2.getState_Net()) : ""; } catch (eg5) {}
            var dh = null;
            try { dh = pd2.getState_Hole ? pd2.getState_Hole() : null; } catch (eg6) {}
            var dlay = padLayerOf(pd2);
            var dbox = pinPadBox(Number(pd2.getState_X()), Number(pd2.getState_Y()),
              pd2.getState_Pad ? pd2.getState_Pad() : null,
              pd2.getState_Rotation ? Number(pd2.getState_Rotation()) : 0, dh);
            var drec = { box: dbox, net: dn, through: dlay === 0 || !!dh };
            allPads.push(drec);
            if (isGnd(dn)) gndPads.push(drec);
          }
        }
      } catch (eg7) {}
      var orphans = [];
      var padVias = planPadVias({
        pads: allPads, gndPads: gndPads, tracks: trackObstacles, existingVias: oldVias, net: res.net,
        hole: cfg.gndViaHole, diameter: cfg.gndViaDia, clearance: 8, limit: 60, orphans: orphans
      });
      for (var pv = 0; pv < padVias.length; pv++) plan.vias.push(padVias[pv]);
      res.padVias = padVias.length;
      res.viaPlan = { candidates: plan.candidates, blocked: plan.blocked, pitch: plan.pitch, padVias: padVias.length };
      for (var m = 0; m < plan.vias.length; m++) {
        var v = plan.vias[m];
        try {
          await eda.pcb_PrimitiveVia.create(v.net, v.x, v.y, v.hole, v.diameter);
          res.vias++;
        } catch (e8) {
          if (res.errors.length < 4) res.errors.push("地孔 " + v.x + "," + v.y + " 创建失败");
        }
      }
      // 孤立 GND 焊盘（旁路孔放不下、且 GND 焊盘禁止打过孔）用同网导线连到最近已连通 GND 锚点共地
      var gndAnchors = [];
      for (var ga = 0; ga < gndPads.length; ga++) {
        if (gndPads[ga] && gndPads[ga].box) {
          var gbb = gndPads[ga].box;
          gndAnchors.push({ x: (gbb.x0 + gbb.x1) / 2, y: (gbb.y0 + gbb.y1) / 2 });
        }
      }
      for (var gv2 = 0; gv2 < plan.vias.length; gv2++) gndAnchors.push({ x: plan.vias[gv2].x, y: plan.vias[gv2].y });
      var tieW = Number(opt.width) > 0 ? Number(opt.width) : 10;
      var tieTraces = planGndTieTraces({
        orphans: orphans, anchors: gndAnchors, pads: allPads, tracks: trackObstacles,
        net: res.net, width: tieW, clearance: 8, layer: 1
      });
      res.tieTraces = tieTraces.length;
      for (var tt = 0; tt < tieTraces.length; tt++) {
        var ts = tieTraces[tt];
        try {
          await eda.pcb_PrimitiveLine.create(ts.net, ts.layer, ts.x1, ts.y1, ts.x2, ts.y2, tieW);
          res.tieLines++;
        } catch (e10) {
          if (res.errors.length < 4) res.errors.push("GND 共地导线创建失败");
        }
      }
      if ((res.vias || res.tieLines) && eda.pcb_PrimitivePour && eda.pcb_PrimitivePour.rebuildAllCopperRegions) {
        try { await eda.pcb_PrimitivePour.rebuildAllCopperRegions(); } catch (e9) {}
      }
    }
    return res;
  }

  /* ---------------------------------------------------------------------- *
   * 面板布线快照：分层走向统计 + 圆弧折线近似（纯函数，可 Node 单测）
   * ---------------------------------------------------------------------- */

  var COPPER_LAYER_LABELS = {
    0: "贯穿过孔", 1: "顶层 TOP", 2: "底层 BOTTOM",
    15: "内层1 INNER_1", 16: "内层2 INNER_2", 17: "内层3 INNER_3", 18: "内层4 INNER_4",
    19: "内层5 INNER_5", 20: "内层6 INNER_6", 21: "内层7 INNER_7", 22: "内层8 INNER_8",
    23: "内层9 INNER_9", 24: "内层10 INNER_10", 25: "内层11 INNER_11", 26: "内层12 INNER_12",
    27: "内层13 INNER_13", 28: "内层14 INNER_14", 29: "内层15 INNER_15", 30: "内层16 INNER_16"
  };

  function copperLayerLabel(id, externalName) {
    var n = Number(id);
    return COPPER_LAYER_LABELS[n] || externalName || ("铜层 " + id);
  }

  /** 把 EDA 的 start/end/arcAngle 圆弧近似成折线，用于面板画走向 */
  function arcPolyline(x1, y1, x2, y2, angle, segments) {
    var sx = Number(x1), sy = Number(y1), ex = Number(x2), ey = Number(y2);
    var deg = Number(angle) || 0;
    var n = Math.max(6, Math.min(48, Math.round(Number(segments) || 16)));
    var dx = ex - sx, dy = ey - sy;
    var chord = Math.sqrt(dx * dx + dy * dy);
    if (!isFinite(chord) || chord < 1e-6) return [{ x: sx, y: sy }, { x: ex, y: ey }];
    var a = Math.abs(deg) % 360;
    if (a < 1 || a > 359 || a === 180) return [{ x: sx, y: sy }, { x: ex, y: ey }];

    var theta = a * Math.PI / 180;
    var r = chord / (2 * Math.sin(theta / 2));
    var h = Math.sqrt(Math.max(0, r * r - (chord / 2) * (chord / 2)));
    var mx = (sx + ex) / 2, my = (sy + ey) / 2;
    var ux = -dy / chord, uy = dx / chord;
    var side = deg > 0 ? -1 : 1;
    var cx = mx + ux * h * side, cy = my + uy * h * side;
    var a1 = Math.atan2(sy - cy, sx - cx);
    var a2 = Math.atan2(ey - cy, ex - cx);
    var delta = a2 - a1;
    while (delta > Math.PI) delta -= 2 * Math.PI;
    while (delta < -Math.PI) delta += 2 * Math.PI;
    if (side > 0 && delta < 0) delta += 2 * Math.PI;
    if (side < 0 && delta > 0) delta -= 2 * Math.PI;

    var pts = [];
    for (var i = 0; i <= n; i++) {
      var t = a1 + delta * i / n;
      pts.push({ x: cx + r * Math.cos(t), y: cy + r * Math.sin(t) });
    }
    return pts;
  }

  /** 按导线斜率归类走向：横 / 竖 / 斜 45°，按长度加权 */
  function directionOf(x1, y1, x2, y2) {
    var dx = Math.abs(Number(x2) - Number(x1));
    var dy = Math.abs(Number(y2) - Number(y1));
    if (!isFinite(dx) || !isFinite(dy)) return "diag";
    if (dy <= dx * 0.15) return "h";
    if (dx <= dy * 0.15) return "v";
    return "diag";
  }

  function segmentLength(x1, y1, x2, y2) {
    var dx = Number(x2) - Number(x1), dy = Number(y2) - Number(y1);
    return Math.sqrt(dx * dx + dy * dy);
  }

  /**
   * 汇总当前板布线快照。
   * 入参是已经从 eda 图元读成普通对象的 lines/arcs/vias，避免纯函数依赖 EDA。
   */
  function summarizeRouting(o) {
    var opt = o || {};
    var buckets = {};
    var extNames = opt.layerNames || {};

    function bucket(id) {
      var key = String(id == null ? 1 : id);
      if (!buckets[key]) {
        buckets[key] = {
          id: key, label: copperLayerLabel(key, extNames[key]),
          segments: 0, arcs: 0, vias: 0, groundVias: 0,
          lengthMil: 0, hMil: 0, vMil: 0, diagMil: 0,
          items: [], bounds: null
        };
      }
      return buckets[key];
    }

    function addBounds(b, x, y) {
      if (!isFinite(x) || !isFinite(y)) return;
      if (!b.bounds) b.bounds = { x0: x, x1: x, y0: y, y1: y };
      else {
        b.bounds.x0 = Math.min(b.bounds.x0, x); b.bounds.x1 = Math.max(b.bounds.x1, x);
        b.bounds.y0 = Math.min(b.bounds.y0, y); b.bounds.y1 = Math.max(b.bounds.y1, y);
      }
    }

    var lines = opt.lines || [], arcs = opt.arcs || [], vias = opt.vias || [];
    var i, ln, b, pts, j, len;
    for (i = 0; i < lines.length; i++) {
      ln = lines[i];
      if (!ln || !isFinite(ln.x1) || !isFinite(ln.y1) || !isFinite(ln.x2) || !isFinite(ln.y2)) continue;
      b = bucket(ln.layer);
      len = segmentLength(ln.x1, ln.y1, ln.x2, ln.y2);
      b.segments++; b.lengthMil += len;
      b[directionOf(ln.x1, ln.y1, ln.x2, ln.y2) + "Mil"] += len;
      b.items.push({ kind: "line", x1: ln.x1, y1: ln.y1, x2: ln.x2, y2: ln.y2, net: ln.net || "", width: Number(ln.width) || 0, layer: String(ln.layer || 1) });
      addBounds(b, ln.x1, ln.y1); addBounds(b, ln.x2, ln.y2);
    }
    for (i = 0; i < arcs.length; i++) {
      ln = arcs[i];
      if (!ln || !isFinite(ln.x1) || !isFinite(ln.y1) || !isFinite(ln.x2) || !isFinite(ln.y2)) continue;
      b = bucket(ln.layer);
      pts = arcPolyline(ln.x1, ln.y1, ln.x2, ln.y2, ln.angle, 16);
      b.arcs++;
      len = 0;
      for (j = 1; j < pts.length; j++) len += segmentLength(pts[j - 1].x, pts[j - 1].y, pts[j].x, pts[j].y);
      b.lengthMil += len;
      b[directionOf(ln.x1, ln.y1, ln.x2, ln.y2) + "Mil"] += len;
      b.items.push({ kind: "arc", points: pts, net: ln.net || "", width: Number(ln.width) || 0, layer: String(ln.layer || 1) });
      for (j = 0; j < pts.length; j++) addBounds(b, pts[j].x, pts[j].y);
    }
    for (i = 0; i < vias.length; i++) {
      ln = vias[i];
      if (!ln || !isFinite(ln.x) || !isFinite(ln.y)) continue;
      b = bucket(ln.layer == null ? 0 : ln.layer);
      b.vias++;
      if (isGroundNet(ln.net)) b.groundVias++;
      b.items.push({ kind: "via", x: ln.x, y: ln.y, hole: Number(ln.hole) || 0, diameter: Number(ln.diameter) || 0, net: ln.net || "", layer: String(ln.layer == null ? 0 : ln.layer) });
      addBounds(b, ln.x, ln.y);
    }

    var layers = Object.keys(buckets).map(function (k) {
      var x = buckets[k], total = x.lengthMil || 1;
      x.hPct = Math.round(x.hMil / total * 1000) / 10;
      x.vPct = Math.round(x.vMil / total * 1000) / 10;
      x.diagPct = Math.round(x.diagMil / total * 1000) / 10;
      x.lengthMil = Math.round(x.lengthMil);
      return x;
    });
    layers.sort(function (a, b) { return Number(a.id) - Number(b.id); });
    var totalLen = 0, viaCount = 0, gndViaCount = 0;
    for (i = 0; i < layers.length; i++) {
      totalLen += layers[i].lengthMil;
      viaCount += layers[i].vias;
      gndViaCount += layers[i].groundVias;
    }
    return {
      layers: layers, totalLengthMil: Math.round(totalLen),
      viaCount: viaCount, groundViaCount: gndViaCount,
      bbox: opt.bbox || null
    };
  }

  /** 布通率百分比；无网络时返回 null（面板显示「—」） */
  function routeRate(routed, total) {
    var t = Number(total) || 0;
    if (!t) return null;
    var r = Math.max(0, Number(routed) || 0);
    return Math.round(Math.min(100, r / t * 100) * 10) / 10;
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
        var jHole = null;
        try { jHole = pins[k].getState_Hole ? pins[k].getState_Hole() : null; } catch (eJHole) {}
        var ext = padExtent(
          pins[k].getState_Pad ? pins[k].getState_Pad() : null,
          pins[k].getState_Rotation ? pins[k].getState_Rotation() : 0,
          jHole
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

      // 焊盘四向半宽：丝印只在一侧时机身不能对称撑大
      var padL = 25, padR = 25, padB = 25, padT = 25;
      if (isFinite(minX)) {
        padL = Math.max(cx - minX, 12);
        padR = Math.max(maxX - cx, 12);
        padB = Math.max(cy - minY, 12);
        padT = Math.max(maxY - cy, 12);
      }

      var conn = isConnector(des);
      list.push({
        id: id,
        designator: des,
        x: cx,
        y: cy,
        hw: (padL + padR) / 2,
        hh: (padB + padT) / 2,
        padL: padL,
        padR: padR,
        padB: padB,
        padT: padT,
        hwL: padL,
        hwR: padR,
        hhB: padB,
        hhT: padT,
        locked: locked || conn,
        connector: conn,
        anchorX: cx,
        anchorY: cy,
        anchorR: conn ? 60 : null,
        padCount: pins.length
      });
    }

    // 丝印也要占地方，否则元件摆得再"紧"位号也会压在一起
    var silkMarks = await readSilkTexts();
    var silkInfo = markSilk(list, silkMarks);
    applySilkFactor(list, 1);
    // 认不出位号的丝印同样占地，做成不可移动的障碍
    var obstacles = buildSilkObstacles(silkInfo.unowned);
    applySilkFactor(obstacles, 1, 0);
    // 已有过孔/独立焊盘/插件孔也当固定障碍，元件不能被摆到孔上
    try {
      var geomFix = await readRouteGeometry();
      if (geomFix && geomFix.fixed && geomFix.fixed.length) obstacles = obstacles.concat(geomFix.fixed);
    } catch (eFix) {}

    return {
      ctx: ctx,
      comps: list,
      obstacles: obstacles,
      nets: Object.keys(netMap).map(function (n) { return netMap[n]; }),
      bbox: await readBBox(),
      silk: silkInfo,
      silkMarks: silkMarks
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

  /** 读扩展用户配置（密度、位移上限等都存这里） */
  async function readCfg() {
    try {
      if (eda.sys_Storage && eda.sys_Storage.getExtensionUserConfig) {
        var c = await eda.sys_Storage.getExtensionUserConfig();
        if (c) return typeof c === "string" ? JSON.parse(c) : c;
      }
    } catch (e) {}
    return {};
  }

  /** 菜单：本地求解（离线兜底）—— 受约束优化 + 位号重排 + 布通率不足自动加间距重试 */
  async function localOptimize() {
    var groupId = null;
    try {
      var state = await collectState();
      var geomEarly = await readRouteGeometry();
      if (!state.comps.length) {
        await toast("PCB 上没有元件，请先从原理图导入。");
        return;
      }
      var movable = state.comps.filter(function (c) { return !c.locked; }).length;
      if (!movable) {
        await toast("所有元件都已锁定（连接器默认锁定），没有可优化的对象。");
        return;
      }

      var cfg = await readCfg();
      var dens = resolveDensity(cfg.density, cfg.minGap, cfg.silkOn);
      var mode = resolveSilkMode(cfg.silkMode, cfg.silkHide);
      var silkGap = cfg.silkGap == null ? SILK_GAP : Math.max(0, Number(cfg.silkGap) || 0);
      var grow = cfg.growOnFail === true;
      var growRounds = Math.max(0, Math.min(3, Number(cfg.growRounds) || 0));
      var baseGap = Math.max(4, Math.round(dens.gap * mode.gapScale));

      var obstacles = state.obstacles || [];
      applySilkFactor(obstacles, 1, 0);
      // 只有 reserve 模式把位号折进元件占位；place/ignore 只算焊盘，位号单独处理
      applySilkFactor(state.comps, mode.silkFactor, silkGap);
      var all = state.comps.concat(obstacles);

      var snap = state.comps.map(function (c) { return { id: c.id, x: c.x, y: c.y }; });
      var marks0 = state.silkMarks || (await readSilkTexts());

      var g = await eda.pcb_Document.beginCommandGroup("AI布局-本地优化");
      groupId = g && g.groupId;
      // 先清空全部旧导线/过孔，再摆放；DRC 与布线都基于干净板面
      var cleared0 = await clearAllRouting(geomEarly);

      var attempts = 1 + (grow ? growRounds : 0);
      var out = null;

      for (var attempt = 0; attempt < attempts; attempt++) {
        var gap = Math.round(baseGap * Math.pow(1.35, attempt));

        if (attempt > 0) {
          // 复位到快照：元件回原位，位号回原坐标并恢复可见
          for (var r = 0; r < snap.length; r++) {
            await eda.pcb_PrimitiveComponent.modify(snap[r].id, { x: snap[r].x, y: snap[r].y });
          }
          for (r = 0; r < marks0.length; r++) {
            if (!marks0[r].id) continue;
            await eda.pcb_PrimitiveAttribute.modify(marks0[r].id, {
              x: marks0[r].x, y: marks0[r].y,
              alignMode: marks0[r].align || 5,
              rotation: marks0[r].rot == null ? 0 : marks0[r].rot,
              valueVisible: true
            });
          }
          await toast("布通率不足，第 " + attempt + "/" + growRounds + " 次重排：间距加到 " + gap + " mil…");
        }

        var before = costOf(all, state.nets, state.bbox, gap);
        var result = anneal({
          comps: all,
          nets: state.nets,
          bbox: state.bbox,
          iterations: 24000,
          seed: 42,
          maxShift: 120,
          gap: gap
        });
        var legal = legalize(result.positions, all, state.bbox, gap);
        var leftover = repairPlacement(legal.positions, all, state.bbox, gap);
        if (leftover.length && attempt < attempts - 1) continue;
        if (leftover.length) {
          await toast("摆放仍重叠 " + leftover.length + " 处，已回滚；请减小密度或解锁部分元件。");
          if (groupId) { await eda.pcb_Document.rollbackCommandGroup(groupId); groupId = null; }
          return;
        }

        var moves = [];
        for (var i = 0; i < legal.positions.length; i++) {
          var p0 = legal.positions[i];
          var old = null;
          for (var j = 0; j < state.comps.length; j++) if (state.comps[j].id === p0.id) old = state.comps[j];
          if (!old || old.locked) continue;
          if (Math.abs(old.x - p0.x) < 1 && Math.abs(old.y - p0.y) < 1) continue;
          moves.push({ id: p0.id, designator: old.designator, x: p0.x, y: p0.y });
        }
        if (!moves.length) {
          if (groupId) { await eda.pcb_Document.rollbackCommandGroup(groupId); groupId = null; }
          await toast("当前布局在「" + dens.label + "」密度下已无安全位移可做。" +
            (legal.unresolved.length ? "\n有 " + legal.unresolved.length + " 个元件因板面拥挤解不开，可把密度调「紧凑」再试。" : ""));
          return;
        }

        for (i = 0; i < moves.length; i++) {
          await eda.pcb_PrimitiveComponent.modify(moves[i].id, { x: moves[i].x, y: moves[i].y });
          for (var ci = 0; ci < state.comps.length; ci++) {
            if (state.comps[ci].id === moves[i].id) { state.comps[ci].x = moves[i].x; state.comps[ci].y = moves[i].y; }
          }
        }

        // 位号：按新坐标重排（或隐藏）。marks 重新读，坐标才是当前的
        var marksNow = await readSilkTexts();
        var desMoved = 0, desFailed = 0, desRotated = 0, desOrientation = "";
        if (mode.mode === "place") {
          var live = state.comps.map(function (c) {
            var mv = null;
            for (var k = 0; k < moves.length; k++) if (moves[k].id === c.id) mv = moves[k];
            if (!mv) return c;
            var copy = {};
            for (var kk in c) if (Object.prototype.hasOwnProperty.call(c, kk)) copy[kk] = c[kk];
            copy.x = mv.x; copy.y = mv.y;
            return copy;
          });
          var plan = null;
          for (var dc = silkGap + 4; dc <= silkGap + 24; dc += 8) {
            plan = planDesignators(live, marksNow, {
              bbox: state.bbox, clearance: dc,
              orientation: cfg.silkOrientation || cfg.desOrientation || "auto"
            });
            if (plan.pairsAfter === 0 && !plan.failed.length) break;
          }
          desMoved = await applyDesignatorPlan(plan, groupId);
          desFailed = plan.failed.length;
          desRotated = plan.rotated;
          desOrientation = plan.orientation === "vertical" ? "竖排" : "水平";
        } else if (mode.mode === "ignore" && mode.hide) {
          await hideDesignators(marksNow, true, groupId);
        }

        // 布线前 DRC：摆放违规就加大间距重排，不把问题带进布线
        var preDrc = await drcResult();
        if (placementDrcBad(preDrc) && attempt < attempts - 1) continue;
        if (placementDrcBad(preDrc)) {
          await toast("摆放未通过 DRC（" + JSON.stringify(summarizeViolations(preDrc)) + "），已回滚。");
          if (groupId) { await eda.pcb_Document.rollbackCommandGroup(groupId); groupId = null; }
          return;
        }

        // 布线：本地网格求解 + 直接调 API 落线（不再调用 EDA 自动布线）；GND 交给铺铜
        var route = null, gndRoute = null, gndInfo = null;
        var split = splitNetsByGround(state.nets);
        try {
          var geomLive = await readRouteGeometry();
          route = await applyLocalRouting(geomLive, split.signal, {
            bbox: state.bbox,
            width: Number(cfg.routeWidth) > 0 ? Number(cfg.routeWidth) : 10,
            clearance: Number(cfg.routeClearance) >= 0 ? Number(cfg.routeClearance) : 8,
            grid: Number(cfg.routeGrid) > 0 ? Number(cfg.routeGrid) : 20,
            layerRules: parseNetLayers(cfg.routeLayerRules)
          });
          if (!route.error && route.errors && route.errors.length && !route.routed) route.error = route.errors.join("；");
        } catch (eRoute) {
          route = { routed: 0, total: 0, failed: [], segments: 0, vias: 0, errors: [String((eRoute && eRoute.message) || eRoute)], error: String((eRoute && eRoute.message) || eRoute) };
        }
        if (cfg.gndPour !== false && split.ground.length) {
          var boardStack = await readBoardStack();
          gndInfo = await ensureGroundInfrastructure({
            net: split.ground[0], cfg: cfg, bbox: state.bbox,
            comps: state.comps.concat(state.obstacles || []), copperLayers: boardStack.copperLayers
          });
        }

        var afterAll = all.map(function (c) {
          var mv = null;
          for (var k = 0; k < moves.length; k++) if (moves[k].id === c.id) mv = moves[k];
          if (!mv) return c;
          var copy = {};
          for (var kk in c) if (Object.prototype.hasOwnProperty.call(c, kk)) copy[kk] = c[kk];
          copy.x = mv.x; copy.y = mv.y;
          return copy;
        });
        var after = costOf(afterAll, state.nets, state.bbox, gap);
        var pairs = 0;
        for (var a1 = 0; a1 < afterAll.length; a1++) {
          for (var b1 = a1 + 1; b1 < afterAll.length; b1++) if (overlaps(afterAll[a1], afterAll[b1], 0)) pairs++;
        }

        out = {
          gap: gap, moves: moves.length, before: before, after: after, pairs: pairs,
          route: route, gndRoute: gndRoute, gnd: gndInfo,
          desMoved: desMoved, desFailed: desFailed,
          desRotated: desRotated, desOrientation: desOrientation,
          unresolved: legal.unresolved.length
        };

        var incomplete = route && !route.error && route.total > 0 && route.routed < route.total;
        if (incomplete && grow && attempt < attempts - 1) continue;
        break;
      }

      if (groupId) await eda.pcb_Document.commitCommandGroup(groupId);
      groupId = null;
      await eda.pcb_Document.save();

      var r1 = out && out.route;
      var routeText = !r1 ? "未布线" : r1.error ? "布线失败" : r1.routed + "/" + r1.total + " 网";
      var g1 = out && out.gnd;
      var gndText = !g1 ? "" :
        "· GND 铺铜 " + (g1.pours + g1.reused) + " 层 / 地孔 " + g1.vias + " 个" +
        (out.gndRoute ? "，补线 " + out.gndRoute.routed + "/" + out.gndRoute.total + " 网" : "") +
        (g1.rebuilt ? "，铜区 " + g1.rebuilt + " 块" : "") + "\n" +
        (g1.errors && g1.errors.length ? "· 注意：" + g1.errors.join("；") + "\n" : "");
      await toast(
        "布局已更新：" + out.moves + " 个元件，间距 " + out.gap + " mil" +
        (mode.mode === "place" ? "，位号" + (out.desOrientation || "水平") + "重排 " + out.desMoved + " 个" +
          (out.desRotated ? "（转向 " + out.desRotated + " 个）" : "") +
          (out.desFailed ? "（" + out.desFailed + " 个实在挤不开）" : "") : "") +
        (mode.mode === "ignore" && mode.hide ? "，已隐藏位号" : "") + "\n" +
        "· 代价 " + out.before.total.toFixed(0) + " → " + out.after.total.toFixed(0) +
        "，重叠 " + out.pairs + " 对\n" +
        "· " + routeText + "\n" + gndText +
        (r1 && !r1.error && r1.total > 0 && r1.routed < r1.total ? "· 仍有未布通的网，可开「布通率不足自动加间距」再跑一次\n" : "") +
        (out.unresolved ? "· " + out.unresolved + " 个元件解不开，保持原位\n" : "") +
        "可 Ctrl+Z 整组撤销。"
      );
    } catch (e) {
      if (groupId) {
        try { await eda.pcb_Document.rollbackCommandGroup(groupId); } catch (e2) {}
      }
      await toast("布局优化失败，已回滚：" + String((e && e.message) || e));
    }
  }

  /**
   * 菜单/面板入口：只统一位号方向。
   * 元件不动；位号在原地（必要时 ±30mil 内避让）转成同向，整组可撤销。
   */
  async function unifyDesignatorDirection() {
    var groupId = null;
    try {
      var state = await collectState();
      var marks = state.silkMarks || (await readSilkTexts());
      var desMarks = [];
      for (var i = 0; i < marks.length; i++) if (marks[i] && marks[i].isDes) desMarks.push(marks[i]);
      if (!desMarks.length) {
        await toast("没读到可见位号，方向统一没有对象。");
        return;
      }

      var cfg = await readCfg();
      var orientation = cfg.silkOrientation || cfg.desOrientation || "auto";
      var silkGap = cfg.silkGap == null ? SILK_GAP : Math.max(0, Number(cfg.silkGap) || 0);
      var plan = planDesignators(state.comps, desMarks, {
        bbox: state.bbox,
        clearance: silkGap + 4,
        padGap: 6,
        orientation: orientation,
        orientationOnly: true
      });

      var g = await eda.pcb_Document.beginCommandGroup("AI布局-统一位号方向");
      groupId = g && g.groupId;
      var n = await applyDesignatorPlan(plan, groupId);
      if (groupId) { await eda.pcb_Document.commitCommandGroup(groupId); groupId = null; }
      await eda.pcb_Document.save();

      var d0 = normalizeOrientation(orientation);
      var finalDir = plan.orientation === "vertical" ? "竖排" : "水平";
      await toast(
        "位号方向：" + finalDir + "统一" + (d0 === "auto" ? "（自动档，水平优先）" : "") + "\n" +
        "· 调整 " + n + " 个，其中转向 " + plan.rotated + " 个\n" +
        "· 原位不动 " + plan.unchanged + " 个" +
        (plan.failed.length ? "，挤不开 " + plan.failed.length + " 个：" + plan.failed.slice(0, 6).join("、") : "") + "\n" +
        (plan.failed.length ? "挤不开的位号保持原样，避免压焊盘/出板框。\n" : "") +
        "可 Ctrl+Z 整组撤销。"
      );
    } catch (e) {
      if (groupId) {
        try { await eda.pcb_Document.rollbackCommandGroup(groupId); } catch (e2) {}
      }
      await toast("统一位号方向失败，已回滚：" + String((e && e.message) || e));
    }
  }

  async function showStackupPlan() {
    try {
      var state = await collectState();
      var boardCtx = await readBoardStack();
      if (boardCtx && boardCtx.copperLayers <= 2) {
        await toast("当前为 " + boardCtx.copperLayers + " 层板。嘉立创受控阻抗从 4 层起，1/2 层板不需阻抗匹配。");
        return;
      }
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
    unifyDesignatorDirection: unifyDesignatorDirection,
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
      pushOut: pushOut,
      boxOf: boxOf,
      overlaps: overlaps,
      overlapAreaOf: overlapAreaOf,
      outOfBoardOf: outOfBoardOf,
      wirelengthOf: wirelengthOf,
      microstripZ0: microstripZ0,
      widthForZ0: widthForZ0,
      striplineZ0: striplineZ0,
      widthForStripline: widthForStripline,
      ellipticK: ellipticK,
      cpwgZ0: cpwgZ0,
      widthForCpwg: widthForCpwg,
      innerDielectricMil: innerDielectricMil,
      diffZ0: diffZ0,
      widthForDiffZ0: widthForDiffZ0,
      ampCapacity: ampCapacity,
      ampMinWidth: ampMinWidth,
      parseNetCurrents: parseNetCurrents,
      ampCheckTraces: ampCheckTraces,
      parseNetlist: parseNetlist,
      parseBom: parseBom,
      verifyNetlistBom: verifyNetlistBom,
      resolveDesTemplate: resolveDesTemplate,
      polygonPoints: polygonPoints,
      padExtent: padExtent,
      readSilkTexts: readSilkTexts,
      markSilk: markSilk,
      silkMatches: silkMatches,
      buildSilkObstacles: buildSilkObstacles,
      applySilkFactor: applySilkFactor,
      attachMarks: attachMarks,
      planDesignators: planDesignators,
      textSize0: textSize0,
      normRot: normRot,
      textBoxAt: textBoxAt,
      normalizeOrientation: normalizeOrientation,
      hitsAny: hitsAny,
      applyDesignatorPlan: applyDesignatorPlan,
      hideDesignators: hideDesignators,
      resolveSilkMode: resolveSilkMode,
      textCenterFromAnchor: textCenterFromAnchor,
      rectOf: rectOf,
      rectHit: rectHit,
      rectInBoard: rectInBoard,
      SILK_FONT: SILK_FONT,
      SILK_GAP: SILK_GAP,
      resolveDensity: resolveDensity,
      DENSITY_PRESETS: DENSITY_PRESETS,
      collectState: collectState,
      readBBox: readBBox,
      readBoardStack: readBoardStack,
      drcResult: drcResult,
      summarizeViolations: summarizeViolations,
      isGroundNet: isGroundNet,
      splitNetsByGround: splitNetsByGround,
      routingPropCandidates: routingPropCandidates,
      routeBoard: routeBoard,
      verifyRoutePlan: verifyRoutePlan,
      readRouteGeometry: readRouteGeometry,
      parseNetLayers: parseNetLayers,
      clearAllRouting: clearAllRouting,
      placeAll: placeAll,
      isChipComponent: isChipComponent,
      chipKeepoutIssues: chipKeepoutIssues,
      plPlacementIssues: plPlacementIssues,
      placementIssues: placementIssues,
      repairPlacement: repairPlacement,
      placementDrcBad: placementDrcBad,
      applyLocalRouting: applyLocalRouting,
      costOf: costOf,
      pourOutline: pourOutline,
      planGroundLayers: planGroundLayers,
      planGroundVias: planGroundVias,
      ensureGroundInfrastructure: ensureGroundInfrastructure,
      copperLayerLabel: copperLayerLabel,
      arcPolyline: arcPolyline,
      directionOf: directionOf,
      summarizeRouting: summarizeRouting,
      routeRate: routeRate,
      MM_TO_MIL_M5: MM_TO_MIL,
      DEFAULT_THRESHOLDS_M5: DEFAULT_THRESHOLDS,
      LIMITATIONS_M5: LIMITATIONS,
      isGroundNetM5: isGroundNetM5,
      groundDomainOf: groundDomainOf,
      chooseReference: chooseReference,
      pointInPolygon: pointInPolygon,
      pointInGroundCopper: pointInGroundCopper,
      segmentCopperRuns: segmentCopperRuns,
      checkReturnCorridors: checkReturnCorridors,
      returnRiskVerdict: returnRiskVerdict,
      checkCoverageAndSplits: checkCoverageAndSplits,
      auditReturnPaths: auditReturnPaths,
      MIN_GAP: MIN_GAP,
      GRID: GRID,
      lib: JLC_LIB
    }
  };

  try { globalThis.edaLayoutAgent = api; } catch (e) {}

  return api;
})();
