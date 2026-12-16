# AI 布局助手 · 嘉立创 EDA 专业版扩展

**一句话下目标 → 本地受约束优化 → 大模型审核微调 → 自动布线 → DRC 复验 → 不达标回灌**，
改完才汇报，全程可回滚。参赛作品：`eda-layout-agent`（嘉立创 EDA AI 生态热身赛 · AI Agent 赛道）

版本 **0.9.0**。

---

## 一、定位：做「优化」，不做「重排」

这条线写死在代码里，不是提示词里的一句口号：

| 约束 | 实现位置 | 效果 |
|---|---|---|
| 单件最大位移 | `anneal({ maxShift })`，候选点越界即夹回 | 默认 120mil，元件只会在原位附近微调 |
| 重叠硬约束 | 每次试探移动先判 `collides()`，重叠直接回退 | 输出不可能出现"挤成一坨" |
| 锁定件不动 | `getState_PrimitiveLock` + 连接器（J/P/USB/DC/BT/CN/X 开头）默认锁定 | 接口、安装孔不会被挪走 |
| 板内约束 | `clampInto()` 按半宽 + 边距夹取 | 不会出框 |
| 网格吸附 | 5mil 栅格 | 便于后续布线 |
| AI 只做增量 | 提示词要求 `dx/dy` 增量、≤maxShift/2、最多 6 条 | AI 拿到的是"变更清单"不是全图，无法大改 |

> 本地算法先跑，AI 只负责"审 + 微调"。这样既省 token（一次审核 ~800 tokens，不是全量坐标），
> 也不会因为模型胡来把整块板子推翻。

---

## 二、一句话闭环怎么跑

```
用户输入目标（例：把电源部分收拢，USB 附近别放高器件，尽量少动）
        │
   ①    ├─ 本地约束退火（重叠硬约束 + 单件 ≤ maxShift）→ 变更清单
        │
   ②    ├─ 应用（命令组，可 Ctrl+Z）→ 自动布线（清旧线）→ DRC
        │
   ③    ├─ DRC 未达标 → 把「目标 + 变更清单 + DRC 分组 + 重叠对数」发给模型
        │    模型只回 {approve, issues[], tweaks[{designator,dx,dy}]}
        │    → 夹到 ≤maxShift/2 → 几何合法化（去重叠/夹板内）→ 应用 → 再布线 → 再 DRC
        │    （最多 maxRounds 轮，默认 2）
        │
   ④    └─ 收敛（DRC 0 违规且 0 重叠）或轮次用尽 → 才把结论写到状态栏与结果卡
```

面板里有一个实时日志，四步分别打 `①②③④`，用户能看清 AI 到底改了什么、每轮 DRC 怎么变。

**回滚防线**：第一次应用前会快照全部坐标，面板「回滚」一键还原；中途每步都在命令组里，EDA 的 Ctrl+Z 也能逐组撤销。

---

## 三、多模型接入（通用，不绑定某一家）

面板「模型」下拉内置 11 个预设，按各家官方文档的差异做了 4 种协议适配（`openai / anthropic / gemini / ollama`）：

| 预设 | 风格 | 默认 Base | 协议要点 |
|---|---|---|---|
| DeepSeek | openai | `https://api.deepseek.com` | `Authorization: Bearer`，`/chat/completions` |
| OpenAI | openai | `https://api.openai.com/v1` | 同上，支持 `response_format` |
| Moonshot Kimi | openai | `https://api.moonshot.cn/v1` | 同上 |
| 智谱 GLM | openai | `https://open.bigmodel.cn/api/paas/v4` | 同上 |
| 通义千问 | openai | `https://dashscope.aliyuncs.com/compatible-mode/v1` | 兼容模式端点 |
| 硅基流动 | openai | `https://api.siliconflow.cn/v1` | 同上 |
| 火山方舟 | openai | `https://ark.cn-beijing.volces.com/api/v3` | 模型名填 ep-xxx 或 doubao-* |
| Anthropic Claude | anthropic | `https://api.anthropic.com` | `x-api-key` + `anthropic-version: 2023-06-01`，`system` 独立字段，`/v1/messages` |
| Google Gemini | gemini | `https://generativelanguage.googleapis.com/v1beta` | `models/{model}:generateContent?key=`，`systemInstruction` + `generationConfig` |
| 本地 Ollama | ollama | `http://127.0.0.1:11434` | `/api/chat`，`stream:false`，`format:"json"` |
| 自定义 | openai | 手填 | 任何 OpenAI 兼容网关（vLLM / LM Studio / one-api / new-api…） |

可调参数：超时（秒）、自定义请求头（JSON，可加 `X-Api-Version` 之类）。

