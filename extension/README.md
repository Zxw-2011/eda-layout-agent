# AI 布局助手 · 嘉立创 EDA 专业版扩展

叠层感知的「规划 → 布局优化 → 事务提交 → 复验」闭环，挂到 EDA 专业版顶部菜单。
参赛作品：`eda-layout-agent`（嘉立创 EDA AI 生态热身赛 · AI Agent 赛道）

版本 **0.5.0**：带交互面板 + 21 个嘉立创官方层压结构 + 锁定元件保护 + DRC 明细。

## 面板

「AI 布局助手 → 打开面板」会弹出一个 460×700 的交互面板（`sys_IFrame`），四块内容：

| 区块 | 内容 | 交互 |
| --- | --- | --- |
| 当前板况 | 工程/PCB 名、板框尺寸、元件数（含锁定数）、网络数 | 「刷新」重新读取 |
| 叠层与阻抗 | 铜层数、成品板厚、外层参考介质、Er；可切换**嘉立创官方层压结构**并显示逐层材料/厚度/dk | 选结构自动重算 → 输入单端/差分目标阻抗与线间距 → 「计算」→ 线宽、换算 mm、反算阻抗 + 工艺可行性结论 |
| 布局优化 | 当前代价 | 设定迭代次数 → 「预览」→ 代价/线长/重叠/出框前后对比 → 「应用」（可 Ctrl+Z） |
| DRC 体检 | 违规类型与数量、state、检查时间 | 「运行 DRC」 |

底部状态栏常驻显示最近一次操作结果（就绪 / 计算中 / 成功 / 失败）。

## 菜单项

| 菜单项 | 作用 | 是否改数据 |
| --- | --- | --- |
| 打开面板 | 打开交互面板（主要入口），已开则直接显示 | 不改 |
| 叠层与阻抗规划（弹窗） | 不开面板时用系统信息框输出单端 + 差分线宽与结论 | 不改（只读） |
| 布局优化（可撤销） | 以「总线长 + 元件重叠 + 出框」为代价函数做模拟退火，先弹确认框，应用时整组包在命令组里 | 改元件坐标（可撤销） |
| 一键体检（DRC + 连通性） | 叠层 + 元件/网络/板框 + DRC 分组统计 | 不改（只读） |

## 嘉立创层压结构库

面板「叠层与阻抗」下拉按 **2 层 / 4 层 / 6 层** 分组，直接沿用嘉立创代号，方便与官方工具对齐。

**命名规则**：`JLC` + 层数(2位) + 成品板厚(1.6mm 记 `16`) + 外层铜厚代号(`1`=1oz) + `H` + `-` + PP 型号 + 变体后缀。
例 `JLC04161H-7628` = 4 层 / 1.6mm / 外层 1oz / 表层 PP 用 7628。

已入库 **21 个结构 / 197 层**（`data/stackups.json`），数据逐层抄自嘉立创官方层压表：

| 代号 | 层数 | 成品板厚 | 表层介质 | Er | 50Ω 单端 | 90Ω 差分(间距 6mil) |
| --- | --- | --- | --- | --- | --- | --- |
| JLC02161H | 2 | 1.600mm | 60.24 mil | 4.60 | 108.3 mil ⚠ | 45.7 mil |
| JLC04161H-7628 | 4 | 1.586mm | 8.28 mil | 4.40 | 13.7 mil | 10.3 mil |
| JLC04161H-7628A | 4 | 1.554mm | 11.59 mil | 4.27 | 20.3 mil | 13.4 mil |
| JLC04161H-7628B | 4 | 1.605mm | 21.75 mil | 4.35 | 39.2 mil | 21.0 mil |
| JLC04161H-7628C/E/F/G | 4 | 1.54~1.64mm | 16.9~25.5 mil | 4.33~4.40 | 29.8~45.9 mil | 17.3~23.5 mil |
| JLC04161H-3313 / 3313A | 4 | 1.56~1.58mm | 3.91 / 8.13 mil | 4.10 | 5.8 / 14.0 mil | 5.7 / 10.6 mil |
| JLC04161H-1080 / 1080A | 4 | 1.49~1.52mm | 3.01 / 6.31 mil | 3.91 | 4.2 / 10.8 mil | 4.5 / 9.0 mil |
| JLC04161H-2116 / 2116A/B/C | 4 | 1.57~1.63mm | 4.58~18.05 mil | 4.06~4.31 | 7.1~32.5 mil | 6.6~18.6 mil |
| JLC06161H-3313 / 1080 / 1080A | 6 | 1.54~1.59mm | 3.01~3.91 mil | 3.91~4.10 | 4.2~5.8 mil | 4.5~5.7 mil |
| JLC06161H-7628 / 7628D | 6 | 1.55~1.59mm | 8.28~16.87 mil | 4.40 | 13.7~29.8 mil | 10.3~17.3 mil |

