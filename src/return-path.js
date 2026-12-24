/**
 * M5 地回流完整性审查器（纯几何走廊采样，非电磁仿真）
 *
 * 依据社区分享的实现说明整理，融合进本插件的 GND 铺铜 / 地孔能力：
 *   1. 定参考层：按叠层物理顺序只看走线层相邻层；相邻层须有目标地网络实铺铜，
 *      且层角色为地平面类（GROUND_PLANE / GND / INTERNAL_PLANE 等）。两侧都有地铜时
 *      按介质厚度选薄的一侧；等厚或厚度未知则不选、判无法判定——不猜。
 *   2. 电源模块回流走廊（主判断）：分输入半（Cin 地→IC 地）与输出半（IC 地→Cout 地），
 *      各取最近一对地焊盘：电容地网≠芯片地网→RETURN_PATH_BROKEN；沿两焊盘连线在参考层
 *      地铜上按 5mil 步长采样，出现 ≥1.2mm 无地铜空缺且表层同位置也没地铜补上→
 *      RETURN_PATH_SPLIT（DCDC ERROR / LDO WARN）；没断但焊盘间距 DCDC>12mm / LDO>15mm→
 *      LONG_GND_RETURN_LOOP（WARN）。
 *   3. 覆盖率与跨分割：IC / 电感 / 走线下方参考层地铜覆盖率 <85% WARN、<50% ERROR；
 *      信号线跨参考层槽 REF_PLANE_SLOT_CROSSING、开关节点跨分割 SW_NODE_SPLIT_CROSSING、
 *      跨地域 CROSS_GROUND_DOMAIN；多地系统另查 AGND/DGND/PGND 分类与桥接元件，
 *      不自动判不同地名是错。

 *   4. A/B/C 回流风险裁决：A=数据能确定（完整或确定断裂，A 不等于好）、B=潜在风险、
 *      C=数据缺失无法判。任一半确定断裂则整体 A（断），一半无法判则整体 C，其余 B；
 *      再映射四态 PASS/REVIEW/WARN/FAIL，REVIEW/UNKNOWN 不算确认问题。
 *
 * 明确局限（与说明一致）：只测几何连续性和距离，不测阻抗、环路电感、实际电流路径和
 * 频率相关回流；走廊是直线采样，真实回流绕行路径没建模；1.2mm/12mm/15mm 是经验阈值，
 * 不是器件手册值。能确定的是「地铜断没断、远不远」，不能确定「回流质量好不好」。
 *
 * 本模块不依赖 EDA API，纯函数输出结构化结论；面板采集 EDA 数据后调用，测试可直接构造输入。
 */

export const MM_TO_MIL = 39.3701;

/** 默认经验阈值（与 M5 说明一致，单位 mm；内部按 mil 比较） */
export const DEFAULT_THRESHOLDS = {
  stepMil: 5,            // 走廊采样步长
  splitGapMm: 1.2,       // 参考层无地铜空缺判断裂的阈值
  dcdcMaxMm: 12,         // DCDC 输入/输出半回路地焊盘间距 WARN 阈值
  ldoMaxMm: 15,          // LDO 间距 WARN 阈值
  coverageWarnPct: 85,   // 覆盖率 WARN 阈值（低于此值）
  coverageErrPct: 50,    // 覆盖率 ERROR 阈值（低于此值）
  cutMarginMil: 6        // 异网割裂铜/孔对采样点的安全外扩
};

/** 明确的局限说明，随报告一起输出，避免把几何判断当成电磁仿真结论 */
export const LIMITATIONS = [
  '只测几何连续性与距离，不测阻抗、环路电感、实际电流路径与频率相关回流',
  '回流走廊为两焊盘直线采样，真实回流的绕行路径未建模',
  '1.2mm 空缺 / 12mm(DCDC) / 15mm(LDO) 为经验阈值，非器件手册值',
  '参考层铺铜以轮廓多边形 + 异网走线/过孔/插件孔割裂近似，实际填充以 EDA 铺铜重建结果为准',
  'A 仅表示数据足以确定（完整或断裂），不代表回流质量好；REVIEW/UNKNOWN 不算确认问题'
];

const GROUND_PLANE_ROLE = /^(GROUND_PLANE|GND|INTERNAL_PLANE|INNER_GND|POWER_GROUND|PLANE)$/i;

