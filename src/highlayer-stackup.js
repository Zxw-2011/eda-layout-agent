/**
 * 高多层（10~32+）参数化层叠生成（A7 增量）
 *
 * 依据嘉立创 EDA 阻抗计算器用户指南（2026-11-10）：
 *   · 4~8 层用南亚 NP-155F 芯板；10 层及以上用生益 S1000-2M。
 *   · 内层铜 0.5oz 实际 15.2μm（0.0152mm），外层 1oz = 0.035mm。
 *   · 4 种阻抗类型：共面单端 / 共面差分 / 单端(非共面) / 差分(非共面)。
 *   · 内层信号可指定上/下参考层，参考层必须是完整地平面。
 *   · 3313 取代 2313，厚度与 dk 相同。
 *
 * 官网只公开 2/4/6 层的标准阻抗叠层代号；10 层及以上由计算器按层数/板厚/铜厚
 * 即时求解并推荐层叠，没有固定代号。本模块按同一材料体系与对称压合规则生成
 * 参考叠层，供本项目阻抗求解使用；代号为参数化命名，非嘉立创下单代号。
 */

/** 预浸料（PP）介电常数，与 stackups.json 的 dkTable 一致。 */
export const PP_DK = { '7628': 4.4, '3313': 4.1, '1080': 3.91, '2116': 4.16 };
/** 芯板介电常数：4~8 层 NP-155F 与 10+ 层 S1000-2M 均按 4.6 口径。 */
export const CORE_DK = 4.6;
/** 10 层以上芯板材料（官方口径）。 */
export const CORE_MATERIAL_HI = '生益 S1000-2M';
export const CORE_MATERIAL_MID = '南亚 NP-155F';

export const CU_OUTER_MM = 0.035; // 1oz
export const CU_INNER_MM = 0.0152; // 0.5oz 实际厚度
const PP_NOMINAL = { '1080': 0.0764, '3313': 0.0994, '2116': 0.1164, '7628': 0.2104 };

/**
 * 生成对称层叠。
 * @param {object} opts { layers:总铜层数(偶数), thicknessMm:成品板厚, ppType:'1080'|'3313'|'2116'|'7628', oz:外层铜oz }
 * @returns {{id,layers,signalLayers,copperLayers,material,generated:true}}
 */
export function buildStackup(opts = {}) {
  const layers = Number(opts.layers);
  const thickness = opts.thicknessMm == null ? 1.6 : Number(opts.thicknessMm);
  const ppType = PP_DK[opts.ppType] ? opts.ppType : '1080';
  if (!(layers >= 4 && layers % 2 === 0)) throw new Error('层数须为 >=4 的偶数');
  if (!(thickness > 0)) throw new Error('板厚须为正数');

  const nDie = layers - 1; // 铜层之间的介质间隙数
  const cuTotal = layers * CU_INNER_MM + 2 * (CU_OUTER_MM - CU_INNER_MM);
  const dieTotal = thickness - cuTotal;
  if (!(dieTotal > 0)) throw new Error(`板厚 ${thickness}mm 不足以容纳 ${layers} 层铜`);
  // 每个间隙平均介质厚度；对称结构中内芯与外层 PP 可不同，此处按平均值给出对称参考叠层
  const gapMm = dieTotal / nDie;
  const dk = layers >= 10 ? CORE_DK : CORE_DK;

  const out = [];
  out.push({ name: 'L1', kind: 'copper', label: '外层铜 1oz', mm: CU_OUTER_MM });
  for (let i = 2; i <= layers - 1; i++) {
    out.push({ name: 'PP', kind: 'pp', label: `PP ${ppType}（介质间隙 ${i - 1}）`, mm: round4(gapMm), dk: PP_DK[ppType] });
    out.push({ name: `L${i}`, kind: 'copper', label: '内层铜 0.5oz', mm: CU_INNER_MM });
  }
  out.push({ name: 'PP', kind: 'pp', label: `PP ${ppType}（表层间隙）`, mm: round4(gapMm), dk: PP_DK[ppType] });
  out.push({ name: `L${layers}`, kind: 'copper', label: '外层铜 1oz', mm: CU_OUTER_MM });

  // 信号层参考介质：表层取表层 PP 厚度，内层取上下相邻介质厚度之和的均值（对称带状线口径）
  const signalLayers = [];
  for (let L = 1; L <= layers; L++) {
    const isOuter = L === 1 || L === layers;
    signalLayers.push({
      layer: L,
      isOuter,
      hMil: round4(gapMm * 39.3701),
      dk: isOuter ? PP_DK[ppType] : dk,
      model: isOuter ? 'microstrip' : 'stripline',
      note: isOuter ? '表层微带，参考相邻地平面' : '内层带状线，参考相邻地平面'
    });
  }
  const id = `JLC${String(layers).padStart(2, '0')}${String(Math.round(thickness * 10)).padStart(2, '0')}H-${ppType}`;
  return {
    id,
    group: `${layers} 层 ${thickness}mm · 参数化`,
    note: `${layers} 层对称参考叠层；${layers >= 10 ? CORE_MATERIAL_HI : CORE_MATERIAL_MID}；` +
      `介质间隙均分 ${round4(gapMm)}mm。参数化生成，非嘉立创下单代号，投产前用官网计算器复核。`,
    copperLayers: layers,
    nominalMm: thickness,
    finishedMm: round4(cuTotal + gapMm * nDie),
    generated: true,
    material: layers >= 10 ? CORE_MATERIAL_HI : CORE_MATERIAL_MID,
    ppType,
    layers: out,
    signalLayers
  };
}

function round4(v) { return Math.round(v * 10000) / 10000; }

/** 支持的最大层数提醒：嘉立创可产高多层，32 层以上需联系客服确认工艺。 */
export function layerAdvisory(layers) {
  const n = Number(layers);
  if (n <= 8) return '4~8 层：NP-155F 芯板，官网计算器直接支持';
  if (n <= 32) return `${n} 层：S1000-2M 芯板，官网计算器按层数即时求解；下单时选对应材料`;
  return `${n} 层：超出常规 32 层口径，下单前须联系嘉立创客服确认工艺与交期`;
}