要点：

- 厚度用嘉立创标注的**压合后**尺寸（mm 为准，mil 由 `mm/0.0254` 换算），不用 PP 供应商标称值
- `dk` 取官方表：7628=4.4、3313=4.1、1080=3.91、2116=4.16、芯板=4.6、阻焊=3.8
- 外层参考介质 = L1 到 L2 之间所有介质厚度之和，Er 按厚度加权（多层 PP 结构不会只取第一层）
- 数据只在 `data/stackups.json` 维护，扩展内联副本由 `node dev/sync-stackups.js` 生成，`--check` 模式可做 CI 校验

对比可见层叠结构的影响：同一块板，1.6mm 双层做 50Ω 要 **108 mil** 线宽（实际布不出来），换成 `JLC04161H-1080` 只要 **4.2 mil**。

## 设计要点

1. **先规划后布局**：不是直接调自动布局，而是先用叠层数据算出每个网络该用多宽的线，再在这个约束下优化摆放。
2. **全流程可撤销**：所有写操作都在 `beginCommandGroup` / `commitCommandGroup` 内，异常自动 `rollbackCommandGroup`。
3. **锁定件不动**：`getState_PrimitiveLock` 为真的元件当作固定锚点，避免把连接器、安装孔挪走。
4. **真实占位**：元件没有 bbox 接口，用焊盘并集 + 旋转折算真实半宽半高，重叠惩罚才有意义。
5. **不骗人**：算出来线宽宽到布不下时，明确输出「当前叠层做不了受控阻抗，建议改四层」，而不是硬凑一个数。
6. **预览才落盘**：优化先算不写，用户看到量化改善再点「应用」，避免误改。

## 目录结构

```
extension/
├── extension.json        # 扩展清单（uuid / entry / headerMenus / files md5）
├── js/
│   └── index.js          # 入口，定义 var edaEsbuildExportName = { ... }
├── iframe/
│   └── index.html        # 交互面板（内联 CSS/JS，直接调 eda.*）
├── data/
│   └── stackups.json     # 嘉立创层压结构库（唯一数据源）
├── locales/
│   ├── zh-Hans.json
│   └── en.json
└── dev/                  # 全部不打包进 .eext
    ├── harness.js         # CLI 验证 harness
    ├── verify-live.js     # 安装后自检
    ├── sync-stackups.js   # JSON → 内联副本 + 回写 md5
    ├── check-stackups.js  # 层压库数据自洽校验
    ├── mock-eda.js        # 预览用 mock
    ├── make-preview.js    # 生成 preview.html
    ├── autotest.html      # 面板自动点按钮验收
    └── preview.html       # 生成物（勿手改）
```

## 安装

```bash
cd extension
python -c "import hashlib,json,os,zipfile; c=json.load(open('extension.json',encoding='utf-8')); out='../eda-layout-agent-%s.eext'%c['version']; z=zipfile.ZipFile(out,'w',zipfile.ZIP_DEFLATED); [z.write(os.path.join('.',r.lstrip('/').replace('/',os.sep)), r.lstrip('/')) for r in ['extension.json']+list(c['files'])]; z.close(); print(out)"
```

