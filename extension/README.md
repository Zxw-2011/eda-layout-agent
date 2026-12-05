# AI 布局助手 · 嘉立创 EDA 专业版扩展

叠层感知的「规划 → 布局优化 → 事务提交 → 复验」闭环，挂到 EDA 专业版顶部菜单。
参赛作品：`eda-layout-agent`（嘉立创 EDA AI 生态热身赛 · AI Agent 赛道）

版本 **0.4.0**：带交互面板 + 嘉立创标准层压结构库。

## 面板

「AI 布局助手 → 打开面板」会弹出一个 430×660 的交互面板（`sys_IFrame`），四块内容：

| 区块 | 内容 | 交互 |
| --- | --- | --- |
| 当前板况 | 工程/PCB 名、板框尺寸、元件数、网络数 | 「刷新」重新读取 |
| 叠层与阻抗 | 铜层数、板厚、表层介质厚、介电常数；可切换**嘉立创标准层压结构**并显示逐层材料/厚度 | 选结构 → 输入目标阻抗 → 「计算线宽」→ 输出线宽/反算阻抗/误差 + 工艺可行性结论 |
| 布局优化 | 当前代价 | 设定迭代次数 → 「预览优化」→ 显示代价/线长/重叠/出框的前后对比 → 「应用布局」（可 Ctrl+Z） |
| DRC 体检 | 违规数量与类型归类 | 「运行 DRC」 |

底部状态栏常驻显示最近一次操作结果（就绪 / 计算中 / 成功 / 失败）。

## 菜单项

| 菜单项 | 作用 | 是否改数据 |
| --- | --- | --- |
| 打开面板 | 打开交互面板（主要入口） | 不改 |
| 叠层与阻抗规划（弹窗） | 不开面板时用系统信息框输出同样的叠层/阻抗结论 | 不改（只读） |
| 布局优化（可撤销） | 以「总线长 + 元件重叠 + 出框」为代价函数做模拟退火，先弹确认框，应用时整组包在命令组里 | 改元件坐标（可撤销） |
| 一键体检（DRC + 连通性） | 统计元件/网络数、板框尺寸，跑 DRC 并按违规类型归类 | 不改（只读） |

## 嘉立创层压结构库

面板「叠层与阻抗」下拉可选层压结构，直接沿用嘉立创代号，方便与官方工具对齐。

**命名规则**：`JLC` + 层数(2位) + 板厚(1.6mm 记 `16`) + `1H` + `-` + PP 型号。
例 `JLC04161H-7628` = 4 层 / 1.6mm 板厚 / 外层 PP 用 7628。

已入库 3 个 4 层通用结构（`data/stackups.json`，数据取自嘉立创阻抗计算神器 `tools.jlc.com`）：

| 代号 | 成品板厚 | 外层 PP | 表层介质 | 50Ω 单端线宽（实算） |
| --- | --- | --- | --- | --- |
| JLC04161H-7628 | 1.59mm±10% | 7628 RC49% | 8.28 mil | 13.6 mil（反算 49.91Ω） |
| JLC04161H-3313 | 1.56mm±10% | 3313 RC57% | 3.91 mil | 5.7 mil（反算 49.80Ω） |
| JLC04161H-1080 | 1.52mm±10% | 1080 RC67% | 3.30 mil | 4.6 mil（反算 49.84Ω） |

要点：

- 厚度用嘉立创标注的**压合后**尺寸（mm 为准，mil 由 `mm/0.0254` 换算），不用 PP 供应商标称值
- 阻抗计算取「L1 之后第一层 PP」的厚度作为微带参考厚度
- `dk` 是工程近似（嘉立创神器的 DK 随材料与树脂含量变），面板里已注明，精确值以神器为准
- 数据有两份（`data/stackups.json` 与面板内联），用 `node dev/check-stackups.js` 校验一致性

对比可见层叠结构的影响：同一块板，1.6mm 双层做 50Ω 要 **108 mil** 线宽（实际布不出来），换成 `JLC04161H-1080` 只要 **4.6 mil**。

## 设计要点

1. **先规划后布局**：不是直接调自动布局，而是先用叠层数据算出每个网络该用多宽的线，再在这个约束下优化摆放。
2. **全流程可撤销**：所有写操作都在 `beginCommandGroup` / `commitCommandGroup` 内，异常自动 `rollbackCommandGroup`。
3. **不骗人**：算出来线宽宽到布不下时，明确输出「当前叠层做不了受控阻抗，建议改四层」，而不是硬凑一个数。
4. **预览才落盘**：优化先算不写，用户看到量化改善再点「应用布局」，避免误改。

## 目录结构

```
extension/
├── extension.json        # 扩展清单（uuid / entry / headerMenus / files md5）
├── js/
│   └── index.js          # 入口，定义 var edaEsbuildExportName = { ... }
├── iframe/
│   └── index.html        # 交互面板（内联 CSS/JS，直接调 eda.*）
├── data/
│   └── stackups.json     # 嘉立创层压结构库（权威数据）
├── locales/
│   ├── zh-Hans.json
│   └── en.json
└── dev/
    ├── harness.js         # CLI 验证 harness（不打包进 .eext）
    ├── preview.html       # 面板本地预览（注入 mock eda + 交互自检）
    └── check-stackups.js  # 校验层叠数据两份副本是否一致
```