**温度 / top_p / 最大长度一律用厂商默认**，界面不再暴露。原因很实际：各家默认值和字段名都在变
（`max_tokens` / `max_output_tokens` / `num_predict` / 必填与非必填各不相同），写死反而制造维护负担；
Anthropic 的 `max_tokens` 属于必填项，内部固定 4096，不算可调参数。

**两种连接方式**：

- **直连**（默认）：扩展直接用 `eda.sys_ClientUrl.request` 调厂商接口。EDA 已允许扩展联网，多数厂商能通。
- **经本机中转**：若某家不返回 `Access-Control-Allow-Origin` 被浏览器拦，勾上「经本机中转」，
  用 `node tools/ai-relay.mjs` 起个本地反代（`POST /proxy` 只放行内置厂商与本地 Ollama 白名单，重编码路径后转发；自定义端点需加 `--allow host`，Key 可留在本机）。

---

## 四、为什么不是"直接把板子丢给 AI"

1. **Token**：18 个元件的全量坐标 + 网络表 ≈ 3~4k tokens；本方案只发变更清单 + DRC 摘要 ≈ 0.8k。
2. **可靠性**：模型给的绝对坐标经常越界/重叠，本地合法化能兜住，但仍不如"只让它给增量"稳。
3. **可解释**：每次改动都能追到"本地优化"还是"AI 微调"，日志里逐条列出。
4. **不失控**：位移上限 + 锁定件 + 硬重叠，三道闸门保证 AI 想大改也改不动。

---

## 五、位号与摆放密度

### 位号是「属性图元」，不是自由文本

这是本项目最容易搞错的地方，写在这里省得再踩：

| 走错的 | 正确的 |
|---|---|
| `eda.pcb_PrimitiveText`（不存在） | `eda.pcb_PrimitiveAttribute` |
| 图层 1 / 2 | 丝印是 **3（顶）/ 4（底）** |
| 文字坐标 = 左上角 | 坐标是锚点，方向由 `alignMode` 决定 |

位号是 `key = "Designator"` 的属性，挂在器件下（`getState_ParentPrimitiveId`），
带 `x / y / alignMode / fontSize / rotation`。所以它既能算占位，也能**真的挪**：

```js
await eda.pcb_PrimitiveAttribute.modify(id, { x, y, alignMode: 5 });  // 挪到中心对齐
await eda.pcb_PrimitiveAttribute.modify(id, { valueVisible: false }); // 隐藏（可撤销）
```

### 两种模式（外带一个旧行为）

| 模式 | 元件占位 | 位号 | 适合 |
|---|---|---|---|
| **重排位号**（默认） | 只算焊盘，间距 ×1.4 给文字让位 | 逐个挪到元件四周不压焊盘/不压别人位号/不出板的位置 | 板面宽松、要丝印清晰 |
| **不管位号** | 只算焊盘 | 不动，可勾「隐藏位号」 | 位号交给后期人工/工厂，先保证布局与布线 |
| **折进占位**（旧） | 位号外框并进元件包络 | 不动 | 只有历史习惯，别用了 |

「隐藏位号」是 `valueVisible = false`，等效删位号但**可撤销、不丢属性**，出生产文件不受影响。

位号排布的候选顺序：原位 → 下/上/右/左 → 四角 → 更外两圈；每个候选都要过三关
（不出板 / 不压任何焊盘 / 不压已放置的位号，留「位号间距」）。挤不开就留原位，
面板指标会写「N 个未竟」，绝不会把文字甩到板外。

### 摆放密度（元件之间）

| 档位 | 最小间距 | 适合 |
|---|---|---|
| 宽松 | 36mil | 手焊、调试 |
| 标准 | 20mil | 默认 |
| 紧凑 | 10mil | 板面紧张 |
| 极密 | 4mil | 只看焊盘 |

「最小间距」可直接填数值（自动切「自定义」）。重排位号模式下，实际用于布局的间距是
`最小间距 × 1.4`，面板日志里会写成 `间距 28 mil`，免得你以为配置没生效。

### 布通率不足就加间距重排（仅本地）

勾上「布通率<100% 加间距重排」并给次数（默认 2），本地模式会：

```
跑一轮布局 → 布线 → 若 successNets/totalNets < 1
   → 复位元件到快照、位号回原位并恢复可见
   → 间距 ×1.35
   → 重排 → 再布线（最多 N 次）
```

判定用 `successNetsCount / totalNetsCount`，不看 `success` 字段（部分版本恒为 true）。
调 AI 时这条不生效——AI 模式下由模型看 DRC 与布通情况做微调，本地只做几何护栏。

---

