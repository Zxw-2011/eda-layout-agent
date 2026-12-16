# 参与贡献 / Contributing

感谢你愿意改进这个项目。仓库默认使用 **PR（Pull Request）** 流程合并改动。

## 快速开始

```bash
git clone https://github.com/Zxw-2011/eda-layout-agent.git
cd eda-layout-agent
npm test                 # 全量 210 项，无需 EDA 客户端
npm run verify:package   # 代码证据 + 测试证据核验
```

环境要求：Node.js >= 20；嘉立创 EDA 专业版 v4.1.118+ 仅真机/实板验证时需要。

## 提交 PR 的流程

1. 从 `main` 切分支：`git checkout -b feat/xxx` 或 `fix/xxx`、`docs/xxx`、`chore/xxx`。
2. 一个 PR 只做一件事，说明动机、改动点与验证结果。
3. 本地跑通：
   - `npm test`
   - `node extension/dev/check-stackups.js`
   - `node extension/dev/sync-stackups.js --check`
   - 若动到扩展源码：`node extension/dev/make-preview.js`、`node tools/build-pages.mjs`、重新打包 `.eext`、跑 `npm run verify:package`
4. 在 GitHub 上开 PR（会自动带 PR 模板），等 CI（`tests` + 层压库防漂移 + compat + benchmark）全绿后合并。

## 修改约束

- **扩展两端同源**：`extension/js/index.js` 与 `extension/iframe/index.html` 内联的纯算法由契约测试逐字比对（`tests/algorithm-parity.test.js`、`tests/local-router.test.js`）。改动一侧必须同步另一侧。
- **层压库单一数据源**：统一改 `extension/data/stackups.json`，再跑 `node extension/dev/sync-stackups.js` 注入两端并刷新 `extension.json` 里的 md5。md5 按 LF 内容计算，避免跨平台行尾导致 CI 失败。
- **扩展包重新打包**：`extension/extension.json` 声明了所有文件 md5，修改 `extension/` 下任何文件后都要重新生成 `eda-layout-agent-<version>.eext`。
- **不调用 EDA 自动布线**：信号网走 `src/local-router.js` + `pcb_PrimitiveLine.create` / `pcb_PrimitiveVia.create`；GND 交铺铜与地孔阵列。
- **提交说明**：采用 `feat|fix|docs|test|chore(scope): 摘要`，正文写清验证结果（测试数、核验数）。
- **不提交密钥**：API Key 只放本机扩展配置/环境变量，绝不入库；报告里不出现真实 Key 或内网地址。
- **不 force push `main`**；不要覆盖历史 `.eext` 版本文件（保留回退能力）。

## 真机 / 实板验证

扩展面板与真实 EDA API 的交互只能在嘉立创 EDA 专业版客户端内完成。提交涉及 EDA 写操作的改动时，请在 PR 描述里附上：

- EDA 版本与工程类型（2 层/4 层/多层，是否含插件孔）
- 操作步骤与结果（布局位移、布通率、DRC 前后对比）
- 失败的日志或截图

## 报告问题

请使用 Issue 模板（Bug / 功能建议）。提交前先搜一下是否已有相同问题；安全问题请按 `SECURITY.md` 私下报告。