## 安装

```bash
cd extension
python -c "import hashlib,json,os,zipfile; c=json.load(open('extension.json',encoding='utf-8')); out='../eda-layout-agent-%s.eext'%c['version']; z=zipfile.ZipFile(out,'w',zipfile.ZIP_DEFLATED); [z.write(os.path.join('.',r.lstrip('/').replace('/',os.sep)), r.lstrip('/')) for r in ['extension.json']+list(c['files'])]; z.close(); print(out)"
```

1. 用上面的命令打包（或用仓库里已打好的 `eda-layout-agent-0.4.0.eext`）
2. 嘉立创 EDA 专业版 → 顶部「设置」→「扩展」→「导入扩展」→ 选择该 `.eext`
3. 启用扩展，并**打开「允许外部交互」**（菜单注册与 iframe 需要该权限）
4. 重启编辑器，**PCB 环境 → 顶部菜单「AI 布局助手」→ 打开面板**

> 找不到菜单时检查：①扩展是否已启用；②是否已开启外部交互权限；③当前是否在 PCB 环境（原理图环境也有菜单，但板况读取需要 PCB 文档）。

## 安装后自检

装完跑一条命令就知道成没成：

```bash
L="C:/Users/<user>/AppData/Local/Programs/lceda-pro/lceda-pro.exe"
SID=$("$L" session list | python -c "import sys,json;print([x['sessionId'] for x in json.load(sys.stdin)['value'] if x.get('status')=='alive'][0])")

# 1) 扩展是否注册成功（列表里应出现 4f3c8a2e... 这个 uuid）
"$L" functions "$SID" | python -c "import sys,json;print([e['uuid'] for e in json.load(sys.stdin)['value']])"

# 2) 面板能否打开（期望 opened=true、exists=true）
"$L" invoke --session "$SID" --ext-uuid 4f3c8a2e5b7d4d1c9e6a0b3d8f2a7c51 \
  --code-file extension/dev/verify-live.js
```

判读：

| 现象 | 含义 |
| --- | --- |
| `invoke` 报 extension not found | 扩展没装上，或 uuid 不一致 |
| `opened=false` | 装上了但没开「允许外部交互」 |
| `opened=true` 但 `exists=false` | HTML 路径没打进去（检查包里是否有 `iframe/index.html`） |
| `stack` 为空 | 当前没打开 PCB 文档 |

## 一个已知限制

`openIFrame` 的路径是相对**调用方扩展的包**解析的。所以不能用 `invoke --ext-uuid eda` 去开这个面板——实测会返回 `false` 或挂到超时。面板只能由已安装的本扩展打开。

## 本地预览面板（不用装扩展）

`dev/preview.html` 注入了一套 mock `eda`（含真实工程 `Li555 Breathing LED` 的 18 个元件坐标与网络表），
用任意静态服务器打开即可看界面、点按钮：

```bash
cd extension
python -m http.server 8777 --bind 127.0.0.1
# 浏览器打开 http://127.0.0.1:8777/dev/preview.html
```

页面会在 3 秒后自动依次点击「计算线宽 / 预览优化 / 运行 DRC」，并把结果写进 `document.title`（前缀 `PROBE::`），便于无头校验。

实测（mock 数据）：

```
板况     : 1600 × 1480 mil，18 元件 / 16 网络
叠层     : 2 层，板厚 63.0 mil，介质 59.5 mil，Er 4.50
阻抗     : 50Ω → 108.1 mil，反算 50.02Ω（误差 0.03%），结论"建议改四层"
布局优化 : 代价 19928 → 6376（↓68.0%），重叠 1221 → 0，待移动 18 个
DRC      : 3 条违规（Clearance Error ×2、Connection Error ×1）
```

## CLI 验证（真实工程）

```bash
cd extension
cat js/index.js dev/harness.js > /tmp/verify.js

L="C:/Users/<user>/AppData/Local/Programs/lceda-pro/lceda-pro.exe"
SID=$("$L" open --path "<你的工程>.eprj3" | python -c "import sys,json;print(json.load(sys.stdin)['value']['sessionId'])")
"$L" invoke --session "$SID" --ext-uuid eda --code-file /tmp/verify.js
```

真实叠层下实测：2 层 / 介质 59.45mil / Er 4.5，50Ω 需 108.1mil 线宽 → 结论同上。

## 已知边界

- 布局优化**只动元件位置，不动走线**。应用后必须重新布线，再跑 DRC。这是刻意设计——自动改线会让已经调好的等长/差分对失效。
- 面板里的算法与 `js/index.js` 各有一份（iframe 内联脚本用不了扩展模块的导出）。改动其中一份时另一份需同步。
- 叠层默认取「最靠近表层的那层介质」作为微带参考厚度；四层以上需要按实际层序取对应介质。
- 元件包围盒目前用固定 60mil 半宽估算，未按真实封装尺寸计算，重叠惩罚是近似值。
