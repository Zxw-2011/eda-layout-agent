/**
 * 官方 CLI 适配层（双模式）。
 * - Mock 模式：不发命令，供沙箱/CI 验证算法流程。
 * - 真实模式：通过 lceda-pro invoke 调用文档层稳定 API。
 *
 * 真实模式命令形如：
 *   lceda-pro invoke --session <id> --code-file step.js
 * 脚本内容在 eda 编辑器命令空间执行，可访问 eda.pcb_Document 等。
 */

import { execFileSync } from 'node:child_process';

export class EdaClient {
  constructor({ mock = true, session = null, bin = 'lceda-pro' } = {}) {
    this.mock = mock;
    this.session = session;
    this.bin = bin;
  }

  /** 执行一段 JS（真实模式）；Mock 模式直接返回结果。 */
  invoke(code, { mockResult = { ok: true, value: {} } } = {}) {
    if (this.mock) return mockResult;
    const args = ['invoke'];
    if (this.session) args.push('--session', this.session);
    args.push('--code', code);
    const out = execFileSync(this.bin, args, { encoding: 'utf8', maxBuffer: 10 * 1024 * 1024 });
    return JSON.parse(out);
  }

  doctor() {
    if (this.mock) return { ok: true, value: { mock: true } };
    return JSON.parse(execFileSync(this.bin, ['doctor'], { encoding: 'utf8' }));
  }

  beginCommandGroup() {
    if (this.mock) return { ok: true };
    return this.invoke('return await eda.pcb_Document.beginCommandGroup();');
  }

  commitCommandGroup() {
    if (this.mock) return { ok: true };
    return this.invoke('return await eda.pcb_Document.commitCommandGroup();');
  }

  rollbackCommandGroup() {
    if (this.mock) return { ok: true };
    return this.invoke('return await eda.pcb_Document.rollbackCommandGroup();');
  }

  /** 移动元件（稳定 API: PCB_PrimitiveComponent.modify）。 */
  moveComponent(id, x, y) {
    const code = `return await eda.pcb_PrimitiveComponent.modify({ primitiveId: '${id}', x: ${x}, y: ${y} });`;
    if (this.mock) return { ok: true, value: { id, x, y } };
    return this.invoke(code);
  }

  /** DRC 检查（稳定 API: PCB_Drc.check）。 */
  drcCheck() {
    if (this.mock) return { ok: true, value: { passed: true, violations: 0 } };
    return this.invoke('const p = await eda.pcb_Drc.check(true,false,false); return { passed: p, detail: p ? null : await eda.pcb_Drc.checkDetailed() };');
  }
}
