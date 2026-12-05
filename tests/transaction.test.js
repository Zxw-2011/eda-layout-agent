import test from 'node:test';
import assert from 'node:assert/strict';
import { Transaction } from '../src/transaction.js';

const baseState = { U1: { x: 100, y: 100 }, C1: { x: 200, y: 200 } };
const ops = [
  { target: 'U1', change: { x: 150, y: 120 } },
  { target: 'C1', change: { x: 250, y: 220 } }
];

test('transaction: dry-run 不修改状态', () => {
  const tx = new Transaction();
  tx.begin(baseState);
  ops.forEach(o => tx.modify(o));
  const preview = tx.dryRun();
  assert.equal(preview.mode, 'dry-run');
  assert.equal(preview.count, 2);
  assert.deepEqual(tx.snapshot, baseState, '快照应保持不变');
});

test('transaction: 提交生成可核验报告', () => {
  const tx = new Transaction();
  const r = tx.run(baseState, ops);
  assert.equal(r.ok, true);
  assert.equal(r.report.status, 'committed');
  assert.equal(r.report.operations.length, 2);
});

test('transaction: 注入失败后整体回滚到基线', () => {
  const tx = new Transaction();
  const r = tx.run(baseState, ops, { failInject: true });
  assert.equal(r.ok, false);
  assert.equal(r.state, 'ROLLED_BACK');
  assert.equal(r.report.status, 'rolled_back');
  assert.deepEqual(r.report.restored, baseState, '应恢复到基线状态');
  assert.ok(r.error.includes('注入失败'));
});
