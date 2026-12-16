# 安全策略 / Security Policy

## 报告漏洞

请不要在公开 Issue 里披露可利用细节。优先使用 GitHub 仓库的 **Private vulnerability reporting**（Security → Advisories → Report a vulnerability），或通过 GitHub 主页联系维护者并注明 `eda-layout-agent security`。

报告请包含：受影响版本/组件、复现步骤、影响范围、可能的修复建议。

## 密钥与数据边界

- 本项目不收集、不上传任何用户工程数据；扩展面板只能访问当前打开的 EDA 工程与本机存储。
- 模型 API Key 仅保存在本机扩展配置（`extension.json` 配置项 / `localStorage` / `sys_Storage`）或环境变量中，不会写入仓库、日志或报告。
- `tools/compat-check.mjs`、`tools/ai-relay.mjs` 仅在显式配置时连接用户指定的模型端点；relay 仅监听 `127.0.0.1`，不要暴露到公网。
- relay 的 `/proxy` 默认只放行内置 AI 厂商与本地 Ollama 的 origin（scheme+host+port 精确匹配）并重编码路径/查询串，自定义/自建网关需启动时用 `--allow` 显式追加；compat-check 产物只写本地判定的通过/失败结论，不落模型返回原文与异常详情。
- 不上传 `.eprj3` 工程文件与真实 BOM；测试用 `tests/fixtures/` 为脱敏样例。
- 依赖数量极少（零运行时 npm 依赖），CI 通过 Dependabot 与 CodeQL 监控变更。

## 支持范围

安全修复会应用到 `main` 最新 releases（当前扩展包 0.9.x / 工具链 1.3.x）。
