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
          rect = {
            x0: c.x - (c.padL == null ? c.hw || 0 : c.padL),
            x1: c.x + (c.padR == null ? c.hw || 0 : c.padR),
            y0: c.y - (c.padB == null ? c.hh || 0 : c.padB),
            y1: c.y + (c.padT == null ? c.hh || 0 : c.padT)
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
      vias: 0, viaPlan: null, errors: []
    };
    var cfg = opt.cfg || {};
    if (!res.net) return res;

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
        var vv = (await eda.pcb_PrimitiveVia.getAll(res.net)) || [];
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
      res.viaPlan = { candidates: plan.candidates, blocked: plan.blocked, pitch: plan.pitch };
      for (var m = 0; m < plan.vias.length; m++) {
        var v = plan.vias[m];
        try {
          await eda.pcb_PrimitiveVia.create(v.net, v.x, v.y, v.hole, v.diameter);
          res.vias++;
        } catch (e8) {
          if (res.errors.length < 4) res.errors.push("地孔 " + v.x + "," + v.y + " 创建失败");
        }
      }
      if (res.vias && eda.pcb_PrimitivePour && eda.pcb_PrimitivePour.rebuildAllCopperRegions) {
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
          var plan = planDesignators(live, marksNow, {
            bbox: state.bbox, clearance: silkGap + 4,
            orientation: cfg.silkOrientation || cfg.desOrientation || "auto"
          });
          desMoved = await applyDesignatorPlan(plan, groupId);
          desFailed = plan.failed.length;
          desRotated = plan.rotated;
          desOrientation = plan.orientation === "vertical" ? "竖排" : "水平";
        } else if (mode.mode === "ignore" && mode.hide) {
          await hideDesignators(marksNow, true, groupId);
        }

        // 布线：信号网单独布；GND 交给铺铜，只补铺铜够不到的地焊盘
        var route = null, gndRoute = null, gndInfo = null;
        var split = splitNetsByGround(state.nets);
        if (eda.pcb_Document.autoRouting) {
          route = await autoRoutingWithFallback(routingPropCandidates({
            mode: "remove", signal: split.signal, ground: split.ground,
            skipGround: cfg.gndSkip !== false
          }));
          if (cfg.gndPour !== false && split.ground.length) {
            // 必须放在 remove 布线之后：否则下一轮 remove 会把新建地孔清掉
            var boardStack = await readBoardStack();
            gndInfo = await ensureGroundInfrastructure({
              net: split.ground[0], cfg: cfg, bbox: state.bbox,
              comps: state.comps, copperLayers: boardStack.copperLayers
            });
            if (cfg.gndRepair !== false && !route.error) {
              gndRoute = await autoRoutingWithFallback(routingPropCandidates({
                mode: "keep", ground: split.ground, repair: true
              }));
            }
          }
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
      pourOutline: pourOutline,
      planGroundLayers: planGroundLayers,
      planGroundVias: planGroundVias,
      ensureGroundInfrastructure: ensureGroundInfrastructure,
      copperLayerLabel: copperLayerLabel,
      arcPolyline: arcPolyline,
      directionOf: directionOf,
      summarizeRouting: summarizeRouting,
      routeRate: routeRate,
      MIN_GAP: MIN_GAP,
      GRID: GRID,
      lib: JLC_LIB
    }
  };

  try { globalThis.edaLayoutAgent = api; } catch (e) {}

  return api;
})();
