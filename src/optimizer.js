/**
 * A1 模拟退火布局优化器
 * 目标函数：w1·DRC违规 + w2·总线长 + w3·分区惩罚 + w4·阻抗违规
 * 固定随机种子 → 可复现。
 */

/** 可复现的伪随机数生成器 (mulberry32)。 */
export function makeRng(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 曼哈顿距离。 */
function dist(a, b) { return Math.abs(a.x - b.x) + Math.abs(a.y - b.y); }

/** 计算目标函数。components: [{id,x,y,module,nets}]；nets: [[id,id,...]] */
export function cost(components, nets, opts = {}) {
  const { wLen = 1, wModule = 50, constraints = {}, drcViolations = 0 } = opts;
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
  return wLen * totalLen + wModule * modulePenalty + drcViolations * 1000 + impViolation * 100;
}

/** 模拟退火主优化。返回 { components, cost, history, seed }。 */
export function optimize({ components, nets, constraints = {}, seed = 42, iterations = 2000, initialTemp = 1000, cooling = 0.995, bounds = { x: 4000, y: 4000 } }) {
  const rng = makeRng(seed);
  let cur = components.map(c => ({ ...c }));
  let curCost = cost(cur, nets, { constraints });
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
      candidate[i].y = clamp(candidate[i].y + (rng() - 0.5) * 400, 0, bounds.y);
    } else {
      // 交换
      const j = Math.floor(rng() * candidate.length);
      [candidate[i].x, candidate[j].x] = [candidate[j].x, candidate[i].x];
      [candidate[i].y, candidate[j].y] = [candidate[j].y, candidate[i].y];
    }
    const cCost = cost(candidate, nets, { constraints });
    const delta = cCost - curCost;
    const T = initialTemp * Math.pow(cooling, it);
    if (delta < 0 || rng() < Math.exp(-delta / (T || 1e-9))) {
      cur = candidate; curCost = cCost;
      if (cCost < bestCost) { best = candidate.map(c => ({ ...c })); bestCost = cCost; }
    }
    history.push(bestCost);
  }
  return { components: best, cost: bestCost, history, seed, iterations };
}

function clamp(v, lo, hi) { return Math.min(hi, Math.max(lo, v)); }
