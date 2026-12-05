/**
 * 事务引擎：在官方 beginCommandGroup/commitCommandGroup/rollbackCommandGroup 之上，
 * 提供 dry-run 预览、失败整体回滚、可核验变更报告。
 * 支持 Mock 模式（无 EDA 客户端）与真实模式（注入 edaClient）。
 */

export class Transaction {
  constructor(edaClient = null) {
    this.eda = edaClient;
    this.state = 'IDLE'; // IDLE | ACTIVE | COMMITTED | ROLLED_BACK
    this.snapshot = null;
    this.operations = [];
    this.report = null;
  }

  /** 深拷贝当前状态作为快照（Mock 用内存对象；真实用工程目录快照）。 */
  captureSnapshot(state) {
    return JSON.parse(JSON.stringify(state));
  }

  begin(state) {
    if (this.state === 'ACTIVE') throw new Error('事务已在进行中');
    this.snapshot = this.captureSnapshot(state);
    this.operations = [];
    this.state = 'ACTIVE';
    if (this.eda) this.eda.beginCommandGroup();
    return this;
  }

  /** 记录一个操作；fn 在真实模式下执行 EDA 调用。 */
  modify(op) {
    if (this.state !== 'ACTIVE') throw new Error('事务未激活');
    this.operations.push(op);
    if (this.eda && op.apply) {
      const res = op.apply(this.eda);
      // ok:true 仅代表代码跑了，须检查业务结果
      if (res && res.ok === false) throw new Error(`业务失败: ${res.error || 'unknown'}`);
    }
    return this;
  }

  /** dry-run：只生成 diff，不落盘。 */
  dryRun() {
    if (this.state !== 'ACTIVE') throw new Error('事务未激活');
    return {
      mode: 'dry-run',
      operations: this.operations.map(o => ({ target: o.target, change: o.change })),
      count: this.operations.length
    };
  }

  commit(currentState) {
    if (this.state !== 'ACTIVE') throw new Error('事务未激活');
    if (this.eda) this.eda.commitCommandGroup();
    this.state = 'COMMITTED';
    this.report = {
      status: 'committed',
      before: this.snapshot,
      after: currentState,
      operations: this.operations.map(o => ({ target: o.target, change: o.change })),
      timestamp: new Date().toISOString()
    };
    return this.report;
  }

  rollback() {
    if (this.state !== 'ACTIVE') return { status: 'noop', reason: 'not active' };
    if (this.eda) this.eda.rollbackCommandGroup();
    this.state = 'ROLLED_BACK';
    this.report = {
      status: 'rolled_back',
      restored: this.snapshot,
      operationsDiscarded: this.operations.length,
      timestamp: new Date().toISOString()
    };
    return this.report;
  }

  /** 执行一批操作，任一失败自动回滚，返回 {ok, report, state}。 */
  run(state, operations, { failInject = false } = {}) {
    this.begin(state);
    try {
      for (const op of operations) {
        if (failInject && op === operations[operations.length - 1]) {
          throw new Error('注入失败：非法器件引用');
        }
        this.modify(op);
      }
      const preview = this.dryRun();
      const report = this.commit(state);
      return { ok: true, preview, report, state: this.state };
    } catch (err) {
      const report = this.rollback();
      return { ok: false, error: err.message, report, state: this.state };
    }
  }
}
