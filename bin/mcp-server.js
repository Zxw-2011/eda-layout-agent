#!/usr/bin/env node
/**
 * 高层语义 MCP 工具服务入口（stdio）。
 *
 * 用法（由 Agent 宿主配置，不要手动运行）：
 *   node bin/mcp-server.js              # Mock 模式（离线，无 EDA 也能跑）
 *   node bin/mcp-server.js --real       # 真实模式（需本机装嘉立创 EDA 专业版）
 *   node bin/mcp-server.js --real --session <id>   # 指定 EDA 会话
 *
 * 说明：MCP 通过 stdin/stdout 走 JSON-RPC，禁止向 stdout 打印任何日志。
 * 诊断信息一律走 stderr。
 */

import { createContext, serveStdio } from '../src/mcp-server.js';
import { MCP_TOOLS, createToolContext } from '../src/mcp-tools.js';
import { EdaClient } from '../src/eda-client.js';

const argv = process.argv.slice(2);
const real = argv.includes('--real');
const sessionIdx = argv.indexOf('--session');
const session = sessionIdx >= 0 ? argv[sessionIdx + 1] : null;

const edaClient = new EdaClient({ mock: !real, session });
const mcpCtx = createContext({ tools: MCP_TOOLS });
const toolCtx = createToolContext({ edaClient });
Object.assign(mcpCtx, toolCtx);

process.stderr.write(`[eda-layout-agent MCP] 模式=${real ? 'real' : 'mock'} 工具=${MCP_TOOLS.length}\n`);
serveStdio(mcpCtx);
