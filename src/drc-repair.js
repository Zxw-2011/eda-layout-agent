/**
 * DRC 违规自动修复 Agent
 *
 * 闭环：PCB_Drc.checkDetailed() 违规清单
 *   → 纯几何修复计划（可解释、可预览）
 *   → Transaction 事务（dry-run → commit；失败 rollback）
 *   → 复验（真实模式调 PCB_Drc.check；Mock 模式重算几何冲突）
 *
 * 设计原则：
 *   1. 只移动元件（PCB_PrimitiveComponent.modify，稳定 API），不碰 @alpha 的 PCB_Source*。
 *   2. 解不开就不动：超出 maxShift 或会引入新冲突的违规跳过，宁可留下并报告，不可产生半成品。
 *   3. 每批修改都在命令组内，失败整体回滚；ok:true 只代表代码跑了，业务结果由复验兜底。
 */

import { Transaction } from './transaction.js';

/** 可自动修复的违规类型（其余类型只报告不强改）。v1.3 扩充别名覆盖更多官方 DRC 命名。 */
export const SUPPORTED_TYPES = new Set([
  'pad_overlap', 'component_overlap', 'clearance', 'edge_clearance', 'silkscreen_overlap',
  'pad_clearance', 'silk_overlap', 'silkscreen_clearance', 'courtyard_overlap',
  'component_clearance', 'hole_clearance', 'short_circuit', 'overlap'
]);

/** 单元件越界类违规（指向一个元件，把它推回板内），与双元件分离类区分处理。 */
export const EDGE_TYPES = new Set(['edge_clearance', 'board_edge_clearance', 'edge']);

/**
 * 把单个元件推回板内（给定板框 bbox 与边距）。
 * @returns {{x,y}|null} 新坐标；已在界内或无法修正返回 null
 */
export function pushInsideBoard(c, bbox, { margin = 15 } = {}) {
  if (!bbox) return null;
  const A = halfSize(c);
  const minX = bbox.x0 + margin + A.hw;
  const maxX = bbox.x1 - margin - A.hw;
  const minY = bbox.y0 + margin + A.hh;
  const maxY = bbox.y1 - margin - A.hh;
  if (minX > maxX || minY > maxY) return null; // 板太小，放不下
  const nx = Math.min(maxX, Math.max(minX, c.x));
  const ny = Math.min(maxY, Math.max(minY, c.y));
  if (Math.abs(nx - c.x) < 1e-6 && Math.abs(ny - c.y) < 1e-6) return null;
  return { x: Math.round(nx), y: Math.round(ny) };
}

/** 从 checkDetailed 的多样字段中宽容提取组件 id。 */
export function parseViolation(v) {
  const type = String(v.type || v.rule || v.ruleName || v.name || '').toLowerCase();
  const target = v.target || v.primitiveId || v.componentId || v.component || null;
  const other = v.other || v.otherId || v.relatedId || v.related || null;
  return { id: v.id || `${type}:${target}:${other}`, type, target, other, raw: v };
}

function halfSize(c) {
  const hw = c.hw ?? (c.w != null ? c.w / 2 : 5);
  const hh = c.hh ?? (c.h != null ? c.h / 2 : 5);
  return { hw, hh };
}

/** 两个矩形是否冲突（含安全间距）。 */
export function overlaps(a, b, minGap = 10) {
  const A = halfSize(a), B = halfSize(b);
  const dx = Math.abs(a.x - b.x), dy = Math.abs(a.y - b.y);
  return dx < A.hw + B.hw + minGap && dy < A.hh + B.hh + minGap;
}

/**
 * 求把 b 移出 a 的最小位移（沿代价较小的轴）。
 * @returns {{x:number,y:number}|null} b 的新坐标；null 表示原本不冲突
 */
export function separate(a, b, minGap = 10) {
  const A = halfSize(a), B = halfSize(b);
  let dx = b.x - a.x, dy = b.y - a.y;
  const needX = A.hw + B.hw + minGap;
  const needY = A.hh + B.hh + minGap;
  if (Math.abs(dx) >= needX || Math.abs(dy) >= needY) return null;
  const costX = needX - Math.abs(dx);
  const costY = needY - Math.abs(dy);
  if (costX <= costY) {
    const dir = dx === 0 ? 1 : Math.sign(dx);
    return { x: Math.round(a.x + dir * needX), y: b.y };
  }
  const dir = dy === 0 ? 1 : Math.sign(dy);
  return { x: b.x, y: Math.round(a.y + dir * needY) };
}

/** 统计当前布局的几何冲突数（Mock 复验与修复后自检共用）。 */
export function countGeometricConflicts(components, minGap = 10) {
  let n = 0;
  for (let i = 0; i < components.length; i++) {
    for (let j = i + 1; j < components.length; j++) {
      if (overlaps(components[i], components[j], minGap)) n++;
    }
  }
  return n;
}

/**
 * 生成修复计划。不修改输入。
 * @returns {{operations:Array, skipped:Array, unchanged:Array}}
 */