/** 判断是否为地网络（与面板 isGroundNet 口径保持同源一致） */
export function isGroundNetM5(net) {
  const s = String(net == null ? '' : net).trim().toLowerCase();
  if (!s) return false;
  if (/^(gnd|agnd|dgnd|pgnd|sgnd|fgnd|gnda|gndd|earth|pe|chassis|vss|vssa|vssd|vssio|地)$/.test(s)) return true;
  return /(^|[^a-z0-9])(gnd|vss|earth|地)([^a-z0-9]|$)/.test(s) ||
    /^(agnd|dgnd|pgnd|sgnd|fgnd)[0-9_-]/.test(s);
}

/** 地网分类（多地系统统计用，不自动判不同地名是错） */
export function groundDomainOf(net) {
  const s = String(net == null ? '' : net).trim().toLowerCase();
  if (/^agnd/.test(s)) return 'AGND';
  if (/^dgnd/.test(s)) return 'DGND';
  if (/^pgnd/.test(s)) return 'PGND';
  if (/^(gnd|vss|地|earth|pe|chassis)/.test(s) || isGroundNetM5(s)) return 'GND';
  return '';
}

function num(v, d = 0) {
  const n = Number(v);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : d;
}

/** 贡献值合并，避免 NaN 传播 */
function toMil(mm, fallback) {
  const n = Number(mm);
  return Number.isFinite(n) && n > 0 ? n * MM_TO_MIL : fallback;
}

/**
 * 第 1 层：定参考层。
 * 只看走线层在叠层物理顺序中的相邻层；相邻层须有目标地网络实铺铜且层角色为地平面类。
 * 两侧都有地铜时按介质厚度选薄的一侧；等厚或厚度未知则不选，判无法判定——不猜。
 *
 * @param {object} o
 * @param {number} o.signalLayer  走线所在铜层 layerId（如 1/2/15）
 * @param {object} o.stackup      含 layers:[{layerId,kind,layerType,thickness,zIndex,...}]，
 *                                dielectric 层的 thickness 视为与相邻铜层的介质厚度
 * @param {Array}  o.groundCopper [{layer, net}] 有实铺铜的层与目标地网
 * @param {Array}  [o.groundNets] 目标地网络名；默认取 groundCopper 中所有地网
 * @returns {{status:'OK'|'UNKNOWN', ok:boolean, layer:number|null, hMil:number|null,
 *             net:string|null, reason:string, candidates:Array}}
 */
