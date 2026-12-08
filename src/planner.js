/**
 * A3 叠层阻抗规划器
 * 层数/层序求解 + 传输线阻抗计算 + 线宽规划
 * 纯函数、零依赖，可在沙箱/浏览器运行。
 *
 * 支持的传输线类型：
 *   microstrip       表层微带线
 *   stripline        对称带状线（内层，两侧参考平面）
 *   cpw / cpwg       导体背衬共面波导（同面地 + 背面地，Simons 准静态模型）
 *   cpw-ungrounded   仅同面地的共面波导（Wen / Hammerstad 模型）
 */

/** 微带线特征阻抗 (Ω)。h/t/w 单位 mil。 */
export function microstripZ0({ er, h, w, t = 0.7 }) {
  if (er <= 0 || h <= 0 || w <= 0) throw new Error('invalid microstrip params');
  return (87 / Math.sqrt(er + 1.41)) * Math.log((5.98 * h) / (0.8 * w + t));
}

/** 对称带状线特征阻抗 (Ω)。h/t/w 单位 mil。 */
export function striplineZ0({ er, h, w, t = 0.7 }) {
  if (er <= 0 || h <= 0 || w <= 0) throw new Error('invalid stripline params');
  return (60 / Math.sqrt(er)) * Math.log((4 * h) / (0.67 * Math.PI * (0.8 * w + t)));
}

/**
 * 第一类完全椭圆积分 K(k)，用算术-几何平均（AGM）计算，机器精度。
 * K(k) = π / (2·AGM(1, √(1-k²)))
 * k 必须落在 [0,1)；k→1 时 K 发散，调用方需做上限钳制。
 */
export function ellipticK(k) {
  if (!(k >= 0 && k < 1)) throw new Error('ellipticK: k must be in [0, 1)');
  let a = 1;
  let b = Math.sqrt(1 - k * k);
  for (let i = 0; i < 60 && Math.abs(a - b) > Number.EPSILON * a; i++) {
    const nextA = (a + b) / 2;
    b = Math.sqrt(a * b);
    a = nextA;
  }
  return Math.PI / (a + b); // 收敛后 a≈b，等价于 π/(2·AGM)
}

/**
 * 共面波导特征阻抗 (Ω)。h/w/s 单位 mil。
 *   grounded=true （默认）：导体背衬 CPW，Simons《Coplanar Waveguide Circuits》准静态模型
 *     k0 = W/(W+2s), k3 = tanh(πW/4h)/tanh(π(W+2s)/4h)
 *     q  = K(k3)/K(k3') · K(k0')/K(k0)
 *     εeff = (1 + εr·q)/(1 + q)
 *     Z0 = 60π/√εeff / (K(k0)/K(k0') + K(k3)/K(k3'))
 *   grounded=false：无限厚介质中的 CPW（Wen 模型）
 *     k1 = sinh(πW/4h)/sinh(π(W+2s)/4h)
 *     εeff = 1 + (εr-1)/2 · K(k1)/K(k1') · K(k0')/K(k0)
 *     Z0 = 30π/√εeff · K(k0')/K(k0)
 * 忽略导体厚度、表面粗糙度与色散；关键网络须以全波仿真/板厂叠层报告为准。
 */
export function cpwZ0({ er, h, w, s, gapRatio = 0.5, grounded = true, t = 0.7 }) {
  if (!(er > 0) || !(h > 0) || !(w > 0)) throw new Error('invalid cpw params');
  const gap = s != null ? s : w * gapRatio;
  if (!(gap > 0)) throw new Error('cpw gap must be positive');

  const a = w / 2;       // 中心导体半宽
  const b = a + gap;     // 中心导体半宽 + 缝隙
  const k0 = a / b;
  const kp0 = Math.sqrt(1 - k0 * k0);
  const K0 = ellipticK(k0);
  const Kp0 = ellipticK(kp0);

  if (grounded) {
    const k3raw = Math.tanh(Math.PI * a / (2 * h)) / Math.tanh(Math.PI * b / (2 * h));
    const k3 = Math.min(k3raw, 1 - 1e-12); // h→0 时背面地强耦合，钳制避免 K 发散
    const kp3 = Math.sqrt(1 - k3 * k3);
    const K3 = ellipticK(k3);
    const Kp3 = ellipticK(kp3);
    const q = (K3 / Kp3) * (Kp0 / K0);
    const erEff = (1 + er * q) / (1 + q);
    return (60 * Math.PI / Math.sqrt(erEff)) / (K0 / Kp0 + K3 / Kp3);
  }

  const k1raw = Math.sinh(Math.PI * a / (2 * h)) / Math.sinh(Math.PI * b / (2 * h));
  const k1 = Math.min(k1raw, 1 - 1e-12);
  const kp1 = Math.sqrt(1 - k1 * k1);
  const K1 = ellipticK(k1);
  const Kp1 = ellipticK(kp1);
  const erEff = 1 + (er - 1) / 2 * (K1 / Kp1) * (Kp0 / K0);
  return (30 * Math.PI / Math.sqrt(erEff)) * (Kp0 / K0);
}

