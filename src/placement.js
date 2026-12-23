/**
 * 全局排布器（纯函数，无 EDA 依赖）。
 *
 * 设计目标（v0.9.14）：
 *   1. 不再只做 ±120mil 微调：按“连接目标 + 原位锚定”在整板内为每个可动元件选位，
 *      多元件时也不会互相顶着乱跑；
 *   2. 芯片（U/IC/MCU 或 >=5 焊盘）占地整块禁止其他元件进入，不只靠 DRC；
 *   3. 锁定元件（面板勾选 / 连接器）原位不动，并作为已放置障碍参与避让；
 *   4. 结果确定性：固定网格、固定顺序、固定评分，不依赖随机数。
 *
 * 供入口与面板通过 dev/sync-router.js 同步同一份实现。
 */

function plBox(c) {
  var l = c.hwL == null ? (c.hw == null ? 0 : c.hw) : c.hwL;
  var r = c.hwR == null ? (c.hw == null ? 0 : c.hw) : c.hwR;
  var b = c.hhB == null ? (c.hh == null ? 0 : c.hh) : c.hhB;
  var t = c.hhT == null ? (c.hh == null ? 0 : c.hh) : c.hhT;
  return { x0: c.x - l, x1: c.x + r, y0: c.y - b, y1: c.y + t };
}

function plBoxAt(c, x, y) {
  var l = c.hwL == null ? (c.hw == null ? 0 : c.hw) : c.hwL;
  var r = c.hwR == null ? (c.hw == null ? 0 : c.hw) : c.hwR;
  var b = c.hhB == null ? (c.hh == null ? 0 : c.hh) : c.hhB;
  var t = c.hhT == null ? (c.hh == null ? 0 : c.hh) : c.hhT;
  return { x0: x - l, x1: x + r, y0: y - b, y1: y + t };
}

function plHit(a, b, gap) {
  var g = Number(gap) || 0;
  return a.x0 < b.x1 + g && b.x0 < a.x1 + g && a.y0 < b.y1 + g && b.y0 < a.y1 + g;
}

export function isChipComponent(c) {
  if (!c) return false;
  if (c.chip != null) return !!c.chip;
  var des = String(c.designator || "");
  if (/^(U|IC|MCU|SOC|CPU|FPGA|DSP)\d*/i.test(des)) return true;
  return (Number(c.padCount) || 0) >= 5;
}

/** 旋转角归一到 0/90/180/270 */
export function plNormRot(deg) {
  var r = ((Number(deg) || 0) % 360 + 360) % 360;
  return Math.round(r / 90) * 90 % 360;
}

/**
 * 板边连接器（USB / TYPE-C）朝向与贴边规划（纯函数，供面板写回 rotation/x/y）。
 *
 * 实际装配要求：USB 口必须朝板外、紧贴板边，前方留出插拔/焊接空间，不能被其他元件挡住。
 * 判据：Type-C 卧贴母座的密排信号脚位于舌片根部，开口在其反方向。用信号脚排质心
 * 相对元件中心的偏移反推开口朝向，再旋转 0/90/180/270 使其指向最近板边外侧，
 * 并平移贴边（留 margin + 外壳余量）。仅处理可判定的 USB/TYPE-C 连接器，其余返回 null。
 *
 * c = { id, designator, x, y, rotation, footprint, connector, padPins:[{x,y,hole,padType}] }
 * 返回 { id, designator, rotation, x, y, edge, delta } 或 null
 */
