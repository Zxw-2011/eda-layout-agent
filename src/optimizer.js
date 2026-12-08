/**
 * A1 模拟退火布局优化器
 * 目标函数：w1·DRC违规 + w2·总线长 + w3·分区惩罚 + w4·阻抗违规
 * 固定随机种子 → 可复现。
 */

import { makeRng as coreRng, manhattan as dist, clamp } from './algorithm-core.js';

/** 可复现的伪随机数生成器 (mulberry32)。由共享核心提供，保持导出兼容。 */
export function makeRng(seed) { return coreRng(seed); }

/**
 * 飞线交叉数估计（v1.3 拥堵度感知）。
 * 把每条网络首尾端点连成一条直线（飞线），统计两两交叉对数。
 * 交叉越多通常意味着布线拥堵、需要更多层或绕线。纯几何 O(n²)。
 */
export function flylineCrossings(nets, byId) {
  const lines = [];
  for (const net of nets) {
    if (!Array.isArray(net) || net.length < 2) continue;
    const a = byId.get(net[0]);
    const b = byId.get(net[net.length - 1]);
    if (a && b) lines.push({ a, b });
  }
  const cross = (p1, p2, p3, p4) => {
    const d = (p2.x - p1.x) * (p4.y - p3.y) - (p2.y - p1.y) * (p4.x - p3.x);
    if (Math.abs(d) < 1e-9) return false; // 平行/共线不计
    const t = ((p3.x - p1.x) * (p4.y - p3.y) - (p3.y - p1.y) * (p4.x - p3.x)) / d;
    const u = ((p3.x - p1.x) * (p2.y - p1.y) - (p3.y - p1.y) * (p2.x - p1.x)) / d;
    return t > 0 && t < 1 && u > 0 && u < 1;
  };
  let n = 0;
  for (let i = 0; i < lines.length; i++) {
    for (let j = i + 1; j < lines.length; j++) {
      if (cross(lines[i].a, lines[i].b, lines[j].a, lines[j].b)) n++;
    }
  }
  return n;
}

/**
 * 网络边界框重叠惩罚（v1.3）：两个网络的包围盒重叠面积越大，局部布线越拥堵。
 * 以"重叠对数"计（面积阈值判断），避免量纲问题。
 */
export function boundingBoxOverlaps(nets, byId, areaFactor = 1) {
  const boxes = [];
  for (const net of nets) {
    if (!Array.isArray(net) || !net.length) continue;
    const pts = net.map(id => byId.get(id)).filter(Boolean);
    if (pts.length < 2) continue;
    const xs = pts.map(p => p.x), ys = pts.map(p => p.y);
    boxes.push({ x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) });
  }
  let n = 0;
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      const ox = Math.min(boxes[i].x1, boxes[j].x1) - Math.max(boxes[i].x0, boxes[j].x0);
      const oy = Math.min(boxes[i].y1, boxes[j].y1) - Math.max(boxes[i].y0, boxes[j].y0);
      if (ox > 0 && oy > 0 && ox * oy > areaFactor * 1000) n++;
    }
  }
  return n;
}

/** 计算目标函数。components: [{id,x,y,module,nets}]；nets: [[id,id,...]] */
export function cost(components, nets, opts = {}) {
  const { wLen = 1, wModule = 50, constraints = {}, drcViolations = 0,
    wCongestion = 0 } = opts; // 默认 0 保持向后兼容
  // 总线长（按网络内相邻元件曼哈顿距离近似）
  let totalLen = 0;
  for (const net of nets) {
    for (let i = 1; i < net.length; i++) {
      const a = components.find(c => c.id === net[i - 1]);
      const b = components.find(c => c.id === net[i]);
      if (a && b) totalLen += dist(a, b);
    }
  }
  // 分区惩罚：跨模块元件距离过近
  let modulePenalty = 0;
  for (let i = 0; i < components.length; i++) {
    for (let j = i + 1; j < components.length; j++) {
      if (components[i].module !== components[j].module && dist(components[i], components[j]) < 100) {
        modulePenalty++;
      }
    }
  }
  // 阻抗违规：线宽约束未满足的元件（尽力而为估算）
  let impViolation = 0;
  if (constraints.widthByNet) {
    for (const nc of Object.keys(constraints.widthByNet)) {
      if (!nets.some(n => n.includes(nc))) impViolation++;
    }
  }
  // 拥堵度惩罚（可选）：飞线交叉 + 网络包围盒重叠
  let congestion = 0;
  if (wCongestion > 0) {
    const byId = new Map(components.map(c => [c.id, c]));
    congestion = flylineCrossings(nets, byId) + boundingBoxOverlaps(nets, byId);
  }
  return wLen * totalLen + wModule * modulePenalty + drcViolations * 1000 + impViolation * 100 + wCongestion * congestion;
}

/** 模拟退火主优化。返回 { components, cost, history, seed }。 */
export function optimize({ components, nets, constraints = {}, seed = 42, iterations = 2000, initialTemp = 1000, cooling = 0.995, bounds = { x: 4000, y: 4000 }, wCongestion = 0 }) {
  const rng = makeRng(seed);
  const costOpts = { constraints, wCongestion };
  let cur = components.map(c => ({ ...c }));
  let curCost = cost(cur, nets, costOpts);
  let best = cur.map(c => ({ ...c }));
  let bestCost = curCost;
  const history = [curCost];

  for (let it = 0; it < iterations; it++) {
    const candidate = cur.map(c => ({ ...c }));
    const i = Math.floor(rng() * candidate.length);
    const op = rng();
    if (op < 0.5) {
      // 平移
      candidate[i].x = clamp(candidate[i].x + (rng() - 0.5) * 400, 0, bounds.x);
      candidate[i].y = clamp(candidate[i].y + (rng() - 0.5) * 400, 0, bounds.y); // clamp 来自共享核心
    } else {
      // 交换
      const j = Math.floor(rng() * candidate.length);
      [candidate[i].x, candidate[j].x] = [candidate[j].x, candidate[i].x];
      [candidate[i].y, candidate[j].y] = [candidate[j].y, candidate[i].y];
    }
    const cCost = cost(candidate, nets, costOpts);
    const delta = cCost - curCost;
    const T = initialTemp * Math.pow(cooling, it);
    if (delta < 0 || rng() < Math.exp(-delta / (T || 1e-9))) {
      cur = candidate; curCost = cCost;
      if (cCost < bestCost) { best = candidate.map(c => ({ ...c })); bestCost = cCost; }
    }
    history.push(bestCost);
  }
  const finalBy = new Map(best.map(c => [c.id, c]));
  return {
    components: best, cost: bestCost, history, seed, iterations, wCongestion,
    congestion: wCongestion > 0 ? {
      crossings: flylineCrossings(nets, finalBy),
      boxOverlaps: boundingBoxOverlaps(nets, finalBy)
    } : null
  };
}