/** 按类型计算特征阻抗，统一入口。 */
export function z0For(type, params) {
  switch (type) {
    case 'microstrip': return microstripZ0(params);
    case 'stripline': return striplineZ0(params);
    case 'cpw':
    case 'cpwg':
    case 'cpw-grounded': return cpwZ0({ ...params, grounded: true });
    case 'cpw-ungrounded': return cpwZ0({ ...params, grounded: false });
    default: throw new Error(`未知传输线类型: ${type}`);
  }
}

/**
 * 由目标阻抗反算线宽（二分搜索，单调区间内稳定）。
 * type: 'microstrip' | 'stripline' | 'cpw' | 'cpwg' | 'cpw-grounded' | 'cpw-ungrounded'
 */
export function solveWidth({ er, h, targetZ, type = 'microstrip', t = 0.7, gap, gapRatio = 0.5, grounded = true }) {
  if (!(targetZ > 0)) throw new Error('targetZ must be positive');
  const params = { er, h, t, gap, gapRatio, grounded };
  // 下界放宽到 0.05mil 以覆盖细线；上界放宽到 8h 以覆盖厚介质宽线
  let lo = 0.05, hi = h * 8;
  // 微带/带状线：线宽↑→阻抗↓；固定缝隙比例的 CPW：εeff 随线宽下降，阻抗可能↑。
  // 用端点值自动判定单调方向，避免假设错误导致二分发散。
  const zLo = z0For(type, { ...params, w: lo });
  const zHi = z0For(type, { ...params, w: hi });
  const decreasing = zLo > zHi;
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    const z = z0For(type, { ...params, w: mid });
    if (decreasing) {
      if (z > targetZ) lo = mid; else hi = mid;
    } else {
      if (z > targetZ) hi = mid; else lo = mid;
    }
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
    const width = solveWidth({ er, h, targetZ: nc.targetZ, type, gap: nc.gap, gapRatio: nc.gapRatio });
    const actualZ = z0For(type, { er, h, w: width, gap: nc.gap, gapRatio: nc.gapRatio });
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

// ─────────────── 传输线精度增强（v1.3）───────────────
// 基础模型（microstrip/stripline/cpw）为准静态近似，忽略导体厚度、表面粗糙度、
// 介质损耗与传播延迟。以下函数把这些二阶效应补上，供需要更高精度的评审场景使用。
// 参考：Hammerstad & Jensen (1984) 导体厚度修正；Huray (1996) 粗糙度模型。

/**
 * Hammerstad-Jensen 导体厚度对微带线等效线宽的修正量 Δw。
 * 厚导体使电场边缘效应增强，等效于线宽变宽 → 阻抗下降。
 * @param {number} w 线宽(mil) @param {number} t 铜厚(mil)
 * @returns {number} Δw(mil)，会加到有效线宽上
 */
export function thicknessCorrection(w, t) {
  if (!(w > 0) || !(t >= 0)) throw new Error('thicknessCorrection: invalid w/t');
  if (t === 0) return 0;
  const x = t / (2 * w);
  // Δw = (t/π)·ln(1 + 4·e·(t/(2w))^2 ... ) 的常用闭式：t/(2π)·ln(1+4e/x²)...
  // 采用 IPC-2141 / Hammerstad 简化式：Δw = (t/π)·ln(1 + 4e·(t/(2w))²)
  const E = Math.E;
  return (t / Math.PI) * Math.log(1 + 4 * E * x * x);
}

/** 带厚度修正的有效线宽。 */
export function effectiveWidth(w, t) {
  return w + thicknessCorrection(w, t);
}

/**
 * Huray 表面粗糙度因子：粗糙度使损耗增加、有效介电常数略升。
 * 返回乘以导体损耗的倍率（>=1）与有效 Dk 的微扰。
 * rms 单位 mil（典型 0.05~0.2mil）；频率 GHz。
 */
export function roughnessFactor(rmsMil, freqGHz, er = 4.5) {
  if (!(rmsMil >= 0) || !(freqGHz >= 0)) throw new Error('roughnessFactor: invalid args');
  if (rmsMil === 0) return { conductorLossMultiplier: 1, dkPerturbation: 0 };
  // 经验式：趋肤深度 δ(mil)≈2.6/√f(GHz)（铜）；K=1+exp(-(δ/(2rms))^2) 形式的保守倍率
  const skin = 2.6 / Math.sqrt(Math.max(freqGHz, 0.1));
  const ratio = skin / (2 * rmsMil);
  const multiplier = 1 + Math.exp(-ratio * ratio);
  const dkPerturbation = (er - 1) * 0.02 * Math.min(1, rmsMil / 0.2);
  return { conductorLossMultiplier: Math.round(multiplier * 1000) / 1000, dkPerturbation: Math.round(dkPerturbation * 1000) / 1000 };
}

/**
 * 传播延迟（ps/inch）与介质损耗（dB/inch @ 频率）。
 * 微带线有效 Dk 近似：(er+1)/2 + (er-1)/2 · 1/√(1+12h/w)
 */
export function transmissionLineMetrics({ er, h, w, t = 0.7, lossTangent = 0.02, freqGHz = 1, type = 'microstrip', rmsMil = 0 }) {
  if (!(er > 0) || !(h > 0) || !(w > 0)) throw new Error('transmissionLineMetrics: invalid params');
  const we = effectiveWidth(w, t);
  let erEff;
  if (type === 'stripline') {
    erEff = er; // 带状线介质均匀
  } else {
    const u = 1 / Math.sqrt(1 + 12 * h / we);
    erEff = (er + 1) / 2 + (er - 1) / 2 * u;
  }
  const rough = roughnessFactor(rmsMil, freqGHz, erEff);
  erEff += rough.dkPerturbation;
  const c = 299792458; // m/s
  const inchPerSec = c / 0.0254;
  const delayPsPerInch = 1e12 / (inchPerSec / Math.sqrt(erEff));
  // 介质损耗 ≈ 2.3·(π/λ)·√erEff·tanδ ·er/(√erEff)... 采用工程近似 2.3·f(GHz)·√erEff·tanδ (dB/inch)
  const dielectricLossDbPerInch = 2.3 * freqGHz * Math.sqrt(erEff) * lossTangent;
  // 导体损耗粗略：与频率平方根、粗糙度成正比
  const conductorLossDbPerInch = 0.05 * Math.sqrt(freqGHz) * rough.conductorLossMultiplier * (1 / we);
  return {
    type,
    effectiveWidthMil: Math.round(we * 1000) / 1000,
    erEff: Math.round(erEff * 1000) / 1000,
    delayPsPerInch: Math.round(delayPsPerInch * 100) / 100,
    dielectricLossDbPerInch: Math.round(dielectricLossDbPerInch * 1000) / 1000,
    conductorLossDbPerInch: Math.round(conductorLossDbPerInch * 1000) / 1000,
    totalLossDbPerInch: Math.round((dielectricLossDbPerInch + conductorLossDbPerInch) * 1000) / 1000,
    roughness: rough
  };
}

/**
 * 高精度阻抗：在基础模型上叠加导体厚度修正（用有效线宽重算 Z0）。
 * 与基础 z0For 相比，厚铜场景更贴近实测。
 */
export function z0ForPrecise(type, params) {
  const { t = 0.7, w } = params;
  if (!w) return z0For(type, params);
  const we = effectiveWidth(w, t);
  // 用等效加宽后的线宽重算，保留 t 项（边缘场增强 + 导体厚度双重效应，工程保守近似）
  return z0For(type, { ...params, w: we });
}
