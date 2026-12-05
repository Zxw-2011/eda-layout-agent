# AI 布局助手 · 嘉立创 EDA 专业版扩展

叠层感知的「规划 → 布局优化 → 事务提交 → 复验」闭环，挂到 EDA 专业版顶部菜单。
参赛作品：`eda-layout-agent`（嘉立创 EDA AI 生态热身赛 · AI Agent 赛道）

## 功能

| 菜单项 | 作用 | 是否改数据 |
| --- | --- | --- |
| AI 布局助手 → 叠层与阻抗规划 | 读取**真实物理叠层**（铜层数/介质厚/介电常数），用微带公式反解目标阻抗所需线宽，并给出工艺可行性结论 | 不改（只读） |
| AI 布局助手 → 布局优化（可撤销） | 以「总线长 + 元件重叠 + 出框」为代价函数做模拟退火，先弹确认框，应用时整组包在命令组里，可 Ctrl+Z 一次性撤销 | 改元件坐标（可撤销） |
| AI 布局助手 → 一键体检（DRC + 连通性） | 统计元件/网络数、板框尺寸，跑 DRC 并按违规类型归类 | 不改（只读） |

## 设计要点

1. **先规划后布局**：不是直接调自动布局，而是先用叠层数据算出每个网络该用多宽的线，再在这个约束下优化摆放。
2. **全流程可撤销**：所有写操作都在 `beginCommandGroup` / `commitCommandGroup` 内，异常自动 `rollbackCommandGroup`。
3. **不骗人**：算出来线宽宽到布不下时，明确输出「当前叠层做不了受控阻抗，建议改四层」，而不是硬凑一个数。

## 目录结构

```
extension/
├── extension.json        # 扩展清单（uuid / entry / headerMenus / files md5）
├── js/
│   └── index.js          # 入口，定义 var edaEsbuildExportName = { ... }
├── locales/
│   ├── zh-Hans.json
│   └── en.json
└── dev/
    └── harness.js        # CLI 验证 harness（不打包进 .eext）
```

## 安装

1. 把 `extension/` 整个目录压成 zip，改后缀为 `eda-layout-agent-0.2.0.eext`
   ```bash
   cd extension && zip -r ../eda-layout-agent-0.2.0.eext . -x "*/.*"
   ```
2. 打开嘉立创 EDA 专业版 → 顶部「设置」→「扩展」→「导入扩展」→ 选择该 `.eext`
3. 导入后启用扩展，并**打开「允许外部交互」**（菜单注册需要该权限）
4. 重启编辑器，在 **PCB 环境 → 顶部菜单「AI 布局助手」** 下即可看到三个菜单项

> 若「高级」菜单下找不到「AI 布局助手」，检查：①扩展是否已启用；②是否已开启外部交互权限；③当前是否在 PCB 环境（叠层规划在原理图环境也可用）。

## CLI 验证（无需安装扩展）

扩展的核心逻辑已通过官方 CLI 在真实工程上跑通，可直接复现：

```bash
cd extension

# 1. 把入口和验证 harness 拼成一个文件
cat js/index.js dev/harness.js > /tmp/verify.js

# 2. 打开工程，拿到会话 ID
L="C:/Users/<user>/AppData/Local/Programs/lceda-pro/lceda-pro.exe"
SID=$("$L" open --path "<你的工程>.eprj3" | python -c "import sys,json;print(json.load(sys.stdin)['value']['sessionId'])")

# 3. 在真实编辑器里执行
"$L" invoke --session "$SID" --ext-uuid eda --code-file /tmp/verify.js
```

实测结果（本仓库自带工程 `Li555 Breathing LED`，18 元件 / 18 网络）：

```
真实叠层        : 2 层铜，板厚 63mil，介质 59.45mil，Er=4.5
50Ω 所需线宽    : 108.1mil  → 结论：2 层做不了受控阻抗，建议四层
布局优化        : 代价 22091 → 9391（↓57.5%），18 个元件重新摆放
```

## 已知边界

- 布局优化**只动元件位置，不动走线**。应用后必须重新布线，再跑 DRC。这是刻意设计——自动改线会让已经调好的等长/差分对失效。
- 当前用系统信息框展示结果，尚未做 iframe 面板 UI。
- 叠层默认取「最靠近表层的那层介质」作为微带参考厚度；四层以上需要按实际层序取对应介质。
