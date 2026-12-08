/**
 * MCP 协议层（Model Context Protocol, 2024-11-05）— stdio JSON-RPC 2.0。
 *
 * 设计要点：
 * 1. 协议处理抽成纯函数 handleMessage(msg, ctx)，不依赖 stdio，便于单测。
 * 2. stdio 绑定单独封装 serveStdio(ctx)，按行读取 JSON-RPC，逐条回写。
 * 3. 只暴露高层语义工具（由 ctx.tools 提供），本文件不接触任何 EDA 原语。
 *
 * 支持的 JSON-RPC 方法：
 *   initialize         → 协议握手，返回 capabilities/sessionId
 *   notifications/initialized → 客户端通知，无返回
 *   ping               → 健康检查
 *   tools/list         → 工具清单（含 JSON Schema）
 *   tools/call         → 调用语义工具
 *   resources/list / prompts/list → 空（本服务只提供工具）
 */

export const PROTOCOL_VERSION = '2024-11-05';
export const SERVER_INFO = { name: 'eda-layout-agent', version: '1.1.0' };

/** 构造一个 MCP 会话上下文。 */
export function createContext({ tools, serverInfo = SERVER_INFO } = {}) {
  return { tools: tools || [], serverInfo, initialized: false };
}

/** JSON-RPC 成功响应。 */
function ok(id, result) {
  return { jsonrpc: '2.0', id, result };
}

/** JSON-RPC 错误响应。标准错误码：-32600 无效请求 / -32601 方法不存在 / -32602 参数错误 / -32603 内部错误。 */
function err(id, code, message, data) {
  const e = { code, message };
  if (data !== undefined) e.data = data;
  return { jsonrpc: '2.0', id, result: undefined, error: e };
}

/**
 * 处理单条 JSON-RPC 消息。
 * @returns {object|null} 响应对象；通知类消息返回 null（不回写）。
 */
export function handleMessage(msg, ctx) {
  if (!msg || typeof msg !== 'object' || msg.jsonrpc !== '2.0') {
    return err(null, -32600, 'Invalid Request: 需要 jsonrpc=2.0');
  }
  const { id, method, params } = msg;

  switch (method) {
    case 'initialize': {
      ctx.initialized = true;
      return ok(id, {
        protocolVersion: PROTOCOL_VERSION,
        capabilities: { tools: { listChanged: false } },
        serverInfo: ctx.serverInfo,
        // 语义提示：本服务只提供高层工具，不暴露原始 invoke
        instructions: 'EDA 布局语义工具集：规划/优化/预览/提交/回滚/核验。所有工具支持 mock 模式离线验证。'
      });
    }
    case 'notifications/initialized':
      // 客户端通知，无需响应
      return null;
    case 'ping':
      return ok(id, {});
    case 'tools/list': {
      const tools = ctx.tools.map(t => ({
        name: t.name,
        description: t.description,
        inputSchema: t.inputSchema
      }));
      return ok(id, { tools });
    }
    case 'tools/call': {
      const name = params && params.name;
      const args = (params && params.arguments) || {};
      if (!name) return err(id, -32602, 'Invalid params: 缺少 name');
      const tool = ctx.tools.find(t => t.name === name);
      if (!tool) {
        return ok(id, {
          content: [{ type: 'text', text: `未知工具: ${name}` }],
          isError: true
        });
      }
      try {
        const out = tool.handler(args, ctx);
        // handler 可返回 Promise，stdio 模式用 await；此处统一包装
        if (out && typeof out.then === 'function') {
          return out.then(value => wrapToolResult(id, value)).catch(e =>
            ok(id, { content: [{ type: 'text', text: `工具执行失败: ${e.message}` }], isError: true })
          );
        }
        return wrapToolResult(id, out);
      } catch (e) {
        return ok(id, {
          content: [{ type: 'text', text: `工具执行失败: ${e.message}` }],
          isError: true
        });
      }
    }
    case 'resources/list':
      return ok(id, { resources: [] });
    case 'prompts/list':
      return ok(id, { prompts: [] });
    default:
      return err(id, -32601, `Method not found: ${method}`);
  }
}

/** 把工具返回值包装成 MCP content。约定：工具返回 { content:[...] } 则直接用，否则 JSON 序列化。 */
function wrapToolResult(id, value) {
  if (value && Array.isArray(value.content)) {
    return ok(id, value);
  }
  const text = typeof value === 'string' ? value : JSON.stringify(value, null, 2);
  return ok(id, { content: [{ type: 'text', text }] });
}

/**
 * 把 handler 处理一整行输入（供 stdio 与测试复用）。
 * 批量处理：若一行是 JSON 数组（JSON-RPC batch），逐条处理并返回数组。
 */
export function handleLine(line, ctx) {
  let msg;
  try {
    msg = JSON.parse(line);
  } catch {
    return err(null, -32700, 'Parse error: 非法 JSON');
  }
  if (Array.isArray(msg)) {
    const results = msg.map(m => handleMessage(m, ctx)).filter(r => r !== null);
    return results.length ? results : null;
  }
  return handleMessage(msg, ctx);
}

/** stdio 服务：按行读取 JSON-RPC，逐条回写到 stdout。 */
export function serveStdio(ctx, { input = process.stdin, output = process.stdout } = {}) {
  let buffer = '';
  input.setEncoding('utf8');
  input.on('data', chunk => {
    buffer += chunk;
    let idx;
    while ((idx = buffer.indexOf('\n')) !== -1) {
      const line = buffer.slice(0, idx).trim();
      buffer = buffer.slice(idx + 1);
      if (!line) continue;
      Promise.resolve(handleLine(line, ctx)).then(res => {
        if (res === null) return;
        output.write(JSON.stringify(res) + '\n');
      });
    }
  });
  return ctx;
}