export function planEdgeConnector(c, bbox, gap) {
  if (!c || !c.connector || !bbox || !(bbox.x1 > bbox.x0) || !(bbox.y1 > bbox.y0)) return null;
  var fp = String(c.footprint || "");
  var des = String(c.designator || "");
  if (!/TYPE-C|TYPEC|USB/i.test(fp) && !/^(USB|J)\d*$/i.test(des)) return null;
  var pins = c.padPins || [];
  // 信号脚：无插件孔、且为密排矩形小焊盘（排除 4 个大 SLOT 固定脚）
  var sig = pins.filter(function (q) { return q && !q.hole && /RECT/i.test(String(q.padType || "")); });
  if (sig.length < 2) return null;
  var sx = 0, sy = 0;
  for (var i = 0; i < sig.length; i++) { sx += sig[i].x; sy += sig[i].y; }
  // 当前开口方向 = 元件中心 - 信号脚排质心（信号脚在舌片根部，开口在对侧）
  var openX = c.x - sx / sig.length, openY = c.y - sy / sig.length;
  if (Math.hypot(openX, openY) < 1) return null;
  var m = bbox.margin == null ? 15 : Number(bbox.margin) || 15;
  // 选最近板边作为开口目标外法线
  var edges = [
    { edge: "top", d: c.y - bbox.y0, nx: 0, ny: -1 },
    { edge: "bottom", d: bbox.y1 - c.y, nx: 0, ny: 1 },
    { edge: "left", d: c.x - bbox.x0, nx: -1, ny: 0 },
    { edge: "right", d: bbox.x1 - c.x, nx: 1, ny: 0 }
  ].sort(function (a, b) { return a.d - b.d; });
  var target = edges[0];
  var curAng = Math.atan2(openY, openX);
  var tgtAng = Math.atan2(target.ny, target.nx);
  var delta = plNormRot((tgtAng - curAng) * 180 / Math.PI);
  var rot = plNormRot((c.rotation || 0) + delta);
  // 按 delta 旋转所有焊盘与包围盒，找开口侧外沿，贴到目标板边
  var rad = delta * Math.PI / 180, cs = Math.cos(rad), sn = Math.sin(rad);
  function rotPt(px, py) {
    var dx = px - c.x, dy = py - c.y;
    return { x: c.x + dx * cs - dy * sn, y: c.y + dx * sn + dy * cs };
  }
  var minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (i = 0; i < pins.length; i++) {
    var q = rotPt(pins[i].x, pins[i].y);
    var hw = Number(pins[i].hw) || 0, hh = Number(pins[i].hh) || 0;
    if (q.x - hw < minX) minX = q.x - hw;
    if (q.x + hw > maxX) maxX = q.x + hw;
    if (q.y - hh < minY) minY = q.y - hh;
    if (q.y + hh > maxY) maxY = q.y + hh;
  }
  if (!isFinite(minX)) return null;
  var bodyExtra = Math.max(4, Math.min(20, Number(gap) || 10) / 2);
  var shiftX = 0, shiftY = 0;
  if (target.edge === "top") shiftY = (bbox.y0 + m + bodyExtra) - minY;
  else if (target.edge === "bottom") shiftY = (bbox.y1 - m - bodyExtra) - maxY;
  else if (target.edge === "left") shiftX = (bbox.x0 + m + bodyExtra) - minX;
  else shiftX = (bbox.x1 - m - bodyExtra) - maxX;
  return {
    id: c.id, designator: des, edge: target.edge,
    rotation: rot, delta: delta,
    x: Math.round((c.x + shiftX) * 10) / 10,
    y: Math.round((c.y + shiftY) * 10) / 10
  };
}

/** 芯片禁布：非芯片元件不得进入芯片占地（加 gap + chipExtra），芯片之间只按 gap 避让 */
export function chipKeepoutIssues(comps, gap, chipExtra) {
  var g = Number(gap) >= 0 ? Number(gap) : 20;
  var ex = Number(chipExtra) >= 0 ? Number(chipExtra) : 8;
  var out = [];
  for (var i = 0; i < (comps || []).length; i++) {
    var a = comps[i];
    if (!a || !isChipComponent(a)) continue;
    var A = plBox(a);
    for (var j = 0; j < (comps || []).length; j++) {
      if (i === j) continue;
      var b = comps[j];
      if (!b) continue;
      var add = isChipComponent(b) ? 0 : ex;
      if (plHit(A, plBox(b), g + add)) {
        out.push({ type: "CHIP_UNDER", chip: a.id, chipDes: a.designator || "", comp: b.id, compDes: b.designator || "" });
      }
    }
  }
  return out;
}

