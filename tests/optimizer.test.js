import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { optimize, makeRng } from '../src/optimizer.js';

const board = JSON.parse(fs.readFileSync(new URL('./fixtures/board.sample.json', import.meta.url), 'utf8'));

test('optimizer: 目标函数显著下降', () => {
  const r = optimize({ components: board.components, nets: board.nets, seed: 42, iterations: 800 });
  assert.ok(r.cost < r.history[0], `cost 应下降: ${r.history[0]} → ${r.cost}`);
  assert.ok(r.history.length === 801, 'history 应记录每次迭代');
});

test('optimizer: 固定种子结果可复现', () => {
  const a = optimize({ components: board.components, nets: board.nets, seed: 42, iterations: 300 });
  const b = optimize({ components: board.components, nets: board.nets, seed: 42, iterations: 300 });
  assert.deepEqual(a.components, b.components, '相同种子应产生相同布局');
  assert.equal(a.cost, b.cost);
});

test('optimizer: 随机数生成器确定性', () => {
  const r1 = makeRng(7), r2 = makeRng(7);
  for (let i = 0; i < 5; i++) assert.equal(r1(), r2());
});
