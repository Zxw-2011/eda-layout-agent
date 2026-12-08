/**
 * 布局拥堵度感知测试（v1.3）
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { flylineCrossings, boundingBoxOverlaps, cost, optimize } from '../src/optimizer.js';

const byId = (cs) => new Map(cs.map(c => [c.id, c]));

test('飞线交叉：两条交叉网络计 1', () => {
  const cs = [
    { id: 'a', x: 0, y: 0 }, { id: 'b', x: 100, y: 100 },
    { id: 'c', x: 0, y: 100 }, { id: 'd', x: 100, y: 0 }
  ];
  const nets = [['a', 'b'], ['c', 'd']];
  assert.equal(flylineCrossings(nets, byId(cs)), 1);
});

test('飞线交叉：平行网络不计交叉', () => {
  const cs = [
    { id: 'a', x: 0, y: 0 }, { id: 'b', x: 100, y: 0 },
    { id: 'c', x: 0, y: 50 }, { id: 'd', x: 100, y: 50 }
  ];
  assert.equal(flylineCrossings([['a', 'b'], ['c', 'd']], byId(cs)), 0);
});

test('飞线交叉：单点网络忽略', () => {
  const cs = [{ id: 'a', x: 0, y: 0 }];
  assert.equal(flylineCrossings([['a']], byId(cs)), 0);
});

test('包围盒重叠：两个大范围网络计重叠', () => {
  const cs = [
    { id: 'a', x: 0, y: 0 }, { id: 'b', x: 100, y: 100 },
    { id: 'c', x: 50, y: 50 }, { id: 'd', x: 150, y: 150 }
  ];
  assert.equal(boundingBoxOverlaps([['a', 'b'], ['c', 'd']], byId(cs)), 1);
});

test('包围盒重叠：分离网络不计', () => {
  const cs = [
    { id: 'a', x: 0, y: 0 }, { id: 'b', x: 100, y: 100 },
    { id: 'c', x: 500, y: 500 }, { id: 'd', x: 600, y: 600 }
  ];
  assert.equal(boundingBoxOverlaps([['a', 'b'], ['c', 'd']], byId(cs)), 0);
});

test('cost 向后兼容：默认 wCongestion=0 不影响原结果', () => {
  const cs = [{ id: 'a', x: 0, y: 0 }, { id: 'b', x: 100, y: 0 }];
  const nets = [['a', 'b']];
  assert.equal(cost(cs, nets), cost(cs, nets, { wCongestion: 0 }));
});

test('cost 拥堵权重生效：交叉布局成本更高', () => {
  const crossed = [
    { id: 'a', x: 0, y: 0 }, { id: 'b', x: 100, y: 100 },
    { id: 'c', x: 0, y: 100 }, { id: 'd', x: 100, y: 0 }
  ];
  const parallel = [
    { id: 'a', x: 0, y: 0 }, { id: 'b', x: 100, y: 0 },
    { id: 'c', x: 0, y: 100 }, { id: 'd', x: 100, y: 100 }
  ];
  const nets = [['a', 'b'], ['c', 'd']];
  const cCross = cost(crossed, nets, { wCongestion: 100 });
  const cPar = cost(parallel, nets, { wCongestion: 100 });
  assert.ok(cCross > cPar, '交叉布局在拥堵权重下成本更高');
});

test('optimize：带拥堵权重可复现且返回拥堵指标', () => {
  const cs = [
    { id: 'a', x: 0, y: 0 }, { id: 'b', x: 100, y: 100 },
    { id: 'c', x: 0, y: 100 }, { id: 'd', x: 100, y: 0 }
  ];
  const nets = [['a', 'b'], ['c', 'd']];
  const r1 = optimize({ components: cs, nets, seed: 7, iterations: 100, wCongestion: 50 });
  const r2 = optimize({ components: cs, nets, seed: 7, iterations: 100, wCongestion: 50 });
  assert.deepEqual(r1.components, r2.components, '同种子可复现');
  assert.ok(r1.congestion, '应返回拥堵指标');
  assert.equal(typeof r1.congestion.crossings, 'number');
});