export function chooseReference(o) {
  const opt = o || {};
  const layers = (opt.stackup && opt.stackup.layers || []).slice()
    .sort((a, b) => (Number(a.zIndex) || 0) - (Number(b.zIndex) || 0));
  const copperIdx = layers.map((L, i) => ({ L, i })).filter(x => x.L && x.L.kind === 'copper');
  const pos = copperIdx.findIndex(x => Number(x.L.layerId) === Number(opt.signalLayer));
  const empty = { status: 'UNKNOWN', ok: false, layer: null, hMil: null, net: null, reason: '', candidates: [] };
  if (pos < 0) { empty.reason = '走线层不在叠层铜层中'; return empty; }

  const targetNets = (opt.groundNets && opt.groundNets.length ? opt.groundNets : [])
    .filter(isGroundNetM5);
  const copperOn = new Map();
  for (const g of (opt.groundCopper || [])) {
    if (!isGroundNetM5(g.net)) continue;
    if (!targetNets.length || targetNets.indexOf(g.net) >= 0) {
      const key = String(g.layer);
      if (!copperOn.has(key)) copperOn.set(key, g.net);
    }
  }
  // 槽厚：铜层与相邻铜层之间的介质总厚度（取中间 dielectric 层 thickness 之和）
  function dielectricBetween(iA, iB) {
    let h = 0, known = true, count = 0;
    for (let i = Math.min(iA, iB) + 1; i < Math.max(iA, iB); i++) {
      const L = layers[i];
      if (L && L.kind === 'dielectric') {
        const th = Number(L.thickness);
        if (Number.isFinite(th) && th > 0) h += th; else known = false;
        count++;
      }
    }
    return count > 0 && known ? h : null;
  }
  function isPlaneRole(L) {
    const role = String(L && (L.layerType || L.role || '')).trim();
    return GROUND_PLANE_ROLE.test(role) || /GND|GROUND|PLANE/i.test(String(L && L.layerName || ''));
  }

  // 相邻铜层（物理顺序上的前一/后一铜层）
  const neighbors = [];
  for (const delta of [-1, 1]) {
    const j = pos + delta;
    if (j < 0 || j >= copperIdx.length) continue;
    const nL = copperIdx[j].L, nIdx = copperIdx[j].i;
    const net = copperOn.get(String(nL.layerId)) || null;
    if (!net) continue;                    // 相邻层没有目标地网实铺铜
    if (!isPlaneRole(nL)) continue;        // 层角色非地平面类
    const hMil = dielectricBetween(copperIdx[pos].i, nIdx);
    neighbors.push({ layer: Number(nL.layerId), net, hMil, side: delta < 0 ? 'top' : 'bottom' });
  }
  const out = { ...empty, candidates: neighbors };
  if (!neighbors.length) { out.reason = '相邻层无目标地网实铺铜或层角色非地平面类'; return out; }
  const known = neighbors.filter(n => n.hMil != null);
  if (!known.length) { out.reason = '相邻地平面层介质厚度未知，无法判定'; return out; }

  // 两侧都有地铜：按介质厚度选薄的一侧；等厚则不选
  let pick = null;
  if (known.length === 1) {
    pick = known[0];
  } else {
    known.sort((a, b) => a.hMil - b.hMil);
    if (Math.abs(known[0].hMil - known[1].hMil) < 1e-6) {
      out.reason = '两侧地平面介质等厚，按不猜原则无法选定参考层';
      return out;
    }
    pick = known[0];
  }
  return {
    status: 'OK', ok: true, layer: pick.layer, hMil: num(pick.hMil, 2),
    net: pick.net, reason: pick.hMil != null ? '相邻层地铜，按较薄介质选定' : '唯一相邻地铜层',
    candidates: neighbors
  };
}

/**
 * 采样点是否落在某层地铜内，且未被异网割裂铜/孔覆盖。
 * 地铜形状支持 rects:[{x0,y0,x1,y1}] 或 polygon:[x0,y0,x1,y1,...]。
 * cuts 为异网走线/过孔/插件孔：{layer, x0,y0,x1,y1, net, width?}，仅同层异网才割裂。
 */
export function pointInGroundCopper(x, y, layer, groundCopper, cuts, cutMarginMil) {
  const margin = cutMarginMil != null ? Number(cutMarginMil) : DEFAULT_THRESHOLDS.cutMarginMil;
  const shapes = (groundCopper || []).filter(g => Number(g.layer) === Number(layer));
  let covered = false;
  for (const g of shapes) {
    if (g.rects && g.rects.length) {
      for (const r of g.rects) {
        if (x >= r.x0 && x <= r.x1 && y >= r.y0 && y <= r.y1) { covered = true; break; }
      }
    } else if (g.polygon && g.polygon.length >= 6) {
      if (pointInPolygon(x, y, g.polygon)) { covered = true; break; }
    }
    if (covered) break;
  }
  if (!covered) return false;
  for (const c of (cuts || [])) {
    if (Number(c.layer) !== Number(layer)) continue;
    if (isGroundNetM5(c.net)) continue;    // 同网铜不割裂
    const m = margin + (Number(c.width) || 0) / 2;
    if (x >= c.x0 - m && x <= c.x1 + m && y >= c.y0 - m && y <= c.y1 + m) return false;
  }
  return true;
}

/** 射线法：点是否在多边形内（polygon 为扁平 [x0,y0,x1,y1,...]） */
export function pointInPolygon(x, y, poly) {
  let inside = false;
  const n = Math.floor(poly.length / 2);
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = Number(poly[i * 2]), yi = Number(poly[i * 2 + 1]);
    const xj = Number(poly[j * 2]), yj = Number(poly[j * 2 + 1]);
    if (((yi > y) !== (yj > y)) && (x < (xj - xi) * (y - yi) / (yj - yi) + xi)) inside = !inside;
  }
  return inside;
}

