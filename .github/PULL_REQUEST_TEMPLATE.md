## 这个 PR 做了什么

<!-- 一到三句话说明动机与改动。关联 Issue 请写 Closes #123 -->

## 改动类型

- [ ] 新功能（feat）
- [ ] 缺陷修复（fix）
- [ ] 文档 / 示例（docs）
- [ ] 测试 / 工程配置（test / chore）
- [ ] 扩展面板 / 扩展包（extension）

## 验证

<!-- 勾选实际跑过的命令与结果；涉及 EDA 真机操作请补充客户端版本、工程层数、前后对比 -->

- [ ] `npm test` 通过（当前应为 210/210）
- [ ] `node extension/dev/sync-stackups.js --check` 通过
- [ ] `node extension/dev/check-stackups.js` 通过
- [ ] 动到扩展源码时：已重建 `extension/dev/preview.html`、`site/index.html` 与 `.eext`，并跑过 `npm run verify:package`
- [ ] 动到算法副本时：已同步 `extension/js/index.js`、`extension/iframe/index.html` 与 `src/` 对应实现（契约测试保证逐字同源）
- [ ] 未提交任何 API Key、真实工程文件或内网地址

## 截图 / 日志（可选）

<!-- 面板截图、DRC 前后对比、失败日志等 -->