/** 放置后自检：边界 / 重叠 / 芯片禁布 */
export function plPlacementIssues(comps, bbox, gap, chipExtra) {
  var g = Number(gap) >= 0 ? Number(gap) : 20;
  var issues = [];
  var m = bbox && bbox.margin != null ? Number(bbox.margin) || 0 : 15;
  for (var i = 0; i < (comps || []).length; i++) {
    var c = comps[i];
    if (!c) continue;
    if (bbox) {
      var b = plBoxAt(c, c.x, c.y);
      if (b.x0 < bbox.x0 + m - 0.01 || b.x1 > bbox.x1 - m + 0.01 ||
        b.y0 < bbox.y0 + m - 0.01 || b.y1 > bbox.y1 - m + 0.01) {
        issues.push({ type: "OUT_OF_BOARD", id: c.id, des: c.designator || "" });
      }
    }
    for (var j = i + 1; j < (comps || []).length; j++) {
      var d = comps[j];
      if (!d) continue;
      if (plHit(plBox(c), plBox(d), g)) {
        issues.push({ type: "OVERLAP", a: c.id, b: d.id, aDes: c.designator || "", bDes: d.designator || "" });
      }
    }
  }
  var chip = chipKeepoutIssues(comps, g, chipExtra);
  return issues.concat(chip);
}

/**
 * 全局排布：
 * opts = {
 *   comps, obstacles, nets, bbox,
 *   gap, grid, chipExtra, lockedIds
 * }
 * 返回 { positions, moves, unresolved, stats }
 */