/**
 * 第 2 层走廊采样原语：沿 p0→p1 以 stepMil 步长采样某层地铜，
 * 返回连续覆盖段与无地铜空缺段（含长度 mil 与中点坐标）。
 */
export function segmentCopperRuns(p0, p1, layer, groundCopper, cuts, opts) {
  const o = opts || {};
  const step = Math.max(1, Number(o.stepMil) || DEFAULT_THRESHOLDS.stepMil);
  const margin = o.cutMarginMil != null ? Number(o.cutMarginMil) : DEFAULT_THRESHOLDS.cutMarginMil;
  const dist = Math.hypot(p1.x - p0.x, p1.y - p0.y);
  const steps = Math.max(1, Math.ceil(dist / step));
  const samples = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const x = p0.x + (p1.x - p0.x) * t, y = p0.y + (p1.y - p0.y) * t;
    samples.push({
      d: dist * t, x, y,
      covered: pointInGroundCopper(x, y, layer, groundCopper, cuts, margin)
    });
  }
  // 按连续相同覆盖状态的采样分组；段边界落在相邻两采样点中点，降低离散误差
  const runs = [], gaps = [];
  function record(startD, endD, covered) {
    const t = ((startD + endD) / 2) / (dist || 1);
    const rec = { covered, start: startD, end: endD, length: endD - startD,
      mid: { x: p0.x + (p1.x - p0.x) * t, y: p0.y + (p1.y - p0.y) * t } };
    (covered ? runs : gaps).push(rec);
  }
  let gStart = 0, gCov = samples[0].covered;
  for (let i = 1; i < samples.length; i++) {
    if (samples[i].covered === gCov) continue;
    const boundary = (samples[i - 1].d + samples[i].d) / 2;
    record(gStart, boundary, gCov);
    gStart = boundary; gCov = samples[i].covered;
  }
  record(gStart, dist, gCov);
  return { dist, step, samples: samples.length, runs, gaps };
}

/** 从一组焊盘中找与目标地网一致且距离锚点最近的一对地焊盘 */
function nearestGroundPair(srcPads, dstPads, allowedNets) {
  let best = null;
  for (const a of (srcPads || [])) {
    if (!isGroundNetM5(a.net)) continue;
    if (allowedNets && allowedNets.length && allowedNets.indexOf(a.net) < 0) continue;
    for (const b of (dstPads || [])) {
      if (!isGroundNetM5(b.net)) continue;
      if (allowedNets && allowedNets.length && allowedNets.indexOf(b.net) < 0) continue;
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      if (!best || d < best.dist) best = { a, b, dist: d };
    }
  }
  return best;
}

/**
 * 第 3 层：电源模块回流走廊（主判断）。
 * 每个模块分输入半（Cin 地→IC 地）、输出半（IC 地→Cout 地），各取最近一对地焊盘。
 * @returns {{halves:Array, findings:Array}}
 */