1. 用上面的命令打包（或直接用仓库里打好的 `.eext`）
2. 嘉立创 EDA 专业版 → 顶部「设置」→「扩展」→「导入扩展」→ 选择该 `.eext`
3. 启用扩展，并**打开「允许外部交互」**（菜单注册与 iframe 需要该权限）
4. 重启编辑器，**PCB 环境 → 顶部菜单「AI 布局助手」→ 打开面板**

> 找不到菜单时检查：①扩展是否已启用；②是否已开启外部交互权限；③当前是否在 PCB 环境（原理图环境也有菜单，但板况读取需要 PCB 文档）。

## 安装后自检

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

另外窗口 ID 只能是字母数字下划线：EDA 的窗口全名是 `<扩展uuid>.<窗口id>`，`.` `|` `/` `\` `#` `@` 和空格都会报错。

## 本地预览面板（不用装扩展）

`dev/make-preview.js` 把真实面板搬出来，只在 `<body>` 后注入 mock `eda`（18 个元件的真实坐标与网络表），保证预览页与真实面板零漂移：

```bash
cd extension
node dev/make-preview.js
python -m http.server 8777 --bind 127.0.0.1
# 浏览器打开 http://127.0.0.1:8777/dev/preview.html
```

自动验收（无头跑，点按钮抓读数）：

```bash
"/c/Program Files (x86)/Microsoft/Edge/Application/msedge.exe" --headless=new --disable-gpu \
  --virtual-time-budget=12000 --window-size=1400,1000 --dump-dom \
  "http://127.0.0.1:8777/dev/autotest.html" | grep -o "PROBE::[^<]*"
```

实测（mock 数据）：

```
板况     : 1600 × 1480 mil，18 元件（锁定 1）/ 16 网络
当前叠层 : 2 层，板厚 63.0 mil，外层介质 59.4 mil，Er 4.50
阻抗     : 50Ω → 108.1 mil，90Ω 差分(6mil) → 46.1 mil；结论"建议改四层"
切 1080  : 4 层，外层介质 3.0 mil，Er 3.91，50Ω → 4.2 mil，7 行层表
布局优化 : 当前代价 12919 → 预览后 ↓49.2%，待移动 18 个
DRC      : Clearance Error ×2、Connection Error ×1（count=0 的类已过滤）
```

## CLI 验证（真实工程）

```bash
cd extension
cat js/index.js dev/harness.js > /tmp/verify.js

L="C:/Users/<user>/AppData/Local/Programs/lceda-pro/lceda-pro.exe"
"$L" invoke --session <sid> --ext-uuid eda --code-file /tmp/verify.js --timeout 120000
```

真实工程实测：

```
boardStack : 2 层，63 mil，介质 59.4 mil，Er 4.5
state      : 18 元件（锁定 0）/ 18 网络，板框 1600 × 1480 mil
实占位     : BT1 211×188 mil，C1/C2/C3 17.7×43.3 mil，D1 47.2×15.9 mil
optimize   : 14763 → 7908（↓46.4%），可动 18
drc        : state=passed，total=0，failedRules=0
```

## 已知边界

- 布局优化**只动元件位置，不动走线**。应用后必须重新布线，再跑 DRC。这是刻意设计——自动改线会让已经调好的等长/差分对失效。
- 面板里的算法与 `js/index.js` 各有一份（iframe 内联脚本用不了扩展模块的导出）。改动其中一份时另一份需同步，`dev/autotest.html` 与 `dev/harness.js` 分别守住两边。
- 阻抗只算**外层微带**（单端 + 边耦合差分）。内层带状线、共面波导尚未实现。
- 微带式是 IPC-2141 简化式 + 边耦合近似，用于选线宽足够；投产前建议用嘉立创阻抗神器复核。
