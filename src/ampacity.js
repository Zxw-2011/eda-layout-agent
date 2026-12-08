/**
 * 载流能力与线宽安全核算（加分项 #8）
 *
 * 依据 IPC-2221B 经验公式：
 *   I = k · ΔT^0.44 · A^0.725
 *   I  ：载流（A）
 *   A  ：走线横截面积（mil²）= 线宽(mil) × 铜厚(mil)
 *   ΔT ：允许温升（℃）
 *   k  ：外层 0.048 / 内层 0.024（外层散热好，载流约为内层两倍）
 *
 * 由此反解在给定电流/温升/铜厚下的最小线宽，并检查走线细颈（宽度低于需求）。
 * 官方 EDA CLI 不支持载流仿真，这是纯几何 + 经验公式可覆盖的可靠性检查。
 */

export const OZ_TO_MIL = 1.378; // 1oz 铜厚 ≈ 1.378mil（35μm）

/** 铜厚 oz → mil */
export function copperMil(oz) {
  if (!(oz > 0)) throw new Error('copperMil: oz 必须为正数');
  return oz * OZ_TO_MIL;
}

/** k 常数：外层 0.048 / 内层 0.024 */
function kConst(layer) {
  if (layer === 'outer') return 0.048;
  if (layer === 'inner') return 0.024;
  throw new Error(`layer 必须是 'outer' 或 'inner'，收到 ${layer}`);
}

/**
 * 给定线宽算载流上限（A）。
 * @param {number} widthMil 线宽（mil）
 * @param {object} opts { oz=1, deltaT=10, layer='outer' }
 */
export function currentCapacity(widthMil, { oz = 1, deltaT = 10, layer = 'outer' } = {}) {
  if (!(widthMil > 0)) throw new Error('currentCapacity: widthMil 必须为正数');
  if (!(deltaT > 0)) throw new Error('currentCapacity: deltaT 必须为正数');
  const area = widthMil * copperMil(oz);
  return kConst(layer) * Math.pow(deltaT, 0.44) * Math.pow(area, 0.725);
}

/**
 * 给定电流反算最小线宽（mil）。
 *   A = (I / (k · ΔT^0.44))^(1/0.725)
 *   w = A / 铜厚(mil)
 * @param {number} currentA 电流（A）
 * @param {object} opts { oz=1, deltaT=10, layer='outer' }
 */
export function minWidthForCurrent(currentA, { oz = 1, deltaT = 10, layer = 'outer' } = {}) {
  if (!(currentA > 0)) throw new Error('minWidthForCurrent: currentA 必须为正数');
  if (!(deltaT > 0)) throw new Error('minWidthForCurrent: deltaT 必须为正数');
  const k = kConst(layer);
  const area = Math.pow(currentA / (k * Math.pow(deltaT, 0.44)), 1 / 0.725);
  return area / copperMil(oz);
}

/**
 * 检查走线细颈：逐条比较实际线宽与所需最小线宽。
 * @param {Array<{id:string,widthMil:number,currentA:number,oz?:number,deltaT?:number,layer?:string}>} traces
 * @returns {{ok:boolean, checked:number, necks:Array, summary:string}}
 */
export function checkTraces(traces) {
  if (!Array.isArray(traces)) throw new Error('checkTraces: traces 必须是数组');
  const necks = [];
  let checked = 0;
  for (const t of traces) {
    checked++;
    const opts = { oz: t.oz ?? 1, deltaT: t.deltaT ?? 10, layer: t.layer ?? 'outer' };
    const need = minWidthForCurrent(t.currentA, opts);
    const actual = t.widthMil;
    if (actual < need) {
      necks.push({
        id: t.id,
        actualMil: Math.round(actual * 100) / 100,
        requiredMil: Math.round(need * 100) / 100,
        shortfallMil: Math.round((need - actual) * 100) / 100,
        capacityA: Math.round(currentCapacity(actual, opts) * 1000) / 1000,
        needA: t.currentA
      });
    }
  }
  return {
    ok: necks.length === 0,
    checked,
    necks,
    summary: necks.length === 0
      ? `${checked} 条走线载流全部达标`
      : `${checked} 条走线发现 ${necks.length} 处细颈（宽度不足）`
  };
}
