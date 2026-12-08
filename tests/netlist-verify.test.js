import test from 'node:test';
import assert from 'node:assert/strict';
import { parseNetlist, parseBom, verify } from '../src/netlist-verify.js';

const goodNet = `
# 电源网络
VCC : U1.8 R1.1 C1.1
GND : U1.4 R1.2 C1.2
SIG : U1.1 R2.1
`;
const goodBom = `位号,值,封装
U1,NE555,DIP-8
R1,10k,0603
R2,1k,0603
C1,100nF,0603
`;

test('netlist: parseNetlist 正确解析网络与位号', () => {
  const nl = parseNetlist(goodNet);
  assert.deepEqual([...nl.refs].sort(), ['C1', 'R1', 'R2', 'U1']);
  assert.equal(nl.nets.get('VCC').size, 3);
  assert.ok(nl.nets.get('VCC').has('U1.8'));
});

test('netlist: parseBom 解析 CSV 与多位号行', () => {
  const bom = parseBom(goodBom);
  assert.equal(bom.size, 4);
  assert.equal(bom.get('U1').footprint, 'DIP-8');
  const multi = parseBom('Designator,Value\nR1 R2,10k\n');
  assert.ok(multi.has('R1') && multi.has('R2'));
});

test('netlist: 一致数据核验通过', () => {
  const r = verify({ bom: parseBom(goodBom), netlist: parseNetlist(goodNet) });
  assert.equal(r.ok, true);
  assert.equal(r.issueCount, 0);
});

test('netlist: 检出 BOM 多余料与缺料', () => {
  const bom = parseBom(`位号,值,封装
U1,NE555,DIP-8
R1,10k,0603
R2,1k,0603
R9,999k,0603
`); // 多了 R9，少了 C1
  const r = verify({ bom, netlist: parseNetlist(goodNet) });
  const types = r.issues.map(i => i.type);
  assert.ok(types.includes('EXTRA_IN_BOM')); // R9
  assert.ok(types.includes('MISSING_IN_BOM')); // C1
  assert.equal(r.ok, false);
});

test('netlist: 检出封装不一致', () => {
  const footprints = new Map([['U1', 'SOIC-8']]); // 实际贴 SOIC，BOM 写 DIP
  const r = verify({ bom: parseBom(goodBom), netlist: parseNetlist(goodNet), footprints });
  const fp = r.issues.find(i => i.type === 'FOOTPRINT_MISMATCH');
  assert.ok(fp);
  assert.equal(fp.ref, 'U1');
});

test('netlist: 检出网络漏连/多连/缺失', () => {
  const expected = parseNetlist(goodNet).nets;
  const actualNet = `VCC : U1.8 R1.1
GND : U1.4 R1.2 C1.2
SIG : U1.1 R2.1 R3.2
`; // VCC 漏 C1.1，SIG 多 R3.2
  const r = verify({ bom: parseBom(goodBom), netlist: parseNetlist(actualNet), expectedNets: expected });
  const types = r.issues.map(i => i.type);
  assert.ok(types.includes('NET_PIN_MISSING')); // C1.1
  assert.ok(types.includes('NET_PIN_EXTRA')); // R3.2
  assert.equal(r.ok, false);
});

test('netlist: 完全一致的期望网表通过', () => {
  const nl = parseNetlist(goodNet);
  const r = verify({ bom: parseBom(goodBom), netlist: nl, expectedNets: nl.nets });
  assert.equal(r.ok, true);
});

test('netlist: 非法输入抛错', () => {
  assert.throws(() => parseNetlist(null));
  assert.throws(() => parseBom(123));
  assert.throws(() => verify({ bom: new Map(), netlist: {} }));
});