export function planRepairs(violations, components, { minGap = 10, maxShift = 200, board } = {}) {
  const byId = new Map(components.map(c => [c.id, c]));
  const operations = [], skipped = [], unchanged = [];
  // 已答应移动的位置先占位，避免同批修复互相打架
  const working = components.map(c => ({ ...c }));
  const wById = new Map(working.map(c => [c.id, c]));

  for (const raw of violations) {
    const v = parseViolation(raw);
    if (!SUPPORTED_TYPES.has(v.type)) {
      skipped.push({ id: v.id, type: v.type, reason: '不支持自动修复' });
      continue;
    }
    // 单元件越界：把元件推回板内（v1.3 新增）
    if (EDGE_TYPES.has(v.type) && (!v.other || !wById.get(v.other))) {
      const c = v.target && wById.get(v.target);
      if (!c) {
        skipped.push({ id: v.id, type: v.type, reason: '越界违规未定位到元件' });
        continue;
      }
      if (!board) {
        skipped.push({ id: v.id, type: v.type, reason: '缺少板框 board，无法修正越界' });
        continue;
      }
      const next = pushInsideBoard(c, board, { margin: minGap });
      if (!next) {
        unchanged.push({ id: v.id, reason: '元件已在板内或板框过小' });
        continue;
      }
      const shift = Math.hypot(next.x - c.x, next.y - c.y);
      if (shift > maxShift) {
        skipped.push({ id: v.id, type: v.type, reason: `回推位移 ${Math.round(shift)}mil 超过上限` });
        continue;
      }
      operations.push({
        target: c.id, change: next,
        reason: `修复 ${v.type}：将 ${c.id} 推回板内边距 ${minGap}mil`,
        violationId: v.id, violationType: v.type
      });
      c.x = next.x; c.y = next.y;
      continue;
    }
    const a = v.target && wById.get(v.target);
    const b = v.other && wById.get(v.other);
    if (!a || !b) {
      skipped.push({ id: v.id, type: v.type, reason: '违规未指向两个可定位元件' });
      continue;
    }

    // 锁定元件不动；若两个都锁，跳过
    let mover = b, anchor = a;
    if (b.locked && !a.locked) { mover = a; anchor = b; }
    else if (a.locked && !b.locked) { mover = b; anchor = a; }
    else if (a.locked && b.locked) {
      skipped.push({ id: v.id, type: v.type, reason: '双方均锁定' });
      continue;
    }

    const next = separate(anchor, mover, minGap);
    if (!next) {
      unchanged.push({ id: v.id, reason: '当前已满足间距' });
      continue;
    }
    const shift = Math.hypot(next.x - mover.x, next.y - mover.y);
    if (shift > maxShift) {
      skipped.push({ id: v.id, type: v.type, reason: `位移 ${Math.round(shift)}mil 超过上限 ${maxShift}mil` });
      continue;
    }

    // 试探：新位置是否对其他元件引入新冲突
    const trial = { ...mover, ...next };
    const conflictWith = working.find(c => c.id !== mover.id && c.id !== anchor.id && overlaps(trial, c, minGap));
    if (conflictWith) {
      skipped.push({ id: v.id, type: v.type, reason: `移动后会与 ${conflictWith.id} 冲突` });
      continue;
    }

    operations.push({
      target: mover.id,
      change: next,
      reason: `修复 ${v.type}：与 ${anchor.id} 分离至最小间距 ${minGap}mil`,
      violationId: v.id,
      violationType: v.type
    });
    mover.x = next.x;
    mover.y = next.y;
  }

  return { operations, skipped, unchanged };
}

/**
 * 执行修复闭环。
 * @param {object} args
 * @param {Array}  args.violations  checkDetailed 返回的违规数组
 * @param {Array}  args.components  当前元件状态
 * @param {object} [args.eda]       EdaClient 实例；不传则 Mock
 * @returns {{ok, state, plan, report, before, after, violationsBefore, violationsAfter}}
 */
export function repairDrc({ violations, components, eda = null, minGap = 10, maxShift = 200, failInject = false, board = null }) {
  const plan = planRepairs(violations, components, { minGap, maxShift, board });
  const before = countGeometricConflicts(components, minGap);

  if (!plan.operations.length) {
    return {
      ok: true,
      state: 'NOOP',
      plan,
      before,
      after: before,
      violationsBefore: violations.length,
      violationsAfter: violations.length,
      reason: '无可安全执行的修复，保持原样'
    };
  }

  const operations = plan.operations.map(op => ({
    ...op,
    apply: eda ? (client) => client.moveComponent(op.target, op.change.x, op.change.y) : undefined
  }));

  const tx = new Transaction(eda);
  const result = tx.run(components, operations, { failInject });
  if (!result.ok) {
    return {
      ok: false,
      state: result.state,
      error: result.error,
      plan,
      report: result.report,
      violationsBefore: violations.length,
      violationsAfter: violations.length
    };
  }

  const afterComponents = components.map(c => {
    const op = plan.operations.find(o => o.target === c.id);
    return op ? { ...c, ...op.change } : { ...c };
  });

  // 客观复验：真实模式再次调用 DRC；Mock 模式重算几何冲突
  let violationsAfter;
  if (eda && typeof eda.drcCheck === 'function') {
    const check = eda.drcCheck();
    violationsAfter = check?.value?.violations ?? check?.violations ?? violations.length;
  } else {
    violationsAfter = countGeometricConflicts(afterComponents, minGap);
  }

  return {
    ok: true,
    state: result.state,
    plan,
    preview: result.preview,
    report: result.report,
    before,
    after: violationsAfter,
    violationsBefore: violations.length,
    violationsAfter,
    afterComponents,
    improved: violationsAfter < violations.length
  };
}
