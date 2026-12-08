/**
 * 等长线蛇形走线规划器（v1.3 新增）
 *
 * 用途：DDR / 高速并行总线需要组内等长（如 ±5mil）。本模块在给定目标长度与
 * 可用走廊的前提下，生成蛇形（serpentine）绕线几何，把短线补到目标长度，
 * 并核验实际增量与组内偏差——全程纯几何，不依赖 EDA API 签名（避开 @alpha）。
 *
 * 输出是可预览的几何点列，供评审演示「规划→预览→应用」闭环；
 * 真正写回走线需本地 EDA 探针确认稳定 API，故本模块只做规划与核验，不强写。
 */

/** 折线总长度（mil）。points: [{x,y},...] */
export function polylineLength(points) {
  let len = 0;
  for (let i = 1; i < points.length; i++) {
    len += Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y);
  }
  return len;
}

/**
 * 单条蛇形补偿：在一段直线走廊上插入 N 个交替凸回，把长度补到 target。
 * corridor: { start:{x,y}, end:{x,y}, amp:number }，amp 为侧向凸起幅度(mil)。
 *
 * 采用参数化走廊：主轴 start→end，垂直方向交替 ±amp。
 * 每段凸回把直线段 seg 替换为两段斜边，净增 = 2·hypot(seg/2,amp) - seg。
 * 凸回数越大 → seg 越小 → 单段净增越大 → 总补偿越多；据此迭代求最小满足 turns。
 * 全程点列严格落在走廊内，不越界、不倒退，任意方向走廊通用。
 *
 * @returns {{points:Array, length:number, added:number, turns:number, feasible:boolean}}
 */
export function serpentine({ start, end, amp = 20, targetLength, maxTurns = 40, pitch = 10 }) {
  if (!start || !end) throw new Error('serpentine: 需要 start/end');
  const straight = Math.hypot(end.x - start.x, end.y - start.y);
  if (!(amp > 0) || !(pitch > 0)) throw new Error('serpentine: amp/pitch 必须为正');
  const need = targetLength == null ? 0 : Math.max(0, targetLength - straight);
  if (need === 0 || straight === 0) {
    return { points: [{ ...start }, { ...end }], length: straight, added: 0, turns: 0, feasible: true };
  }

  // 主轴单位向量与垂直向量
  const ux = (end.x - start.x) / straight;
  const uy = (end.y - start.y) / straight;
  const px = -uy, py = ux;

  // 给定 turns 与幅度 a 时的总长度
  const lengthFor = (turns, a) => {
    const seg = straight / turns;
    return turns * 2 * Math.hypot(seg / 2, a);
  };
  // 找满足补偿的最小 turns（迭代到 maxTurns）
  let turns = 0;
  for (let n = 1; n <= maxTurns; n++) {
    if (lengthFor(n, amp) - straight >= need - 1e-9) { turns = n; break; }
  }
  const reached = turns > 0;
  if (!reached) turns = maxTurns; // 达不到目标，用满上限并标记不可行

  // 精确化：在选定 turns 下二分幅度，使补偿量精确匹配 need（避免离散凸回补过头）
  let ampUse = amp;
  if (targetLength != null && need > 0) {
    let lo = 0, hi = amp;
    for (let i = 0; i < 40; i++) {
      const mid = (lo + hi) / 2;
      if (lengthFor(turns, mid) - straight < need) lo = mid; else hi = mid;
    }
    ampUse = (lo + hi) / 2;
  }

  const seg = straight / turns;
  const points = [{ ...start }];
  for (let i = 0; i < turns; i++) {
    const midT = (i + 0.5) * seg;
    const bulge = (i % 2 === 0 ? 1 : -1) * ampUse;
    points.push({
      x: start.x + ux * midT + px * bulge,
      y: start.y + uy * midT + py * bulge
    });
    const edgeT = (i + 1) * seg;
    points.push({ x: start.x + ux * edgeT, y: start.y + uy * edgeT });
  }
  const length = polylineLength(points);
  const added = length - straight;
  return {
    points, length, added, turns,
    feasible: targetLength == null ? true : (reached && length + 1e-6 >= targetLength),
    axis: { ux, uy }
  };
}

/**
 * 组内等长规划：多条网络以最长线为基准，短线各自补蛇形。
 * @param {Array} nets [{id, points, length?}]
 * @param {object} opts {amp, pitch, maxTurns, tolerance, corridor:{start,end}}
 * @returns {{target:number, results:Array, maxDeviation:number, allWithin:boolean}}
 */
export function planEqualLength(nets, { amp = 20, pitch = 10, maxTurns = 40, tolerance = 5, getCorridor } = {}) {
  if (!Array.isArray(nets) || nets.length === 0) {
    return { target: 0, results: [], maxDeviation: 0, allWithin: true };
  }
  const lengths = nets.map(n => n.length ?? polylineLength(n.points || []));
  const target = Math.max(...lengths);
  const results = nets.map((n, i) => {
    const base = lengths[i];
    const deficit = target - base;
    if (deficit <= tolerance) {
      return { id: n.id, baseLength: base, finalLength: base, added: 0, turns: 0, points: n.points, feasible: true, reason: '已在容差内' };
    }
    // 走廊：调用方给定，或从网络首尾点推导一条水平走廊
    const corridor = typeof getCorridor === 'function'
      ? getCorridor(n, i)
      : { start: (n.points || [])[0], end: (n.points || [])[(n.points || []).length - 1], amp };
    if (!corridor || !corridor.start || !corridor.end) {
      return { id: n.id, baseLength: base, finalLength: base, added: 0, turns: 0, points: n.points, feasible: false, reason: '缺少走廊，无法规划蛇形' };
    }
    const s = serpentine({ ...corridor, amp: corridor.amp ?? amp, pitch, maxTurns, targetLength: target });
    const finalLength = base + s.added;
    return {
      id: n.id, baseLength: base, finalLength, added: s.added, turns: s.turns,
      points: n.points, serpentinePoints: s.points, feasible: s.feasible,
      reason: s.feasible ? '已补足' : `受 maxTurns=${maxTurns} 限制，仍差 ${Math.round(target - finalLength)}mil`
    };
  });
  const deviations = results.map(r => Math.abs(r.finalLength - target));
  const maxDeviation = Math.round(Math.max(...deviations) * 100) / 100;
  return {
    target: Math.round(target * 100) / 100,
    results,
    maxDeviation,
    tolerance,
    allWithin: maxDeviation <= tolerance
  };
}

/** 生成可核验报告（自然语言 + 数字），便于放进变更报告与视频演示。 */
export function equalLengthReport(plan) {
  const lines = [
    `# 等长线规划报告`,
    ``,
    `目标长度：${plan.target} mil`,
    `容差：±${plan.tolerance ?? 5} mil`,
    `最大偏差：${plan.maxDeviation} mil`,
    `结论：${plan.allWithin ? '全部网络在容差内 ✅' : '存在超差网络，见下 ⚠️'}`,
    ``,
    `| 网络 | 原长(mil) | 补后(mil) | 增量(mil) | 凸回数 | 可行性 |`,
    `|---|---|---|---|---|---|`
  ];
  for (const r of plan.results) {
    lines.push(`| ${r.id} | ${Math.round(r.baseLength * 100) / 100} | ${Math.round(r.finalLength * 100) / 100} | ${Math.round(r.added * 100) / 100} | ${r.turns} | ${r.feasible ? '✅' : '⚠️ ' + r.reason} |`);
  }
  return lines.join('\n');
}