export function checkReturnCorridors(o) {
  const opt = o || {};
  const th = { ...DEFAULT_THRESHOLDS, ...(opt.thresholds || {}) };
  const splitGapMil = toMil(th.splitGapMm, DEFAULT_THRESHOLDS.splitGapMm * MM_TO_MIL);
  const ref = opt.reference || { status: 'UNKNOWN', ok: false };
  const groundCopper = opt.groundCopper || [];
  const cuts = opt.cuts || [];
  const topLayer = opt.topLayer != null ? Number(opt.topLayer) : 1;
  const findings = [], halves = [];

  for (const m of (opt.modules || [])) {
    const type = String(m.type || 'DCDC').toUpperCase();
    const maxMm = type === 'LDO' ? th.ldoMaxMm : th.dcdcMaxMm;
    const maxMil = maxMm * MM_TO_MIL;
    const parts = [
      { key: 'input', label: '输入半', from: m.cinPads || [], to: m.icPads || [] },
      { key: 'output', label: '输出半', from: m.icPads || [], to: m.coutPads || [] }
    ];
    for (const part of parts) {
      const pair = nearestGroundPair(part.from, part.to, opt.groundNets);
      const base = { module: m.name || m.id || 'PWR', type, half: part.key, label: part.label };
      if (!pair) {
        halves.push({ ...base, certainty: 'C', severity: 'UNKNOWN', issue: 'NO_GND_PAIR',
          reason: '未找到成对的地焊盘（数据缺失，无法判定）' });
        findings.push({ ...base, code: 'RETURN_PATH_UNKNOWN', severity: 'UNKNOWN',
          message: base.module + base.label + '：缺少成对地焊盘，无法判定回流走廊' });
        continue;
      }
      const a = pair.a, b = pair.b;
      // 电容地网络与芯片地网络不一致
      if (a.net !== b.net) {
        halves.push({ ...base, certainty: 'A', severity: 'ERROR', issue: 'RETURN_PATH_BROKEN',
          a, b, distMil: num(pair.dist, 1), netA: a.net, netB: b.net });
        findings.push({ ...base, code: 'RETURN_PATH_BROKEN', severity: 'ERROR',
          a, b, distMil: num(pair.dist, 1), netA: a.net, netB: b.net,
          message: base.module + base.label + '：电容地网 ' + a.net + ' 与芯片地网 ' + b.net + ' 不一致，回流路径断开' });
        continue;
      }
      if (!ref.ok) {
        halves.push({ ...base, certainty: 'C', severity: 'UNKNOWN', issue: 'REF_UNKNOWN',
          a, b, distMil: num(pair.dist, 1), reason: ref.reason || '参考层无法确定' });
        findings.push({ ...base, code: 'RETURN_PATH_UNKNOWN', severity: 'UNKNOWN',
          message: base.module + base.label + '：参考层无法确定（' + (ref.reason || '数据不足') + '），按不猜原则不作结论' });
        continue;
      }
      const runs = segmentCopperRuns(a, b, ref.layer, groundCopper, cuts, {
        stepMil: th.stepMil, cutMarginMil: th.cutMarginMil
      });
      // 参考层出现 ≥1.2mm 无地铜空缺，且表层同位置也没地铜补上
      let split = null;
      for (const g of runs.gaps) {
        if (g.length < splitGapMil) continue;
        const topCovered = pointInGroundCopper(g.mid.x, g.mid.y, topLayer, groundCopper, cuts, th.cutMarginMil);
        if (!topCovered) { split = { ...g, topPatched: false }; break; }
      }
      if (split) {
        const sev = type === 'LDO' ? 'WARN' : 'ERROR';
        halves.push({ ...base, certainty: 'A', severity: sev, issue: 'RETURN_PATH_SPLIT',
          a, b, distMil: num(pair.dist, 1), gapMm: num(split.length / MM_TO_MIL, 2),
          gapMid: { x: num(split.mid.x, 1), y: num(split.mid.y, 1) } });
        findings.push({ ...base, code: 'RETURN_PATH_SPLIT', severity: sev,
          gapMm: num(split.length / MM_TO_MIL, 2), gapMid: { x: num(split.mid.x, 1), y: num(split.mid.y, 1) },
          message: base.module + base.label + '：参考层地铜存在 ' + num(split.length / MM_TO_MIL, 2) +
            'mm 无铜空缺且表层未补（中点 ' + num(split.mid.x, 0) + ',' + num(split.mid.y, 0) + '）' });
        continue;
      }
      if (pair.dist > maxMil) {
        halves.push({ ...base, certainty: 'B', severity: 'WARN', issue: 'LONG_GND_RETURN_LOOP',
          a, b, distMil: num(pair.dist, 1), distMm: num(pair.dist / MM_TO_MIL, 2), limitMm: maxMm });
        findings.push({ ...base, code: 'LONG_GND_RETURN_LOOP', severity: 'WARN',
          distMm: num(pair.dist / MM_TO_MIL, 2), limitMm: maxMm,
          message: base.module + base.label + '：地焊盘间距 ' + num(pair.dist / MM_TO_MIL, 2) +
            'mm 超过 ' + (type === 'LDO' ? 'LDO 15mm' : 'DCDC 12mm') + ' 经验阈值' });
        continue;
      }
      // 没断、不超长：确定完整（A 仅表示数据能确定，不等于回流质量好）
      const largestGap = runs.gaps.reduce((mx, g) => Math.max(mx, g.length), 0);
      halves.push({ ...base, certainty: 'A', severity: 'OK', issue: 'CONTINUOUS',
        a, b, distMil: num(pair.dist, 1), maxGapMm: num(largestGap / MM_TO_MIL, 2) });
    }
  }
  return { halves, findings };
}

