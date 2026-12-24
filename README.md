# 叠层感知的布局-布线联合优化 Agent

[![CI](https://github.com/Zxw-2011/eda-layout-agent/actions/workflows/ci.yml/badge.svg)](https://github.com/Zxw-2011/eda-layout-agent/actions/workflows/ci.yml) [![Pages](https://github.com/Zxw-2011/eda-layout-agent/actions/workflows/pages.yml/badge.svg)](https://Zxw-2011.github.io/eda-layout-agent/) [![Release](https://github.com/Zxw-2011/eda-layout-agent/actions/workflows/release.yml/badge.svg)](https://github.com/Zxw-2011/eda-layout-agent/releases) [![License](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](LICENSE) [![PRs Welcome](https://img.shields.io/badge/PRs-welcome-brightgreen.svg)](CONTRIBUTING.md)

> 面向嘉立创 EDA 专业版的「规划 → 布局 → 布线 → 复验」端到端工程闭环工具。
> 给定叠层与阻抗约束，自研求解器完成层序/线宽规划，再用模拟退火优化元件布局，
> 全程以 DRC 违规数、总线长、布通率作为客观验收指标，改版可预览、可回滚、可核验。

`#嘉立创EDA AI生态热身赛` `#嘉立创EDA CLI API AI硬件开发工具生态热身赛`

**在线演示**：https://Zxw-2011.github.io/eda-layout-agent/ —— 无需安装 EDA、无需 API Key，点开即可体验交互（页面数据为 mock；赛事实测证据以 `docs/benchmark-报告.md` 与 `docs/模型兼容性实测.md` 的真实调用版为准）。

> 版本：工具链 **v1.3.0** ／ 编辑器扩展包 **v0.9.19**（全局排布 + 芯片占地禁布 + 固定元件/网络层勾选 + 只跑本地一次完成排布/布线/DRC + 进度只前进不回退 + 异网零重叠 + 分层规则 + 本地网格直连 API + AI 求解 + 高多层 + 位号模板 + BOM/网表核验 + 载流核算 + 阻抗四模型 + 44 种层压结构 + M5 地回流几何走廊审查）。

---

## 一、项目定位

### 解决的痛点

| # | 痛点 | 本工具的做法 |
|---|---|---|
| 1 | 改版无法回滚、假成功（`ok:true` 陷阱） | 所有修改包在 `beginCommandGroup` 内，失败整体 `rollbackCommandGroup`；以 DRC 结果而非 `ok` 字段判定成功 |
| 2 | 叠层/阻抗靠人工经验，与布局割裂 | 叠层规划模块先求解层序/线宽/阻抗，输出作为布局优化的硬约束 |
| 3 | 布局靠手工或盲目自动布局，无量化对标 | 模拟退火优化，目标函数含 DRC 违规、总线长、模块分区惩罚，输出基线 vs 优化对比 |
| 4 | 变更不可核验 | 每步输出结构化变更报告与量化指标，任何第三方可逐项核验 |
| 5 | DRC 违规靠人工逐条修，修完不知道有没有变好 | 自动修复 Agent：违规清单 → 几何修复计划 → 事务提交 → 重新 DRC 复验，解不开就不动 |

### 相对官方 CLI 的技术增量

官方 CLI 已提供自动布线、DRC、导出等**原语**，但不含**求解器**。本项目的自研部分：
- **叠层阻抗规划器**：层数/层序/参考平面/线宽联合求解 + 微带线、带状线、共面波导阻抗计算
- **布局优化器**：模拟退火 + 目标函数 + 约束驱动，而非简单调用自动布局
- **事务护栏层**：在官方命令组之上提供 dry-run 预览、持久快照、可核验变更报告
- **共面波导求解器**：带地/无带地 CPW（AGM 算完全椭圆积分），覆盖内层与射频信号线
- **DRC 违规自动修复**：几何冲突消解 + 事务原子性 + 改后客观复验的闭环

### 赛道

**AI Agent 赛道**（Layout 工程师 AI 助手方向③）。叠层规划作为 Agent 调用的前置工具，
合并为单一项目，符合「一个项目仅选一个赛道」规则。

---

## 二、技术架构

```
用户规格(叠层/阻抗/板框/模块约束)
        │
        ▼
┌───────────────────┐
│ 叠层规划 planner   │  层序求解 + 微带/带状/共面波导阻抗 + 线宽规划
└─────────┬─────────┘
          │ 约束(层序、线宽、阻抗达标)
          ▼
┌───────────────────┐
│ 布局优化 optimizer │  模拟退火布局：目标 = DRC违规 + 总线长 + 分区惩罚
└─────────┬─────────┘
          │ 坐标方案
          ▼
┌───────────────────┐
│ 事务层 transaction │  begin/dry-run/commit/rollback（官方命令组封装）
└─────────┬─────────┘
          │
     ┌────┴─────┐
     ▼          ▼
┌─────────┐ ┌──────────────┐
│ verifier│ │ drc-repair   │  DRC 违规 → 修复计划 → 事务 → 复验
│ 量化对比 │ └──────────────┘
└────┬────┘
     ▼
变更报告 + 验收表 + benchmark / compat 自动化报告
```

### 稳定 API 边界（重要）

全部修改走**文档层稳定 API**，避开 `@alpha` 的 `PCB_Source*`：

- `PCB_PrimitiveComponent.create()/modify()` — 放置/移动元件
- `PCB_Document.importChanges()` / `startAutoRouting({optimization:2})` — 导入变更、自动布线
- `PCB_Document.beginCommandGroup/commitCommandGroup/rollbackCommandGroup` — 官方事务
- `PCB_Drc.check()/checkDetailed()` — DRC 验证
- `EPCB_LayerId` — 叠层枚举（稳定）
- `PCB_Document.getPrimitivesInRegion()` — 区域图元查询（公开版）

> 不直接读写 `.eprj3` 磁盘文件（编辑器双向同步会 corrupt），全程走 API。
> 写回工程规则为「尽力而为」，未覆盖的约束输出为报告供人工确认。

---

## 三、安装与运行

### 环境要求

- Node.js >= 20（本项目核心逻辑零外部依赖）
- 嘉立创 EDA 专业版桌面客户端 **v4.1.118+**（CLI 需 v4.1.70+）
- 一个 AI Agent（Claude Code / WorkBuddy / DeepSeek 等，用于驱动 CLI）

### 安装

```bash
git clone https://github.com/Zxw-2011/eda-layout-agent.git
cd eda-layout-agent
npm install          # 当前无外部依赖，此步仅校验
npm test             # 210 个用例（Mock 模式，无需 EDA 客户端）
```

### 两种运行模式

```bash
# Mock 模式：纯算法验证，不需要 EDA 客户端，用于 CI 和快速迭代
npm run demo:mock

# 真实模式：需要 EDA 客户端 + 一个 .eprj3 工程
node src/index.js --board "C:/work/myboard/myboard.eprj3"
```

### 真实模式前置检查

```bash
# 确认客户端可被检测到（详细见官方 easyeda-cli-skill）
lceda-pro doctor
lceda-pro doc api --class-name PCB_Document --help
```

---

## 四、测试案例

详见 [docs/验收表.md](docs/验收表.md)。测试按模块分组，当前全量 **210 个用例**（下表为代表性命令）：

| 案例 | 命令 | 预期结果 |
|---|---|---|
| 1 规划器 | `npm test -- --test-name-pattern=planner` | 阻抗计算误差 < 5%，层序满足奇偶对称约束 |
| 2 共面波导 | `npm test -- --test-name-pattern=CPW` | AGM 椭圆积分精度、厚基板退化、线宽往返反算误差 < 2% |
| 3 优化器 | `npm test -- --test-name-pattern=optimizer` | 优化后目标函数显著下降，且结果可复现（固定随机种子） |
| 4 事务 | `npm test -- --test-name-pattern=transaction` | 注入失败后状态回滚到基线，无半成品 |
| 5 DRC 修复 | `npm test -- --test-name-pattern=drc` | 违规消解、无解跳过、失败整体回滚、变更报告含理由 |
| 6 扩展内部 | `npm test -- --test-name-pattern=扩展` | 44 个层压结构厚度自洽、板框解析正确、锁定元件不动 |

---

## 五、目录结构

```
eda-layout-agent/
├── README.md
├── package.json
├── .github/workflows/
│   ├── ci.yml                  # 测试 + 层压库校验 + compat + benchmark
│   └── pages.yml               # 在线演示页自动部署
├── src/
│   ├── index.js                # 主入口（CLI）
│   ├── local-router.js         # 本地网格布线器（MST + A*，直连 API 建线）
│   ├── planner.js              # 叠层阻抗规划器（含 CPW）
│   ├── optimizer.js            # 模拟退火布局优化器
│   ├── transaction.js          # 事务引擎（dry-run/commit/rollback）
│   ├── verifier.js             # DRC 验证 + 量化指标
│   ├── drc-repair.js           # DRC 违规自动修复 Agent
│   ├── eda-client.js           # 官方 CLI 适配层（双模式）
│   └── probe.js                # 技术探针：现场探测 doc api 签名
├── tests/
│   ├── planner.test.js
│   ├── cpw.test.js
│   ├── optimizer.test.js
│   ├── transaction.test.js
│   ├── drc-repair.test.js
│   ├── extension.test.js
│   ├── local-router.test.js
│   ├── algorithm-parity.test.js
│   └── fixtures/board.sample.json
├── tools/
│   ├── ai-relay.mjs            # 可选：本机 AI 反代（CORS + Key 托管）
│   ├── providers.mjs           # 11 预设 4 协议共享适配层
│   ├── compat-check.mjs        # 多模型兼容性实测自动化
│   ├── benchmark.mjs           # 一键 benchmark 报告
│   └── build-pages.mjs         # 生成静态演示页
├── site/index.html             # 生成的 GitHub Pages 演示页（勿手改）
├── extension/                  # 嘉立创 EDA 专业版扩展（可导入）
│   ├── extension.json
│   ├── js/index.js
│   ├── iframe/index.html
│   ├── data/stackups.json      # 44 个官方层压结构（单一数据源）
│   ├── dev/                    # harness / mock / 同步与校验脚本
│   └── README.md
├── eda-layout-agent-0.9.11.eext # 可直接导入编辑器的扩展包（本地网格布线 + AI 求解 + GND 铺铜/地孔 + 多层叠层）
└── docs/
    ├── 立项解析.md
    ├── 验收表.md
    ├── 演示脚本.md
    ├── 开发单.md
    ├── 加分项开发清单.md
    ├── 踩坑与解决方案.md
    ├── 模型兼容性实测.md       # 由 compat-check 生成
    ├── benchmark-报告.md       # 由 benchmark 生成
    ├── Pages部署说明.md
    └── 开发进度-v1.0.md        # 本版本变更记录
```

---

## 六、v1.0.0 新增工具链

| 能力 | 命令 | 说明 |
|---|---|---|
| 共面波导求解 | `node --test tests/cpw.test.js` | 带地/无带地 CPW，AGM 椭圆积分，线宽反算自动判定单调方向 |
| DRC 自动修复 | `node --test tests/drc-repair.test.js` | 几何修复计划 + 事务原子性 + 改后复验，解不开就不动 |
| 兼容性实测 | `npm run compat` | 同一版本+同一组样例跑 11 预设，自动填验收表 C 节。密钥只从环境变量读，不入库。离线自测用 `npm run compat:mock`（不计分） |
| Benchmark | `npm run bench` | 生成验收表 B 节四项指标与 diff，固定种子可复现；`--metrics <json>` 注入真实 EDA 实测数据；`--check` 供 CI 判定 |
| CI | 推送自动触发 | 210 测试 + 层压库自洽 + 防漂移 + compat 自测 + benchmark 验收 |
| 在线演示 | Pages 自动部署 | 评审点开链接即可体验，无需装 EDA |

> 完整加分项状态见 [docs/加分项开发清单.md](docs/加分项开发清单.md)，本版变更见 [docs/开发进度-v1.0.md](docs/开发进度-v1.0.md)。

---

## 六·五、v1.1.0 高层语义 MCP 工具

立项交付项「高层语义 MCP 工具」已落地。`bin/mcp-server.js` 是一个标准 MCP Server（stdio / JSON-RPC 2.0，协议 2024-11-05），供 Claude Code / WorkBuddy / Cursor / Cline / Gemini CLI 直接接入。**暴露的是工程语义工具，不是官方 `invoke` 原语的转发壳**——这是相对官方 `--mcp` 的差异化。

| 类别 | 工具 |
|---|---|
| 规划 | `plan_stackup` 层序与线宽求解、`compute_impedance` 阻抗正反算 |
| 优化 | `optimize_layout` 模拟退火布局（固定种子可复现） |
| 事务护栏 | `preview_change` Dry-Run、`commit_change` 提交、`rollback_change` 回滚 |
| 核验 | `verify_board` 四项指标、`repair_drc` 违规修复、`verify_netlist` BOM/网表核验 |
| 其他 | `check_ampacity` 载流核算、`plan_designators` 位号模板、`probe_api` 现场探针 |

```bash
npm run mcp        # Mock 模式：离线，无需 EDA，12 工具全可用
npm run mcp:real   # 真实模式：需本机嘉立创 EDA 专业版
```

各家 Agent 的 `mcp.json` 配置样例、工具清单、真实模式前置条件见 [docs/MCP接入说明.md](docs/MCP接入说明.md)。

> 全量测试 **231/231 通过**（其中 MCP 21/21）。安全：本 Server 不接触任何模型 API Key；密钥由 `compat-check` 单独从环境变量读取，职责分离。

---

## 七、编辑器扩展（插件）

除 CLI Agent 外，本项目同时提供可直接导入嘉立创 EDA 专业版的扩展包 `eda-layout-agent-0.9.11.eext`，
把「板况 / 布线与布通率 / AI 闭环 / GND 铺铜与地孔 / 位号 / 叠层阻抗 / 本地求解 / DRC 体检」做成一个分区可折叠的交互面板。顶部菜单只保留一个「打开面板」入口，避免多入口看起来都像面板。

| 面板区块 | 作用 | 是否改数据 |
| --- | --- | --- |
| 当前板况 | 工程名、板框尺寸、可动/锁定件数、网络数、重叠对数、当前密度、位号模式与方向 | 只读 |
| 一句话优化（AI 闭环） | 写一句目标 → 本地受约束优化 → 应用 → 本地网格布线直连 API 建线 → DRC → 模型求解布局/走线（校验后落盘）→ 复验；收敛才汇报，一键回滚 | 改坐标（可撤销） |
| 叠层与阻抗 | 内置 44 个嘉立创官方层压结构（2/4/6/8 层，`JLC04161H-7628` 这一套代号），按逐层压合厚度与官方 dk 反解单端/差分线宽；**仅 4 层及以上显示**，1/2 层板自动隐藏 | 只读 |
| 本地求解 | 不调 AI 的纯算法路径，同样受位移上限与重叠硬约束；可开「布通率不足加间距重排」 | 改坐标（可撤销） |
| DRC 体检 | `checkDetailed` 分组统计，只列 count>0 的类 | 只读 |

AI 定位是**优化而非重排**：单件位移 ≤120mil、重叠是硬约束、锁定件与连接器不动、AI 只返回 `dx/dy` 增量（≤maxShift/2、最多 4 条，且只能动白名单里的元件），
既省 token（一次审核 ≈0.8k tokens，而非全量坐标），也不会把整板推翻。

模型接入是通用的：11 个预设覆盖 `openai / anthropic / gemini / ollama` 四种协议，
可自定义 base、模型名、Key、超时与任意请求头；温度 / top_p / 最大长度交回厂商默认，不写死在界面里。
某家 CORS 被拦时可切 `tools/ai-relay.mjs` 本机反代（默认只放行内置厂商 + 本地 Ollama，自定义端点用 `--allow host` 追加白名单）。

**位号是真的会动**：位号不是自由文本，而是 `pcb_PrimitiveAttribute`（key=Designator，丝印层 3/4），
所以能按文字外框算出真实占位，再逐个挪到元件四周不压焊盘、不压别人位号、不出板的位置。
还可单独执行「统一位号方向」：全板水平 / 竖直 / 自动（优先水平，放不下才整板竖排），
原位能转就原地转，必要时只在 ±30mil 内避让，元件不动、整组可撤销
（见 `docs/踩坑与解决方案.md` 8.20~8.24）。

**不再调用 EDA 自动布线**：信号网由 `src/local-router.js` 的 A* 网格布线器求解（8 方向、换层过孔、按层障碍），
`applyLocalRouting()` 删除目标网络旧线后直接调用 `pcb_PrimitiveLine.create` / `pcb_PrimitiveVia.create` 建线与打孔；
GND 不参与信号布线，由顶/底（4 层以上可选内层）铺铜与可调网格地孔阵列（默认 250mil、12/24mil）连通，
地孔落点避开焊盘、走线与全部已有过孔。AI 模式由模型求解布局与走线，经 `legalize` / `verifyRoutePlan` 校验后才落盘，剩余网络本地补齐。
布局把既有过孔/独立焊盘/插件孔当固定障碍并加位移惩罚，避免压孔与整板洗乱（见 `docs/踩坑与解决方案.md` 8.29）。

**面板里能看各层怎么走**：读取导线/圆弧/过孔，按铜层着色画 SVG 走线图，逐层统计横/竖/斜长度占比；
布局代价、重叠对数与信号 / GND 补线 / 综合布通率同屏显示，可切单层查看（见 8.27）。

两种模式：**重排位号**（默认，元件间距 ×1.4 给文字让位）/ **不管位号**（可勾「隐藏位号」，等效删位号但可撤销），
另有历史行为「折进占位」。挤不开的位号留原位并在指标里报数，绝不甩到板外。

**布通率不足自动重排**：本地模式下若本地网格布线没到 100%，复位后把间距 ×1.35 重排重布，最多 N 次（默认 2）。

**解不开就不动**：合法化推不开的元件保持原位，绝不硬塞——应用前会再按最终坐标数一遍重叠，
确认是 0 才动手，界面同时显示「解不开 N 个」。

层压库只有 `extension/data/stackups.json` 一个数据源，`node extension/dev/sync-stackups.js` 生成扩展内联副本并回写 md5，
`--check` 模式可用于 CI 防漂移。

不装扩展也能看界面：`node extension/dev/make-preview.js` 生成 `extension/dev/preview.html`（真实面板 + mock 数据），
`extension/dev/autotest.html` 会自动点按钮并把读数写进 DOM，可无头验收。

安装与验证方法见 [extension/README.md](extension/README.md)。


---

## 八、参与贡献与仓库设施

- **PR 流程**：从 `main` 切分支开发，提 PR（自动带模板）→ CI 全绿后合并；规范见 [CONTRIBUTING.md](CONTRIBUTING.md)。
- **Issue 模板**：Bug 报告 / 功能建议（`.github/ISSUE_TEMPLATE/`），安全漏洞请走私密报告（[SECURITY.md](SECURITY.md)）。
- **CI**：`.github/workflows/ci.yml` 跑全量测试、层压库校验与防漂移、多模型自测、Benchmark 判定，并上传核验产物。
- **代码安全**：CodeQL 静态分析 + Dependabot 自动依赖更新（GitHub Actions / npm）。
- **发布**：推送 `v*` 标签触发 `release.yml`，自动校验 md5、打包 `.eext` 并创建 GitHub Release。
- **在线演示**：`pages.yml` 在 `main` 更新后自动部署 GitHub Pages。
- **变更记录**：[CHANGELOG.md](CHANGELOG.md)；许可证：[Apache-2.0](LICENSE)。

`#嘉立创EDA AI生态热身赛`
