/**
 * A3 叠层阻抗规划器
 * 层数/层序求解 + 传输线阻抗计算 + 线宽规划
 * 纯函数、零依赖，可在沙箱/浏览器运行。
 */

/** 微带线特征阻抗 (Ω)。h/t/w 单位 mil。 */
export function microstripZ0({ er, h, w, t = 0.7 }) {
  if (er <= 0 || h <= 0 || w <= 0) throw new Error('invalid microstrip params');
  return (87 / Math.sqrt(er + 1.41)) * Math.log((5.98 * h) / (0.8 * w + t));
}

/** 带状线特征阻抗 (Ω)。 */
export function striplineZ0({ er, h, w, t = 0.7 }) {
  if (er <= 0 || h <= 0 || w <= 0) throw new Error('invalid stripline params');
  return (60 / Math.sqrt(er)) * Math.log((4 * h) / (0.67 * Math.PI * (0.8 * w + t)));
}

/**
 * 由目标阻抗反算线宽（二分搜索，单调区间内稳定）。
 * type: 'microstrip' | 'stripline'
 */
export function solveWidth({ er, h, targetZ, type = 'microstrip', t = 0.7 }) {
  if (!(targetZ > 0)) throw new Error('targetZ must be positive');
  const fn = type === 'stripline' ? striplineZ0 : microstripZ0;
  // 下界放宽到 0.05mil 以覆盖细线；上界放宽到 8h 以覆盖厚介质宽线
  let lo = 0.05, hi = h * 8;
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    const z = fn({ er, h, w: mid, t });
    // 线宽增大 → 阻抗下降
    if (z > targetZ) lo = mid; else hi = mid;
  }
  return (lo + hi) / 2;
}

/**
 * 生成合法叠层方案。
 * 规则：偶数层、奇偶对称（镜像介质/铜厚）、信号层被参考平面相邻包围。
 * @param {{layers:number, boardThickness:number, er:number, copper:number}} spec
 */
export function planStackup(spec) {
  const { layers, boardThickness, er, copper = 1.4 } = spec;
  if (!Number.isInteger(layers) || layers < 2 || layers % 2 !== 0) {
    throw new Error('层数必须为 >=2 的偶数');
  }
  const half = layers / 2;
  const pairType = half <= 2 ? 'sig-gnd' : 'sig-gnd-sig';
  // 对称层序：从顶到底，再镜像
  const topHalf = [];
  for (let i = 0; i < half; i++) {
    topHalf.push(i % 2 === 0 ? 'SIG' : 'GND');
  }
  const stack = [...topHalf, ...topHalf.slice().reverse()];
  // 板厚输入单位 mm，阻抗公式使用 mil：1mm = 39.3701mil
  const MM_TO_MIL = 39.3701;
  const dielectricPerLayerMm = boardThickness / (layers - 1);
  const dielectricPerLayer = dielectricPerLayerMm * MM_TO_MIL;

  const netClasses = [];
  const specs = spec.netClasses || [];
  for (const nc of specs) {
    const type = nc.type || 'microstrip';
    // nc.h 若提供则视为 mil；否则用换算后的层间介质厚度
    const h = nc.h || dielectricPerLayer;
    const width = solveWidth({ er, h, targetZ: nc.targetZ, type });
    const actualZ = (type === 'stripline' ? striplineZ0 : microstripZ0)({ er, h, w: width });
    netClasses.push({
      net: nc.net,
      impedance: nc.targetZ,
      achieved: Math.round(actualZ * 100) / 100,
      errorPct: Math.round(Math.abs(actualZ - nc.targetZ) / nc.targetZ * 10000) / 100,
      width: Math.round(width * 100) / 100,
      type
    });
  }

  return {
    layers,
    boardThickness,
    er,
    pairType,
    stack,
    dielectricPerLayerMm: Math.round(dielectricPerLayerMm * 1000) / 1000,
    dielectricPerLayerMil: Math.round(dielectricPerLayer * 1000) / 1000,
    netClasses,
    symmetric: isSymmetric(stack)
  };
}

export function isSymmetric(stack) {
  for (let i = 0; i < Math.floor(stack.length / 2); i++) {
    if (stack[i] !== stack[stack.length - 1 - i]) return false;
  }
  return true;
}

/** 将规划结果转为 A1 布局优化器的硬约束。 */
export function toConstraints(plan) {
  return {
    layerCount: plan.layers,
    forbiddenCrossReferencePlane: true,
    widthByNet: Object.fromEntries(plan.netClasses.map(n => [n.net, n.width])),
    impedanceByNet: Object.fromEntries(plan.netClasses.map(n => [n.net, n.impedance]))
  };
}
