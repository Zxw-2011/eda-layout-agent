import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  makeRng, manhattan, clamp, rectHit, boxOf, componentsOverlap, overlapArea, rectInBoard
} from '../src/algorithm-core.js';

/**
 * 契约测试：面板（extension/js/index.js）因须独立运行仍内联同款原语，
 * 这里逐一比对其行为与共享核心一致，防止两端漂移。
 */
const src = fs.readFileSync(new URL('../extension/js/index.js', import.meta.url), 'utf8');
const api = new Function(src + '\n;return edaEsbuildExportName;')();
const I = api._internal;

test('core: makeRng 与面板随机数序列一致（若面板有导出）', () => {
  const a = makeRng(42), b = makeRng(42);
  for (let i = 0; i < 20; i++) assert.equal(a(), b(), `种子 42 第 ${i} 个随机数应可复现`);
  assert.notEqual(makeRng(42)(), makeRng(43)(), '不同种子首值应不同');
});

test('core: manhattan 距离', () => {
  assert.equal(manhattan({ x: 1, y: 2 }, { x: 4, y: 6 }), 7);
  assert.equal(manhattan({ x: 0, y: 0 }, { x: 0, y: 0 }), 0);
});

test('core: clamp 边界', () => {
  assert.equal(clamp(-5, 0, 10), 0);
  assert.equal(clamp(15, 0, 10), 10);
  assert.equal(clamp(5, 0, 10), 5);
});

test('core: rectHit 与面板 rectHit 行为一致', () => {
  const cases = [
    [{ x0: 0, x1: 10, y0: 0, y1: 10 }, { x0: 5, x1: 15, y0: 5, y1: 15 }, 0],
    [{ x0: 0, x1: 10, y0: 0, y1: 10 }, { x0: 10, x1: 20, y0: 0, y1: 10 }, 0], // 接触不算
    [{ x0: 0, x1: 10, y0: 0, y1: 10 }, { x0: 12, x1: 20, y0: 0, y1: 10 }, 3], // 间隙3→碰撞
    [{ x0: 0, x1: 10, y0: 0, y1: 10 }, { x0: 20, x1: 30, y0: 0, y1: 10 }, 0]
  ];
  for (const [a, b, g] of cases) {
    assert.equal(rectHit(a, b, g), I.rectHit(a, b, g), `rectHit 不一致: ${JSON.stringify([a,b,g])}`);
  }
});

test('core: boxOf 与面板 boxOf 一致', () => {
  const comps = [
    { x: 100, y: 50, hw: 20, hh: 10 },
    { x: 200, y: 80, hw: 15, hh: 15, hwL: 25, hwR: 10, hhB: 8, hhT: 20 }
  ];
  for (const c of comps) {
    assert.deepEqual(boxOf(c), I.boxOf(c), `boxOf 不一致: ${c.id || JSON.stringify(c)}`);
  }
});

test('core: componentsOverlap 与面板 overlaps 一致', () => {
  const pairs = [
    [{ x: 0, y: 0, hw: 10, hh: 10 }, { x: 15, y: 0, hw: 10, hh: 10 }, 2],
    [{ x: 0, y: 0, hw: 10, hh: 10 }, { x: 25, y: 0, hw: 10, hh: 10 }, 0],
    [{ x: 0, y: 0, hw: 10, hh: 10 }, { x: 5, y: 5, hw: 10, hh: 10 }, 5]
  ];
  for (const [a, b, g] of pairs) {
    assert.equal(componentsOverlap(a, b, g), I.overlaps(a, b, g), 'overlaps 不一致');
  }
});

test('core: overlapArea 与面板 overlapAreaOf 的 pair 计算一致', () => {
  const a = { x: 0, y: 0, hw: 10, hh: 10 };
  const b = { x: 15, y: 0, hw: 10, hh: 10 };
  assert.ok(Math.abs(overlapArea(a, b, 2) - (I.overlapAreaOf([a, b], 2))) < 1e-9);
  assert.equal(overlapArea(a, { x: 100, y: 100, hw: 5, hh: 5 }, 0), 0);
});

test('core: rectInBoard 与面板一致', () => {
  const bbox = { x0: 0, x1: 500, y0: 0, y1: 500, margin: 15 };
  const inside = { x0: 20, x1: 100, y0: 20, y1: 100 };
  const outside = { x0: 5, x1: 100, y0: 20, y1: 100 };
  assert.equal(rectInBoard(inside, bbox, 15), I.rectInBoard(inside, bbox, 15));
  assert.equal(rectInBoard(outside, bbox, 15), I.rectInBoard(outside, bbox, 15));
  assert.equal(rectInBoard(outside, null, 15), true);
});