## 六、面板其余功能

| 区块 | 内容 |
|---|---|
| 当前板况 | PCB/板框/可动与锁定件数/网络数、**含丝印重叠对数**、当前摆放密度 |
| 布线与布通率 | 各铜层走线 SVG（按层着色、可切单层）；横/竖/斜占比、线段/圆弧/长度/过孔数；信号/GND/综合布通率与布局代价同屏 |
| GND 铺铜与地孔 | 布线排除 GND；顶/底（4 层+可选内层）GND 铺铜；地孔阵列避开焊盘/走线/已有孔；仅补铜皮够不到的地脚；可单独执行 |
| 叠层与阻抗 | 44 个嘉立创官方层压结构（2/4/6/8 层），逐层材料/厚度/dk；单端 + 差分线宽反解；仅 4 层以上显示 |
| 本地求解 | 不调 AI 的纯算法路径，预览 / 应用（同样受 maxShift 与重叠约束） |
| DRC 体检 | `checkDetailed` 分组统计，只列 count>0 的类 |

菜单只保留一个入口：「打开面板」。
面板分区可折叠/一键展开收起：布线与布通率、AI 闭环、GND 铺铜与地孔、叠层与阻抗、本地求解、DRC 体检。
1/2 层板自动隐藏阻抗分区（嘉立创受控阻抗从 4 层起），4 层及以上才提供阻抗计算。
面板里还有「位号方向」下拉（自动/水平/竖直）与「只统一方向」按钮：只改位号，不动元件，整组可撤销。

---

## 七、安装与验证

```bash
cd extension
python -c "import json,os,zipfile; c=json.load(open('extension.json',encoding='utf-8')); out='../eda-layout-agent-%s.eext'%c['version']; z=zipfile.ZipFile(out,'w',zipfile.ZIP_DEFLATED); [z.write(os.path.join('.',r.lstrip('/').replace('/',os.sep)), r.lstrip('/')) for r in ['extension.json']+list(c['files'])]; z.close(); print(out)"
```

1. EDA 专业版 → 设置 → 扩展 → 导入扩展 → 选 `.eext`
2. 启用扩展，打开「允许外部交互」
3. PCB 环境 → 顶部菜单「AI 布局助手」→ 打开面板
4. 面板里选模型、填 Key → 测连接 → 写一句目标 → 「开始闭环优化」

离线看界面：

```bash
node extension/dev/make-preview.js
python -m http.server 8781 --bind 127.0.0.1
# http://127.0.0.1:8781/dev/preview.html
```

无头验收（自动填 Key、点测连接、跑闭环、点回滚，把读数写进 DOM）：

```bash
"/c/Program Files (x86)/Microsoft/Edge/Application/msedge.exe" --headless=new --disable-gpu \
  --virtual-time-budget=22000 --window-size=1400,1300 --dump-dom \
  "http://127.0.0.1:8781/dev/autotest.html" | grep -o "PROBE::[^<]*"
```

---

## 八、目录结构

```
extension/
├── extension.json          # 清单（uuid / entry / headerMenus / files md5）
├── js/index.js             # 入口：菜单、读板况、本地求解（重叠硬约束 + maxShift）
├── iframe/index.html       # 面板：多模型适配 + 一句话闭环 + 叠层/DRC
├── data/stackups.json      # 嘉立创层压结构库（唯一数据源）
└── dev/                    # 不打包
    ├── harness.js          # 真实 EDA 回归（重叠/合法化/退火/DRC）
    ├── mock-eda.js         # 预览用 mock（含模拟模型回复与布线）
    ├── make-preview.js     # 由真实面板生成 preview.html
    ├── autotest.html       # 面板自动点按钮验收
    ├── sync-stackups.js    # JSON → 内联副本 + md5
    └── check-stackups.js   # 层压库数据自洽校验
tools/ai-relay.mjs          # 可选：本机反代（CORS + Key 托管）
```

---

## 九、已知边界

- 元件移动后旧走线一定失效，所以面板默认勾「自动重新布线」；`autoRouting` 在大板上可能跑几分钟（EDA 内部 15 分钟硬上限）。
- AI 只做微调，不负责层叠/规则变更；层叠与阻抗是本地求解的输入。
- 阻抗支持四种模型并可按模型筛选：表层微带、表层差分、内层带状线、表层带地共面波导（CPWG）；内层参考面间距自动从第 2/3 层铜之间介质求出，也可手动输入覆盖。投产前仍建议用嘉立创阻抗神器复核。
- 面板与入口各有一份算法（iframe 内联脚本无法 import 扩展模块），由 `dev/autotest.html` 与 `dev/harness.js` 分别守住两侧。