/**
 * 第 4 层 A/B/C 风险裁决：
 *   任一半确定断裂（ERROR）→ 整体 A（断）；一半无法判（C）→ 整体 C；其余 B。
 *   再映射四态 PASS/REVIEW/WARN/FAIL；REVIEW/UNKNOWN 不算确认问题。
 */
export function returnRiskVerdict(halves) {
  const list = halves || [];
  if (!list.length) return { risk: 'C', state: 'UNKNOWN', confirmedIssue: false,
    summary: '无电源模块回流走廊数据，无法判定' };
  const broken = list.some(h => h.severity === 'ERROR');
  const unknown = list.some(h => h.certainty === 'C');
  const warn = list.some(h => h.severity === 'WARN');
  let risk, state;
  if (broken) { risk = 'A'; state = 'FAIL'; }
  else if (unknown) { risk = 'C'; state = 'UNKNOWN'; }
  else if (warn) { risk = 'B'; state = 'WARN'; }
  else { risk = 'B'; state = 'PASS'; }
  const summary = state === 'FAIL' ? '存在确定断裂的回流走廊' :
    state === 'UNKNOWN' ? '数据缺失或部分无法确定，需人工复核' :
    state === 'WARN' ? '回流走廊连续但存在潜在风险' : '回流走廊几何连续（不代表阻抗/电感达标）';
  return { risk, state, confirmedIssue: state === 'FAIL', summary,
    counts: { total: list.length, ok: list.filter(h => h.severity === 'OK').length,
      warn: list.filter(h => h.severity === 'WARN').length,
      error: list.filter(h => h.severity === 'ERROR').length,
      unknown: list.filter(h => h.severity === 'UNKNOWN').length } };
}

/**
 * 覆盖率与跨分割检查（第 3 层补充）：
 *   IC / 电感 / 走线下方参考层地铜覆盖率低于阈值；信号线跨参考层槽、
 *   开关节点跨分割、跨地域；多地系统查分类与桥接元件，不自动判不同地名是错。
 */
export function checkCoverageAndSplits(o) {
  const opt = o || {};
  const th = { ...DEFAULT_THRESHOLDS, ...(opt.thresholds || {}) };
  const ref = opt.reference || { status: 'UNKNOWN', ok: false };
  const groundCopper = opt.groundCopper || [], cuts = opt.cuts || [];
  const findings = [];
  const coverage = [];
  const margin = th.cutMarginMil;

  function coverageOf(box, layer) {
    const step = Math.max(8, th.stepMil * 2);
    let total = 0, hit = 0;
    for (let x = box.x0 + step / 2; x <= box.x1; x += step) {
      for (let y = box.y0 + step / 2; y <= box.y1; y += step) {
        total++;
        if (pointInGroundCopper(x, y, layer, groundCopper, cuts, margin)) hit++;
      }
    }
    return total ? (hit / total) * 100 : 0;
  }

  if (ref.ok) {
    for (const item of (opt.coverageBoxes || [])) {
      const pct = coverageOf(item.box, ref.layer);
      let severity = 'OK';
      if (pct < th.coverageErrPct) severity = 'ERROR';
      else if (pct < th.coverageWarnPct) severity = 'WARN';
      coverage.push({ name: item.name || '区域', pct: num(pct, 1), severity });
      if (severity !== 'OK') findings.push({
        code: 'REF_COVERAGE_LOW', severity,
        message: (item.name || '区域') + '：参考层(第 ' + ref.layer + ' 层)地铜覆盖率 ' +
          num(pct, 1) + '%（阈值 ' + th.coverageWarnPct + '% WARN / ' + th.coverageErrPct + '% ERROR）'
      });
    }
  }

  // 信号线 / 开关节点跨参考层槽：沿线采样参考层，若出现 ≥1.2mm 无地铜空缺
  const splitGapMil = toMil(th.splitGapMm, DEFAULT_THRESHOLDS.splitGapMm * MM_TO_MIL);
  for (const tr of (opt.traces || [])) {
    if (!ref.ok || Number(tr.layer) !== Number(opt.signalLayer)) continue;
    if (isGroundNetM5(tr.net)) continue;
    const a = { x: tr.x1, y: tr.y1 }, b = { x: tr.x2, y: tr.y2 };
    const runs = segmentCopperRuns(a, b, ref.layer, groundCopper, cuts, {
      stepMil: th.stepMil, cutMarginMil: th.cutMarginMil
    });
    const big = runs.gaps.filter(g => g.length >= splitGapMil);
    if (!big.length) continue;
    const isSw = !!tr.swNet || /^(SW|LX|PH|BOOST|SWITCH)/i.test(String(tr.net || ''));
    const code = isSw ? 'SW_NODE_SPLIT_CROSSING' : 'REF_PLANE_SLOT_CROSSING';
    findings.push({ code, severity: isSw ? 'ERROR' : 'WARN', net: tr.net,
      gapMm: num(Math.max(...big.map(g => g.length)) / MM_TO_MIL, 2),
      message: (isSw ? '开关节点 ' : '信号线 ') + tr.net + ' 跨参考层地铜槽，最大空缺 ' +
        num(Math.max(...big.map(g => g.length)) / MM_TO_MIL, 2) + 'mm' });
  }

  // 多地系统分类与桥接元件：只统计提示，不自动判不同地名是错
  const domains = {};
  for (const n of (opt.groundNets || [])) {
    const d = groundDomainOf(n);
    if (d) (domains[d] = domains[d] || []).push(n);
  }
  const domainNames = Object.keys(domains);
  if (domainNames.length > 1) {
    findings.push({ code: 'MULTI_GROUND_DOMAIN', severity: 'REVIEW',
      domains: domainNames, bridges: (opt.bridges || []).slice(),
      message: '多地系统 ' + domainNames.join('/') + '（桥接元件 ' + (opt.bridges || []).join('、') +
        ' 或隔离意图需人工确认，不自动判不同地名为错）' });
    if (!(opt.bridges || []).length) {
      findings.push({ code: 'CROSS_GROUND_DOMAIN', severity: 'REVIEW',
        message: '存在 ' + domainNames.join('/') + ' 多地网络，未发现桥接元件，需核对跨地域回流' });
    }
  }
  return { coverage, findings };
}

