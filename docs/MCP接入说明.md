# 高层语义 MCP 工具接入说明（v1.1.0）

## 一、这是什么

本项目把一个**高层语义 MCP Server** 作为对外的 AI 接口，供各类 Agent 宿主（Claude Code / WorkBuddy / Cursor / Cline / Gemini CLI 等）直接调用。它暴露的不是官方 CLI 的原语转发，而是**工程语义级工具**——规划叠层、反算阻抗、优化布局、预览/提交/回滚变更、核验 DRC、自动修复违规、核算载流、反向核验网表、规划位号。

> 差异化：官方 CLI 自带 `--mcp`，但暴露的是 `invoke`/`doc` 等低层原语。本服务在其上提供「可预览、可回滚、可核验」的语义护栏——这是本项目相对官方工具的增量，也是赛事「不予立项红线」所要求的「解决新的工程问题」。

## 二、12 个工具

| 工具 | 语义 | 需要 EDA |
|---|---|---|
| `plan_stackup` | 层序求解 + 线宽反算，输出布局硬约束 | 否（纯计算） |
| `compute_impedance` | 微带/带状线/CPW/CPWG 阻抗计算与线宽反算 | 否 |
| `optimize_layout` | 模拟退火布局优化，固定种子可复现 | 否 |
| `preview_change` | Dry-Run 预览变更，生成 diff，返回 txId | 否（真实写回才需要） |
| `commit_change` | 提交事务，产出可核验变更报告 | 真实写回时需要 |
| `rollback_change` | 整体回滚事务 | 真实写回时需要 |
| `verify_board` | 四项量化指标 + 验收结论 | 真实 DRC 时需要 |
| `repair_drc` | 违规→几何修复→复验，解不开就跳过 | 真实写回时需要 |
| `check_ampacity` | IPC-2221 载流核算、细颈检出 | 否 |
| `verify_netlist` | BOM/网表一致性反向核验 | 否 |
| `plan_designators` | 位号排布策略（4 预设 + 自定义） | 否 |
| `probe_api` | 现场探测本机 API 签名 | 是（必须真实模式） |

**契约**：所有工具返回 MCP 标准 `{content:[{type:"text",text}], isError?}`；结构化数据在 text 里以 JSON 呈现。真实模式前置条件未满足时返回 `isError:true` 与 `howto` 字段，不会静默产出假结果。

## 三、启动方式

```bash
# Mock 模式（默认）：离线，无需 EDA，供算法验证与 CI
node bin/mcp-server.js

# 真实模式：需本机安装嘉立创 EDA 专业版 v4.1.118+
node bin/mcp-server.js --real
node bin/mcp-server.js --real --session <会话ID>
```

> stdio 协议：stdin/stdout 走 JSON-RPC 2.0（**按行**分隔）。诊断日志走 stderr，不会污染协议。

## 四、各家 Agent 配置样例

配置文件路径因宿主而异，把下面 `mcpServers` 块合并进去即可。**路径换成你本机的实际绝对路径**。

### Claude Code / Cursor / Cline（项目级 `.mcp.json`）

```json
{
  "mcpServers": {
    "eda-layout": {
      "command": "node",
      "args": ["/绝对路径/eda-layout-agent/bin/mcp-server.js"],
      "env": {}
    }
  }
}
```

### WorkBuddy（项目级 `.mcp.json`，同上格式）

```json
{
  "mcpServers": {
    "eda-layout": {
      "command": "node",
      "args": ["/绝对路径/eda-layout-agent/bin/mcp-server.js"]
    }
  }
}
```

### Gemini CLI（`~/.gemini/settings.json`）

```json
{
  "mcpServers": {
    "eda-layout": {
      "command": "node",
      "args": ["/绝对路径/eda-layout-agent/bin/mcp-server.js"]
    }
  }
}
```

### 真实模式配置（仅在本地桌面客户端环境）

把 args 改为 `["/绝对路径/eda-layout-agent/bin/mcp-server.js", "--real"]`。

## 五、手测协议（不依赖任何 Agent）

```bash
printf '%s\n' \
  '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{}}' \
  '{"jsonrpc":"2.0","id":2,"method":"tools/list"}' \
  '{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"compute_impedance","arguments":{"er":4.5,"h":12,"targetZ":50,"type":"microstrip"}}}' \
  | node bin/mcp-server.js
```

应依次返回握手结果、12 个工具、50Ω 微带线宽反算值。

## 六、真实模式前置条件

| 条件 | 说明 |
|---|---|
| 嘉立创 EDA 专业版桌面客户端 v4.1.118+ | 浏览器版不支持 CLI；半离线模式即可 |
| 打开工程会话 | `lceda-pro open` 或客户端内打开 `.eprj3` |
| `--session <id>` | 多会话时指定，避免写到错误工程 |
| 先做 API 探针 | 不同客户端版本签名可能不符文档，写规则前先 `probe_api` 或 `npm run probe` |

## 七、安全说明

- **密钥不入库**：本 Server 不接收、不读取任何模型 API Key。多模型实测由 `tools/compat-check.mjs` 从环境变量读取，两者职责分离。
- **不直接读写 `.eprj3`**：真实写回全走稳定文档层 API；编辑器与磁盘双向同步，并发磁盘写会 corrupt 工程。
- **假成功防线**：`ok:true` 仅代表代码执行，业务结果由 DRC 复验与 diff 报告兜底。
