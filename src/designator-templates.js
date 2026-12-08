/**
 * 位号排布批量规则模板（加分项 #10）
 *
 * 把 0.9.0 的位号三关排布（见 extension/js/index.js 的 planDesignators）
 * 抽象成可配置规则集：预设 + 自定义，供批量套用与面板/入口共用。
 *
 * 模板不重排算法本体，只产出「参数 + 候选方向/环策略」，
 * 算法调用方读模板即可得到与内置行为一致、且可复用的排布策略。
 */

/** 四方向 / 八方向候选（顺序影响优先级：先上下，再左右，再四角） */
export const DIRECTIONS_4 = ['below', 'above', 'right', 'left'];
export const DIRECTIONS_8 = [
  'below', 'above', 'right', 'left',
  '右下', '左下', '右上', '左上'
];

/** 预设模板。数值单位 mil，与面板口径一致。 */
export const PRESETS = {
  compact: {
    name: 'compact', label: '紧凑',
    clearance: 8, padGap: 4, edge: 10,
    ringStep: 14, cornerRingBoost: 20,
    directions: DIRECTIONS_8, hide: false,
    note: '位号贴近元件，适合高密度板；安全间距小'
  },
  standard: {
    name: 'standard', label: '标准',
    clearance: 12, padGap: 6, edge: 15,
    ringStep: 20, cornerRingBoost: 30,
    directions: DIRECTIONS_8, hide: false,
    note: '与 0.9.0 内置行为一致：三环八方向、大件优先'
  },
  relaxed: {
    name: 'relaxed', label: '宽松',
    clearance: 20, padGap: 10, edge: 25,
    ringStep: 30, cornerRingBoost: 40,
    directions: DIRECTIONS_4, hide: false,
    note: '只上下左右四方向，位号离焊盘远，易读'
  },
  hidden: {
    name: 'hidden', label: '隐藏',
    clearance: 0, padGap: 0, edge: 0,
    ringStep: 0, cornerRingBoost: 0,
    directions: [], hide: true,
    note: '不排布位号，等效隐藏（可撤销）'
  }
};

/** 取模板（深拷贝，避免调用方改写预设）。 */
export function getTemplate(name) {
  const key = String(name || '').toLowerCase();
  if (!Object.prototype.hasOwnProperty.call(PRESETS, key)) {
    throw new Error(`未知位号模板：${name}（可选 ${Object.keys(PRESETS).join('/')}）`);
  }
  return JSON.parse(JSON.stringify(PRESETS[key]));
}

/** 列出全部预设名。 */
export function listTemplates() {
  return Object.keys(PRESETS);
}

/**
 * 由模板 + 覆盖项生成最终配置。
 * @param {string} presetName 预设名
 * @param {object} overrides 覆盖 { clearance, padGap, edge, ringStep, directions, hide }
 */
export function resolveTemplate(presetName = 'standard', overrides = {}) {
  const t = getTemplate(presetName);
  for (const k of ['clearance', 'padGap', 'edge', 'ringStep', 'cornerRingBoost', 'hide']) {
    if (overrides[k] != null) {
      if (typeof t[k] === 'number' && !Number.isFinite(overrides[k])) {
        throw new Error(`${k} 必须是有限数`);
      }
      t[k] = overrides[k];
    }
  }
  if (overrides.directions != null) {
    const allowed = new Set(DIRECTIONS_8);
    for (const d of overrides.directions) {
      if (!allowed.has(d)) throw new Error(`未知方向：${d}`);
    }
    t.directions = [...overrides.directions];
  }
  t.clearance = Math.max(0, t.clearance);
  t.padGap = Math.max(0, t.padGap);
  return t;
}

/**
 * 生成三环候选点的环偏移（mil）。与 planDesignators 的 rings 构造一致：
 *   环1 = clearance
 *   环2 = clearance + hh + ringStep
 *   环3 = 环2 + max(2·ringStep, hh + cornerRingBoost)
 * @param {object} tpl resolveTemplate 结果
 * @param {number} hh 位号文字半高（mil）
 */
export function ringOffsets(tpl, hh) {
  if (tpl.hide) return [];
  const r1 = tpl.clearance;
  const r2 = r1 + hh + tpl.ringStep;
  const r3 = r2 + Math.max(2 * tpl.ringStep, hh + tpl.cornerRingBoost);
  return [r1, r2, r3];
}

/**
 * 按模板为一批元件生成排布任务参数（大件优先，与内置一致）。
 * @param {Array<{id:string,padL?:number,padR?:number,padB?:number,padT?:number,hw:number,hh:number}>} comps
 * @param {object} tpl resolveTemplate 结果
 * @returns {Array<{id,area,params}>} 按面积降序
 */
export function planTemplate(comps, tpl = resolveTemplate('standard')) {
  if (!Array.isArray(comps)) throw new Error('planTemplate: comps 必须是数组');
  if (tpl.hide) return [];
  return comps
    .map(c => {
      const area = ((c.padL ?? c.hw) + (c.padR ?? c.hw)) * ((c.padB ?? c.hh) + (c.padT ?? c.hh));
      return { id: c.id, area, params: { clearance: tpl.clearance, padGap: tpl.padGap, edge: tpl.edge } };
    })
    .sort((a, b) => b.area - a.area);
}
