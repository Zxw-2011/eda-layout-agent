/**
 * BOM 与网表一致性反向核验（加分项 #9）
 *
 * 拦截「BOM 与网表对不上」导致的废板事故：
 *   1. 位号集合比对：BOM 有但网表无（多余料）/ 网表有但 BOM 无（缺料）
 *   2. 封装比对：同一位号两处封装不一致
 *   3. 网络连通性比对：给定期望网表，核对实际网表的每条网络成员是否一致（错连/漏连/多连）
 *
 * 输入是已解析的结构化数据（真实 EDA 导出文件由调用方解析后传入），
 * 这样模块本身可离线测试，解析层可按真实导出格式替换。
 */

/**
 * 解析简单网表文本为 { refs:Set, nets:Map<网络名, Set<位号.引脚>> }。
 * 支持常见格式：每行 `NET_NAME : R1.1 C2.2 U3.5`，忽略 `#` 注释与空行。
 */
export function parseNetlist(text) {
  if (typeof text !== 'string') throw new Error('parseNetlist: text 必须是字符串');
  const nets = new Map();
  const refs = new Set();
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/#.*$/, '').trim();
    if (!line) continue;
    const sep = line.indexOf(':');
    if (sep < 0) continue;
    const name = line.slice(0, sep).trim();
    const members = line.slice(sep + 1).trim().split(/\s+/).filter(Boolean);
    if (!nets.has(name)) nets.set(name, new Set());
    for (const m of members) {
      nets.get(name).add(m);
      refs.add(m.split('.')[0]); // 位号 = 成员去掉 .引脚
    }
  }
  return { refs, nets };
}

/**
 * 解析 BOM 文本为 Map<位号, {value, footprint}>。
 * 支持 CSV/TSV：首行为表头，需含「位号/Designator/Ref」与可选「封装/Footprint/Package」列。
 */
export function parseBom(text, { delimiter } = {}) {
  if (typeof text !== 'string') throw new Error('parseBom: text 必须是字符串');
  const lines = text.split(/\r?\n/).filter(l => l.trim());
  if (lines.length === 0) return new Map();
  const dl = delimiter || (lines[0].includes('\t') ? '\t' : ',');
  const header = lines[0].split(dl).map(h => h.trim().toLowerCase());
  const refIdx = header.findIndex(h => ['位号', 'designator', 'ref', 'reference'].includes(h));
  const fpIdx = header.findIndex(h => ['封装', 'footprint', 'package'].includes(h));
  const valIdx = header.findIndex(h => ['值', 'value', '参数'].includes(h));
  if (refIdx < 0) throw new Error('parseBom: 找不到位号列（需含 位号/Designator/Ref）');
  const map = new Map();
  for (const line of lines.slice(1)) {
    const cols = line.split(dl);
    // 一个 BOM 行可能含多个位号（R1,R2 或 R1 R2）
    const tokens = (cols[refIdx] || '').trim().split(/[\s,]+/).filter(Boolean);
    for (const ref of tokens) {
      map.set(ref, {
        value: valIdx >= 0 ? (cols[valIdx] || '').trim() : '',
        footprint: fpIdx >= 0 ? (cols[fpIdx] || '').trim() : ''
      });
    }
  }
  return map;
}

/**
 * 交叉核验 BOM 与网表，以及可选的实际网表 vs 期望网表。
 * @param {Map} bom  parseBom 结果 Map<位号,{value,footprint}>
 * @param {{refs:Set,nets:Map}} netlist  parseNetlist 结果
 * @param {object} opts { footprints?:Map<位号,string> 实际封装, expectedNets?:Map<string,Set> 期望网表 }
 */
export function verify({ bom, netlist, footprints, expectedNets } = {}) {
  if (!(bom instanceof Map)) throw new Error('verify: bom 必须是 Map');
  if (!netlist || !(netlist.refs instanceof Set) || !(netlist.nets instanceof Map)) {
    throw new Error('verify: netlist 必须是 {refs:Set, nets:Map}');
  }
  const issues = [];

  // 1. 位号集合比对
  const bomRefs = new Set(bom.keys());
  const netRefs = netlist.refs;
  for (const ref of bomRefs) {
    if (!netRefs.has(ref)) issues.push({ type: 'EXTRA_IN_BOM', ref, detail: 'BOM 有位号但网表无对应元件' });
  }
  for (const ref of netRefs) {
    if (!bomRefs.has(ref)) issues.push({ type: 'MISSING_IN_BOM', ref, detail: '网表有位号但 BOM 缺料' });
  }

  // 2. 封装比对（若提供实际封装）
  if (footprints instanceof Map) {
    for (const [ref, b] of bom.entries()) {
      if (!b.footprint) continue;
      const actual = footprints.get(ref);
      if (actual && actual !== b.footprint) {
        issues.push({ type: 'FOOTPRINT_MISMATCH', ref, bom: b.footprint, actual, detail: '封装不一致' });
      }
    }
  }

  // 3. 网络连通性比对（若提供期望网表）
  if (expectedNets instanceof Map) {
    for (const [name, expect] of expectedNets) {
      const actual = netlist.nets.get(name);
      if (!actual) {
        issues.push({ type: 'NET_MISSING', net: name, detail: '期望网络在实际网表中缺失' });
        continue;
      }
      for (const pin of expect) {
        if (!actual.has(pin)) issues.push({ type: 'NET_PIN_MISSING', net: name, pin, detail: '网络成员漏连' });
      }
      for (const pin of actual) {
        if (!expect.has(pin)) issues.push({ type: 'NET_PIN_EXTRA', net: name, pin, detail: '网络成员多连/错连' });
      }
    }
    for (const name of netlist.nets.keys()) {
      if (!expectedNets.has(name)) issues.push({ type: 'NET_EXTRA', net: name, detail: '实际网表多出未期望网络' });
    }
  }

  return {
    ok: issues.length === 0,
    issueCount: issues.length,
    issues,
    summary: issues.length === 0
      ? `BOM(${bomRefs.size}) 与网表(${netRefs.size} 位号/${netlist.nets.size} 网络) 一致`
      : `发现 ${issues.length} 处不一致（${[...new Set(issues.map(i => i.type))].join(', ')}）`
  };
}