export function placeAll(opts) {
  var o = opts || {};
  var comps = o.comps || [], obstacles = o.obstacles || [];
  var nets = o.nets || [], bbox = o.bbox;
  var gap = Number(o.gap) >= 0 ? Number(o.gap) : 20;
  var grid = Number(o.grid) > 0 ? Number(o.grid) : 10;
  var chipExtra = Number(o.chipExtra) >= 0 ? Number(o.chipExtra) : 8;
  var lockedIds = o.lockedIds || null;
  var obsGap = Math.max(2, Math.min(gap, 10));
  if (!bbox || !(bbox.x1 > bbox.x0) || !(bbox.y1 > bbox.y0)) {
    return { positions: [], moves: [], unresolved: (comps || []).map(function (c) { return { id: c.id, des: c.designator || "", reason: "板框无效" }; }), stats: { placed: 0, error: "板框无效" } };
  }
  var m = bbox.margin == null ? 15 : Number(bbox.margin) || 0;
  var inner = { x0: bbox.x0 + m, x1: bbox.x1 - m, y0: bbox.y0 + m, y1: bbox.y1 - m };

  function isFixed(c) {
    if (!c) return true;
    // 连接器（尤其 USB/TYPE-C）装配位由 planEdgeConnector 定，永远不可被全局排布挪动
    if (c.connector) return true;
    if (lockedIds) return !!lockedIds[c.designator] || !!c.fixed;
    return !!(c.locked || c.connector);
  }

  var origById = {}, compById = {};
  for (var i = 0; i < comps.length; i++) {
    var c = comps[i];
    if (!c || c.id == null) continue;
    compById[c.id] = c;
    origById[c.id] = { x: Number(c.x), y: Number(c.y) };
  }
  function cloneAt(c, x, y) {
    return {
      id: c.id, designator: c.designator || "", x: x, y: y,
      hw: c.hw, hh: c.hh, hwL: c.hwL, hwR: c.hwR, hhB: c.hhB, hhT: c.hhT,
      padL: c.padL, padR: c.padR, padB: c.padB, padT: c.padT,
      padCount: c.padCount, chip: isChipComponent(c), virtual: !!c.virtual, connector: !!c.connector
    };
  }
  var placed = [];
  var movable = [];
  var unresolved = [];
  for (i = 0; i < comps.length; i++) {
    c = comps[i];
    if (!c || c.id == null) continue;
    if (isFixed(c)) placed.push(cloneAt(c, Number(c.x), Number(c.y)));
    else movable.push(c);
  }

  // 障碍（未归属丝印、既有过孔/独立焊盘）矩形
  var obsBoxes = [];
  for (i = 0; i < obstacles.length; i++) {
    var ob = obstacles[i];
    if (!ob) continue;
    obsBoxes.push(plBoxAt(ob, Number(ob.x) || 0, Number(ob.y) || 0));
  }

  // 连接关系：同一网络的两两元件互为邻居
  var neighbors = {}, compNets = {};
  for (var ni = 0; ni < nets.length; ni++) {
    var net = nets[ni];
    var pins = (net && net.pins) ? net.pins.filter(function (id) { return compById[id]; }) : [];
    if (pins.length < 2) continue;
    for (var a = 0; a < pins.length; a++) {
      var ida = pins[a];
      if (!compNets[ida]) compNets[ida] = [];
      compNets[ida].push(pins);
      if (!neighbors[ida]) neighbors[ida] = {};
      for (var b = 0; b < pins.length; b++) {
        if (a === b) continue;
        neighbors[ida][pins[b]] = (neighbors[ida][pins[b]] || 0) + 1;
      }
    }
  }

  var weldGap = Math.max(12, Math.round(gap * 1.2));
  function conflicts(cand, x, y, list, selfId) {
    var box = plBoxAt(cand, x, y);
    var candChip = isChipComponent(cand);
    for (var k = 0; k < list.length; k++) {
      var p = list[k];
      if (selfId != null && p.id === selfId) continue;
      var add = (candChip || isChipComponent(p)) ? (candChip && isChipComponent(p) ? 0 : chipExtra) : 0;
      // 连接器（尤其 USB）留出焊接/插拔操作空间，其他元件不得紧贴其本体
      if (p.connector) add = Math.max(add, weldGap);
      if (plHit(box, plBox(p), gap + add)) return true;
    }
    for (k = 0; k < obsBoxes.length; k++) if (plHit(box, obsBoxes[k], obsGap)) return true;
    return false;
  }

  function targetOf(c) {
    var orig = origById[c.id] || { x: 0, y: 0 };
    var nb = neighbors[c.id] || {};
    var sx = 0, sy = 0, sw = 0;
    for (var id in nb) {
      if (!Object.prototype.hasOwnProperty.call(nb, id)) continue;
      var p = null;
      for (var k = 0; k < placed.length; k++) if (placed[k].id === id) { p = placed[k]; break; }
      var pos = p ? { x: p.x, y: p.y } : (origById[id] || null);
      if (!pos) continue;
      var w = nb[id];
      sx += pos.x * w; sy += pos.y * w; sw += w;
    }
    if (sw <= 0) return { x: orig.x, y: orig.y };
    return { x: orig.x * 0.25 + (sx / sw) * 0.75, y: orig.y * 0.25 + (sy / sw) * 0.75 };
  }

  function scoreAt(c, x, y, target) {
    var orig = origById[c.id] || { x: x, y: y };
    var s = Math.abs(x - target.x) + Math.abs(y - target.y);
    // HPWL：未放置的邻居仍按原位估算，给全局布线方向一个稳定参考
    var seen = {};
    var lists = compNets[c.id] || [];
    for (var li = 0; li < lists.length; li++) {
      var pinList = lists[li];
      var key = pinList.join(",");
      if (seen[key]) continue;
      seen[key] = true;
      var minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
      for (var pi = 0; pi < pinList.length; pi++) {
        var id = pinList[pi];
        var px, py;
        if (id === c.id) { px = x; py = y; }
        else {
          var found = null;
          for (var pk = 0; pk < placed.length; pk++) if (placed[pk].id === id) { found = placed[pk]; break; }
          var q = found || origById[id];
          if (!q) continue;
          px = q.x; py = q.y;
        }
        if (px < minX) minX = px; if (px > maxX) maxX = px;
        if (py < minY) minY = py; if (py > maxY) maxY = py;
      }
      if (isFinite(minX)) s += ((maxX - minX) + (maxY - minY)) * 0.35;
    }
    s += (Math.abs(x - orig.x) + Math.abs(y - orig.y)) * 0.06;
    return s;
  }

  function bestPlacement(c, target, list, selfId) {
    var l = c.hwL == null ? (c.hw == null ? 0 : c.hw) : c.hwL;
    var r = c.hwR == null ? (c.hw == null ? 0 : c.hw) : c.hwR;
    var b = c.hhB == null ? (c.hh == null ? 0 : c.hh) : c.hhB;
    var t = c.hhT == null ? (c.hh == null ? 0 : c.hh) : c.hhT;
    var xmin = inner.x0 + l, xmax = inner.x1 - r;
    var ymin = inner.y0 + b, ymax = inner.y1 - t;
    if (xmax < xmin || ymax < ymin) return null;
    var gx0 = Math.ceil(xmin / grid) * grid, gy0 = Math.ceil(ymin / grid) * grid;
    var gx1 = Math.floor(xmax / grid) * grid, gy1 = Math.floor(ymax / grid) * grid;
    if (gx1 < gx0 || gy1 < gy0) {
      gx0 = gx1 = (xmin + xmax) / 2; gy0 = gy1 = (ymin + ymax) / 2;
    }
    var best = null, bestScore = Infinity;
    for (var y = gy0; y <= gy1 + 1e-6; y += grid) {
      for (var x = gx0; x <= gx1 + 1e-6; x += grid) {
        if (conflicts(c, x, y, list, selfId)) continue;
        var sc = scoreAt(c, x, y, target);
        if (sc < bestScore - 1e-9) {
          bestScore = sc; best = { x: x, y: y, score: sc };
        }
      }
    }
    return best;
  }

  function areaOf(c) {
    return ((c.hwL == null ? c.hw || 0 : c.hwL) + (c.hwR == null ? c.hw || 0 : c.hwR)) *
      ((c.hhB == null ? c.hh || 0 : c.hhB) + (c.hhT == null ? c.hh || 0 : c.hhT));
  }
  function byDes(a, b) { return String(a.designator || "").localeCompare(String(b.designator || "")); }
  var chipsMov = movable.filter(isChipComponent).sort(function (a, b) {
    return (areaOf(b) - areaOf(a)) || byDes(a, b);
  });
  var othersMov = movable.filter(function (c) { return !isChipComponent(c); }).sort(function (a, b) {
    return ((Number(b.padCount) || 0) - (Number(a.padCount) || 0)) || byDes(a, b);
  });
  var order = chipsMov.concat(othersMov);

  for (i = 0; i < order.length; i++) {
    c = order[i];
    var target = targetOf(c);
    var hit = bestPlacement(c, target, placed, null);
    if (!hit) {
      // 原坐标能放就保留，否则标记未解并仍把原位当障碍，绝不硬塞重叠
      var ox = Number(c.x), oy = Number(c.y);
      var fit = !conflicts(c, ox, oy, placed, null) && ox >= inner.x0 && ox <= inner.x1 && oy >= inner.y0 && oy <= inner.y1;
      if (!fit) { unresolved.push({ id: c.id, des: c.designator || "", reason: "板内无空闲位置" }); }
      placed.push(cloneAt(c, ox, oy));
    } else {
      placed.push(cloneAt(c, hit.x, hit.y));
    }
  }

  // 二次优化：在已放好的布局上按连通关系就近微调，仍保持全部硬约束
  function findPlaced(id) {
    for (var k = 0; k < placed.length; k++) if (placed[k].id === id) return placed[k];
    return null;
  }
  var refineOrder = order.slice().reverse();
  for (var pass = 0; pass < 2; pass++) {
    for (i = 0; i < refineOrder.length; i++) {
      c = compById[refineOrder[i].id];
      var cur = findPlaced(c.id);
      if (!cur) continue;
      var curIdx = placed.indexOf(cur);
      var c0 = cloneAt(c, cur.x, cur.y);
      var t2 = targetOf(c0);
      // 当前分
      var curScore = scoreAt(c0, cur.x, cur.y, t2);
      var better = bestPlacement(c0, t2, placed, cur.id);
      if (better && better.score < curScore - 1) {
        placed[curIdx] = cloneAt(c, better.x, better.y);
      }
    }
  }

  // 扁平结果
  var positions = [], moves = [];
  for (i = 0; i < placed.length; i++) {
    var p = placed[i];
    if (isFixed(compById[p.id])) continue;
    var org = origById[p.id];
    if (!org) continue;
    positions.push({ id: p.id, x: p.x, y: p.y });
    if (Math.abs(p.x - org.x) > 0.01 || Math.abs(p.y - org.y) > 0.01) {
      moves.push({
        id: p.id, designator: p.designator, x: p.x, y: p.y,
        dx: p.x - org.x, dy: p.y - org.y, reason: "本地重排"
      });
    }
  }
  var issues = plPlacementIssues(placed.concat(obstacles), bbox, gap, chipExtra);
  return {
    positions: positions,
    moves: moves,
    unresolved: unresolved,
    issues: issues,
    placed: placed,
    stats: {
      total: comps.length, movable: order.length, fixed: comps.length - order.length,
      chips: comps.filter(isChipComponent).length, moved: moves.length,
      overlaps: issues.filter(function (x) { return x.type === "OVERLAP"; }).length,
      chipUnder: issues.filter(function (x) { return x.type === "CHIP_UNDER"; }).length
    }
  };
}