/**
 * 顶层入口：串起四层判断，输出结构化结论（含明确局限）。
 * 输入坐标统一为 mil；阈值以 mm 给出（见 DEFAULT_THRESHOLDS）。
 */
export function auditReturnPaths(input) {
  const inp = input || {};
  const th = { ...DEFAULT_THRESHOLDS, ...(inp.thresholds || {}) };
  const groundNets = (inp.groundNets || []).filter(isGroundNetM5);
  const ref = chooseReference({
    signalLayer: inp.signalLayer != null ? inp.signalLayer : 1,
    stackup: inp.stackup, groundCopper: inp.groundCopper, groundNets
  });
  const corridors = checkReturnCorridors({
    modules: inp.modules, reference: ref, groundCopper: inp.groundCopper,
    cuts: inp.cuts, groundNets, topLayer: inp.topLayer != null ? inp.topLayer : 1, thresholds: th
  });
  const cs = checkCoverageAndSplits({
    reference: ref, groundCopper: inp.groundCopper, cuts: inp.cuts,
    coverageBoxes: inp.coverageBoxes, traces: inp.traces,
    signalLayer: inp.signalLayer != null ? inp.signalLayer : 1,
    groundNets, bridges: inp.bridges, thresholds: th
  });
  const verdict = returnRiskVerdict(corridors.halves);
  const findings = corridors.findings.concat(cs.findings);
  const severityRank = { ERROR: 3, WARN: 2, REVIEW: 1, UNKNOWN: 0, OK: 0 };
  const worst = findings.reduce((m, f) => Math.max(m, severityRank[f.severity] || 0), 0);
  const state = verdict.state === 'FAIL' || worst >= 3 ? 'FAIL' :
    verdict.state === 'UNKNOWN' ? 'UNKNOWN' :
    verdict.state === 'WARN' || worst >= 2 ? 'WARN' :
    verdict.state === 'PASS' ? 'PASS' : 'REVIEW';
  return {
    reference: ref, corridors, coverage: cs.coverage, findings,
    verdict: { ...verdict, state, confirmedIssue: state === 'FAIL' },
    limitations: LIMITATIONS.slice(),
    thresholds: th
  };
}
