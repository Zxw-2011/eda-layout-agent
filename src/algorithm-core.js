/**
 * 共享算法核心（工程债清理）
 *
 * 抽出入口侧 optimizer.js 与扩展面板里语义完全相同的基础原语，
 * 作为单一真相源。面板因须独立运行仍内联同名函数，
 * 由 tests/algorithm-core.test.js 用契约测试锁定两端行为一致，防止漂移。
 *
 * 纯函数，无任何 EDA / DOM 依赖。
 */

/** 可复现伪随机数生成器 (mulberry32)。面板与入口共用同一算法。 */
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
export function manhattan(a, b) {
  return Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
}

/** 钳制到 [lo, hi]。 */
export function clamp(v, lo, hi) {
  return Math.min(hi, Math.max(lo, v));
}

/**
 * 矩形碰撞（含间隙）。a/b 为 {x0,x1,y0,y1}。
 * 与面板 rectHit 语义一致：边界接触不算碰撞（严格不等）。
 */
export function rectHit(a, b, gap = 0) {
  const g = gap || 0;
  return a.x0 < b.x1 + g && a.x1 + g > b.x0 && a.y0 < b.y1 + g && a.y1 + g > b.y0;
}

/**
 * 元件包围盒。c 为 {x,y,hw,hh} 或带 padL/padR/padB/padT。
 * 与面板 boxOf 语义一致。
 */
export function boxOf(c) {
  // 面板用 hwL/hwR/hhB/hhT（含焊盘外扩后的四向半宽）；padX 作为别名兼容
  const pL = c.hwL ?? c.padL ?? c.hw;
  const pR = c.hwR ?? c.padR ?? c.hw;
  const pB = c.hhB ?? c.padB ?? c.hh;
  const pT = c.hhT ?? c.padT ?? c.hh;
  return { x0: c.x - pL, x1: c.x + pR, y0: c.y - pB, y1: c.y + pT };
}

/** 两个元件是否重叠（含间隙）。等价于面板 overlaps。 */
export function componentsOverlap(a, b, gap = 0) {
  return rectHit(boxOf(a), boxOf(b), gap);
}

/** 重叠面积（含间隙扩张）。等价于面板 overlapAreaOf 的单个 pair 计算。 */
export function overlapArea(a, b, gap = 0) {
  const A = boxOf(a), B = boxOf(b);
  const ox = Math.min(A.x1, B.x1) + gap - Math.max(A.x0, B.x0);
  const oy = Math.min(A.y1, B.y1) + gap - Math.max(A.y0, B.y0);
  return ox > 0 && oy > 0 ? ox * oy : 0;
}

/** 矩形是否在板框内（含边距）。等价于面板 rectInBoard。 */
export function rectInBoard(r, bbox, edge) {
  if (!bbox) return true;
  const m = edge == null ? (bbox.margin == null ? 15 : bbox.margin) : edge;
  return r.x0 >= bbox.x0 + m && r.x1 <= bbox.x1 - m && r.y0 >= bbox.y0 + m && r.y1 <= bbox.y1 - m;
}

// ---------------------------------------------------------------- 载流（A3 增量）
// 与 extension/js/index.js、extension/iframe/index.html 的 amp* 同款；
// 由 tests/algorithm-parity.test.js 锁定逐字一致。
export const OZ_TO_MIL_CORE = 1.378;
export function ampKCore(layer) { return layer === 'inner' ? 0.024 : 0.048; }
export function ampCapacityCore(widthMil, oz, deltaT, layer) {
  const area = widthMil * oz * OZ_TO_MIL_CORE;
  return ampKCore(layer) * Math.pow(deltaT, 0.44) * Math.pow(area, 0.725);
}
export function ampMinWidthCore(currentA, oz, deltaT, layer) {
  if (!(currentA > 0) || !(oz > 0) || !(deltaT > 0)) return 0;
  const area = Math.pow(currentA / (ampKCore(layer) * Math.pow(deltaT, 0.44)), 1 / 0.725);
  return area / (oz * OZ_TO_MIL_CORE);
}
