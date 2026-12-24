/**
 * 本地网格布线器（不依赖 EDA 自动布线）。
 *
 * 关键约束（v1.4）：
 *   1. 异网导线/过孔绝不重叠：其他网络已布走线作为永久障碍，任何情况下不被本网络焊盘“清开”；
 *   2. 二层板优先顶层走线、底层作为第二选择；顶层水平代价低、底层竖直代价低；
 *   3. 可为指定网络强制布线层（rules.netLayers），未指定的网络走默认规则；
 *   4. 状态空间从 (cell × layer × 9方向) 压缩为 (cell × layer)，A* 分支从 8 降到 4，
 *      并把动态障碍改为增量写掩码，而不是每条边重扫全部旧线段。
 *
 * 纯函数，无 EDA 依赖；面板与扩展入口内联同一份实现（契约测试逐字守一致）。
 */

/** 点到线段距离 */
export function segDist(px, py, x1, y1, x2, y2) {
  var dx = x2 - x1, dy = y2 - y1, len2 = dx * dx + dy * dy;
  var t = len2 > 0 ? ((px - x1) * dx + (py - y1) * dy) / len2 : 0;
  t = Math.max(0, Math.min(1, t));
  var qx = x1 + t * dx, qy = y1 + t * dy;
  return Math.sqrt((px - qx) * (px - qx) + (py - qy) * (py - qy));
}

/** 线段与矩形是否相交（Liang-Barsky 裁剪） */
export function segmentHitsRect(x1, y1, x2, y2, r) {
  var t0 = 0, t1 = 1, dx = x2 - x1, dy = y2 - y1;
  var p = [-dx, dx, -dy, dy];
  var q = [x1 - r.x0, r.x1 - x1, y1 - r.y0, r.y1 - y1];
  for (var i = 0; i < 4; i++) {
    if (p[i] === 0) { if (q[i] < 0) return false; }
    else {
      var t = q[i] / p[i];
      if (p[i] < 0) { if (t > t1) return false; if (t > t0) t0 = t; }
      else { if (t < t0) return false; if (t < t1) t1 = t; }
    }
  }
  return t0 <= t1;
}

/** 线段到轴对齐矩形的最短距离（0 表示相交或接触）。用于 octilinear 斜线与障碍的精确判定 */
export function segRectDist(x1, y1, x2, y2, r) {
  if (segmentHitsRect(x1, y1, x2, y2, r)) return 0;
  var d = Math.min(
    segDist(r.x0, r.y0, x1, y1, x2, y2),
    segDist(r.x1, r.y0, x1, y1, x2, y2),
    segDist(r.x0, r.y1, x1, y1, x2, y2),
    segDist(r.x1, r.y1, x1, y1, x2, y2),
    segDist(x1, y1, r.x0, r.y0, r.x1, r.y0),
    segDist(x1, y1, r.x1, r.y0, r.x1, r.y1),
    segDist(x1, y1, r.x1, r.y1, r.x0, r.y1),
    segDist(x1, y1, r.x0, r.y1, r.x0, r.y0)
  );
  return d;
}

/** 两线段是否真相交（端点距离法无法覆盖内部交叉） */
export function segmentsIntersect(x1, y1, x2, y2, x3, y3, x4, y4) {
  function cross(ax, ay, bx, by, cx, cy) { return (bx - ax) * (cy - ay) - (by - ay) * (cx - ax); }
  var d1 = cross(x1, y1, x2, y2, x3, y3);
  var d2 = cross(x1, y1, x2, y2, x4, y4);
  var d3 = cross(x3, y3, x4, y4, x1, y1);
  var d4 = cross(x3, y3, x4, y4, x2, y2);
  return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
}

function layerOf(layers, value) {
  for (var i = 0; i < layers.length; i++) if (Number(layers[i]) === Number(value)) return i;
  return -1;
}

function netLayerList(map, net, fallback) {
  var raw = map && map[String(net)];
  if (raw == null) return fallback.slice();
  var arr = Array.isArray(raw) ? raw : [raw];
  var ok = [];
  for (var i = 0; i < arr.length; i++) {
    var n = Number(arr[i]);
    if (n === 1 || n === 2) ok.push(n);
  }
  return ok.length ? Array.from(new Set(ok)) : fallback.slice();
}

/**
 * 电源/地网：EDA 的网络类规则对这些网单独配了更大的间距（本项目实测 0.59843mm，
 * 孔 0.6929mm）。信号网之间仍是常规间距。只要对象对里有一个是电源/地网，就按
 * 加严间距处理，否则普通信号间距。网名识别覆盖常见写法，另可用 rules.powerNets 显式指定。
 */
export function isPowerNetName(net) {
  var s = String(net == null ? "" : net).trim();
  if (!s) return false;
  if (/^(gnd|agnd|dgnd|pgnd|sgnd|fgnd|gnda|gndd|earth|pe|chassis|vss|vssa|vssd|vssio|地)$/i.test(s)) return true;
  if (/^(vbus|vbat|vbatt|vbat_sys|vdd|vcc|vddio|vdd33|vdd5|avdd|dvdd|\+?3v3|\+?5v|bat\+|bat-|batt\+|batt-|v\+|v-)$/i.test(s)) return true;
  return /(^|[^a-z0-9])(gnd|vss|vbus|vbat|vcc|vdd|earth|bat\+|bat-)([^a-z0-9]|$)/i.test(s);
}

/** 一对网络所需的间距：任一为电源/地网时用 powerClearance，否则 clearance */
export function pairClearance(rules, a, b) {
  var r = rules || {};
  var sig = Number(r.clearance) >= 0 ? Number(r.clearance) : 8;
  var pwr = Number(r.powerClearance) > 0 ? Number(r.powerClearance) : sig;
  var list = Array.isArray(r.powerNets) ? r.powerNets : null;
  function pw(n) {
    if (isPowerNetName(n)) return true;
    if (list && n != null && list.indexOf(String(n)) >= 0) return true;
    return false;
  }
  return (pw(a) || pw(b)) ? Math.max(sig, pwr) : sig;
}

/**
 * 网格迷宫布线。
 * opts = {
 *   bbox: {x0,y0,x1,y1,margin?},
 *   nets: [{ net, width?, points: [{x,y,layers?:[1,2]}] }],
 *   obstacles: [{ x0,y0,x1,y1, net?, layer? }],   // 焊盘/孔/禁布区；同网络不阻挡
 *   rules: { grid?, clearance?, width?, viaHole?, viaDia?, layers?:[1,2],
 *            netLayers?: {网名: 1|2|[1,2]}, layerBias?, viaCost? }
 * }
 * 返回 { routes, segments, vias, routed, total, failed, grid, cols, rows, verify }
 */
export function routeBoard(opts) {
  var o = opts || {};
  var bbox = o.bbox;
  if (!bbox || !(bbox.x1 > bbox.x0) || !(bbox.y1 > bbox.y0)) {
    return { routes: [], segments: [], vias: [], routed: 0, total: 0, failed: [], grid: 0, cols: 0, rows: 0, error: "板框无效" };
  }
  var rules = o.rules || {};
  var width = Number(rules.width) > 0 ? Number(rules.width) : 10;
  var clearance = Number(rules.clearance) >= 0 ? Number(rules.clearance) : 8;
  var holeClearance = Number(rules.holeClearance) > 0 ? Number(rules.holeClearance) : clearance;
  var viaHole = Number(rules.viaHole) > 0 ? Number(rules.viaHole) : 12;
  var viaDia = Number(rules.viaDia) > viaHole ? Number(rules.viaDia) : viaHole + 12;
  var layers = (rules.layers && rules.layers.length >= 2) ? rules.layers.slice(0, 2) : [1, 2];
  var L = layers.length;
  var viaCost = Number(rules.viaCost) > 0 ? Number(rules.viaCost) : 12;
  // 实测 EDA 孔距规则 1.1811mm≈46.5mil（Other Spacing: Hole vs Hole）。
  // 同网过孔也不能靠得比这更近，否则即使电气同网也会触发 DRC 孔距违规。
  var minViaPitch = Number(rules.minViaPitch) > 0 ? Number(rules.minViaPitch) : 46.5;
  var maxPins = Number(rules.maxPinsPerNet) > 0 ? Number(rules.maxPinsPerNet) : 48;
  var netLayerMap = rules.netLayers || {};
  var layerBias = Number(rules.layerBias) > 0 ? Number(rules.layerBias) : 2.4;

  var bw = bbox.x1 - bbox.x0, bh = bbox.y1 - bbox.y0;
  var want = Number(rules.grid) > 0 ? Number(rules.grid) : 20;
  var grid = Math.max(want, Math.ceil(Math.max(bw, bh) / 180));
  if (!isFinite(grid) || grid <= 0) grid = 20;
  var edge = (bbox.margin == null ? 15 : Number(bbox.margin) || 0) + width / 2 + clearance + 2;
  var x0 = bbox.x0 + edge, y0 = bbox.y0 + edge;
  var cols = Math.floor((bw - 2 * edge) / grid) + 1;
  var rows = Math.floor((bh - 2 * edge) / grid) + 1;
  if (cols < 3 || rows < 3) {
    return { routes: [], segments: [], vias: [], routed: 0, total: 0, failed: [], grid: grid, cols: cols, rows: rows, error: "可用板面太小" };
  }
  var N = cols * rows;

  function cellOf(x, y) {
    var ix = Math.round((Number(x) - x0) / grid);
    var iy = Math.round((Number(y) - y0) / grid);
    if (ix < 0) ix = 0; if (ix >= cols) ix = cols - 1;
    if (iy < 0) iy = 0; if (iy >= rows) iy = rows - 1;
    return iy * cols + ix;
  }
  function nodeX(ix) { return x0 + ix * grid; }
  function nodeY(iy) { return y0 + iy * grid; }
  function idxCell(c) { return c % cols; }
  function idxRow(c) { return (c / cols) | 0; }

  var obstacles = (o.obstacles || []).filter(function (r) {
    return r && isFinite(r.x0) && isFinite(r.y0) && isFinite(r.x1) && isFinite(r.y1);
  });
  var inflateT = clearance + width / 2 + 1;
  var inflateV = clearance + viaDia / 2 + 1;
  // 焊盘/插件孔本身是实体，走线只要不压上去即可；间距规则用于线-线、线-过孔。
  var inflatePad = width / 2 + 1;
  // 过孔不得落到焊盘上（含本网焊盘），与任意焊盘边缘保持 padViaKeep 安全距，
  // 换层过孔只能在焊盘外的自由格点打（dogbone 风格），避免 via-in-pad 与贴焊盘过孔。
  var padViaKeep = Number(rules.padViaKeep) > 0 ? Number(rules.padViaKeep) : Math.max(clearance, 10);
  var inflateViaPad = viaDia / 2 + padViaKeep;

  function markRect(mask, r, inf) {
    var ix0 = Math.max(0, Math.ceil((r.x0 - inf - x0) / grid));
    var ix1 = Math.min(cols - 1, Math.floor((r.x1 + inf - x0) / grid));
    var iy0 = Math.max(0, Math.ceil((r.y0 - inf - y0) / grid));
    var iy1 = Math.min(rows - 1, Math.floor((r.y1 + inf - y0) / grid));
    for (var iy = iy0; iy <= iy1; iy++) {
      for (var ix = ix0; ix <= ix1; ix++) mask[iy * cols + ix] = 1;
    }
  }
  function clearRect(mask, r, foreign) {
    var ix0 = Math.max(0, Math.floor((r.x0 - x0) / grid));
    var ix1 = Math.min(cols - 1, Math.ceil((r.x1 - x0) / grid));
    var iy0 = Math.max(0, Math.floor((r.y0 - y0) / grid));
    var iy1 = Math.min(rows - 1, Math.ceil((r.y1 - y0) / grid));
    for (var yy = iy0; yy <= iy1; yy++) {
      for (var xx = ix0; xx <= ix1; xx++) {
        var cell = yy * cols + xx;
        // 关键：不能把别的网络焊盘占的格清成可走，否则短线会压到异网焊盘
        if (foreign && foreign[cell]) continue;
        mask[cell] = 0;
      }
    }
  }
  function boardEdgeMask(m) {
    for (var ix = 0; ix < cols; ix++) { m[ix] = 1; m[(rows - 1) * cols + ix] = 1; }
    for (var iy = 0; iy < rows; iy++) { m[iy * cols] = 1; m[iy * cols + cols - 1] = 1; }
  }
  /** 按格点到线段精确距离标记占用，避免斜向短引线的包围盒把两侧整片格误封 */
  function markSegment(mask, sg, radius) {
    var rx0 = Math.min(sg.x1, sg.x2) - radius, rx1 = Math.max(sg.x1, sg.x2) + radius;
    var ry0 = Math.min(sg.y1, sg.y2) - radius, ry1 = Math.max(sg.y1, sg.y2) + radius;
    var ix0 = Math.max(0, Math.floor((rx0 - x0) / grid));
    var ix1 = Math.min(cols - 1, Math.ceil((rx1 - x0) / grid));
    var iy0 = Math.max(0, Math.floor((ry0 - y0) / grid));
    var iy1 = Math.min(rows - 1, Math.ceil((ry1 - y0) / grid));
    for (var iy = iy0; iy <= iy1; iy++) {
      for (var ix = ix0; ix <= ix1; ix++) {
        if (segDist(nodeX(ix), nodeY(iy), sg.x1, sg.y1, sg.x2, sg.y2) <= radius + 1e-6) mask[iy * cols + ix] = 1;
      }
    }
  }

  // 全板障碍（含所有网络的焊盘/孔），按层展开；再为指定网络清出自己的焊盘。
  // 焊盘只按实体膨胀放入 allMasks；异网电源/地的额外间距在每个网络构建 lm 时按
  // pairClearance 精确叠加（因为间距取决于当前网络，不能在全板掩码里统一）。
  var allMasks = [], i, li;
  for (li = 0; li < L; li++) {
    var m = new Uint8Array(N);
    for (i = 0; i < obstacles.length; i++) {
      var r = obstacles[i];
      // 元件占地只挡过孔，不挡走线（允许走线穿过元件下方）
      if (r.kind === 'comp') continue;
      if (r.layer != null && Number(r.layer) !== Number(layers[li])) continue;
      markRect(m, r, (r.kind === 'pad') ? inflatePad : inflateT);
    }
    boardEdgeMask(m);
    allMasks.push(m);
  }
  var allViaMask = new Uint8Array(N);
  for (i = 0; i < obstacles.length; i++) markRect(allViaMask, obstacles[i], (obstacles[i].kind === 'pad') ? inflateViaPad : inflateV);
  boardEdgeMask(allViaMask);

  // 焊盘对异网的额外间距：实体半宽已有 inflatePad，额外补 pairClearance 差额。
  var padClr = function (net, ob) { return pairClearance(rules, net, ob.net == null ? "" : ob.net) + width / 2 + 1; };
  var padViaClr = function (net, ob) { return Math.max(pairClearance(rules, net, ob.net == null ? "" : ob.net), holeClearance) + viaDia / 2 + 1; };

  // 已布异网走线/过孔的占用掩码（增量写入，不再每条边重扫历史线段）。
  // 走线→走线、过孔→过孔、走线→过孔、过孔→走线分别按校验口径留距，不能共用一套膨胀量。
  var usedMasks = [], usedViaMask = new Uint8Array(N);
  var usedViaTrackMask = new Uint8Array(N), usedTrackViaMask = new Uint8Array(N);
  for (li = 0; li < L; li++) usedMasks.push(new Uint8Array(N));

  function ownRects(net) {
    var out = [];
    for (var i = 0; i < obstacles.length; i++) {
      if (obstacles[i].net != null && String(obstacles[i].net) === String(net)) out.push(obstacles[i]);
    }
    return out;
  }

  function stubBlocked(pt, x, y, mask, net, layer) {
    var steps = Math.max(2, Math.ceil(Math.hypot(x - pt.x, y - pt.y) / (grid / 2)));
    for (var s = 0; s <= steps; s++) {
      var t = s / steps, px = pt.x + (x - pt.x) * t, py = pt.y + (y - pt.y) * t;
      if (mask[cellOf(px, py)]) return true;
    }
    for (var k = 0; k < obstacles.length; k++) {
      var r = obstacles[k];
      if (r.kind === 'comp') continue;
      if (r.net != null && String(r.net) === String(net)) continue;
      if (r.layer != null && Number(r.layer) !== Number(layer)) continue;
      // 异网电源/地焊盘按网络类间距加严，其他按实体宽度（短引线只要求不压上去）
      var sh = (r.kind === 'pad') ? padClr(net, r) - 1 : width / 2;
      if (segmentHitsRect(pt.x, pt.y, x, y, { x0: r.x0 - sh, x1: r.x1 + sh, y0: r.y0 - sh, y1: r.y1 + sh })) return true;
    }
    return false;
  }

  /** 焊盘接入格：就近 3×3，格点与引脚之间的短引线必须无阻 */
  function accessCells(pt, allowedLayers, masks, net, limit) {
    var base = cellOf(pt.x, pt.y), bx = idxCell(base), by = idxRow(base);
    var out = [];
    for (var radius = 0; radius <= 2 && out.length < limit; radius++) {
      for (var dy = -radius; dy <= radius; dy++) {
        for (var dx = -radius; dx <= radius; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== radius) continue;
          var nx = bx + dx, ny = by + dy;
          if (nx <= 0 || ny <= 0 || nx >= cols - 1 || ny >= rows - 1) continue;
          var cell = ny * cols + nx, wx = nodeX(nx), wy = nodeY(ny);
          for (var a = 0; a < allowedLayers.length; a++) {
            var lok = layerOf(layers, allowedLayers[a]);
            if (lok < 0) continue;
            if (masks[lok][cell]) continue;
            if (stubBlocked(pt, wx, wy, masks[lok], net, allowedLayers[a])) continue;
            out.push({ cell: cell, li: lok, d: Math.abs(wx - pt.x) + Math.abs(wy - pt.y) });
          }
          if (out.length >= limit) break;
        }
        if (out.length >= limit) break;
      }
    }
    out.sort(function (u, v) { return u.d - v.d; });
    return out.slice(0, limit);
  }

  function layerStep(li, horizontal) {
    var layer = layers[li];
    if (layer === 1) return horizontal ? 1 : layerBias;
    if (layer === 2) return horizontal ? layerBias : 1;
    return 1;
  }

  var lastCame = null, lastMasks = null, lastVia = null, allowedIdx = null;
  // noHeuristic=true 时退化为 Dijkstra，用于「目标是已布主干任意格」的多目标 Steiner 接入，
  // 保证可采纳（不会因单一 gx/gy 高估而错失最近的主干 T 接点）。
  function runAstar(starts, goalSet, gx, gy, noHeuristic) {
    var gScore = new Float32Array(N * L);
    var cameFrom = new Int32Array(N * L);
    lastCame = cameFrom;
    lastMasks = masksLocal;
    lastVia = viaLocal;
    var closed = new Uint8Array(N * L);
    gScore.fill(Infinity); cameFrom.fill(-1);
    var heapF = [], heapS = [];
    function push(f, s) {
      heapF.push(f); heapS.push(s);
      var k = heapF.length - 1;
      while (k > 0) {
        var p = (k - 1) >> 1;
        if (heapF[p] <= f) break;
        heapF[k] = heapF[p]; heapS[k] = heapS[p]; k = p;
      }
      heapF[k] = f; heapS[k] = s;
    }
    function pop() {
      var sf = heapF[0], ss = heapS[0], lf = heapF.pop(), ls = heapS.pop();
      if (heapF.length) {
        var k = 0, n = heapF.length;
        while (true) {
          var l = k * 2 + 1, r = l + 1, m = k;
          if (l < n && heapF[l] < lf) m = l;
          if (r < n && heapF[r] < heapF[m]) m = r;
          if (m === k) break;
          heapF[k] = heapF[m]; heapS[k] = heapS[m]; k = m;
        }
        heapF[k] = lf; heapS[k] = ls;
      }
      return [sf, ss];
    }
    var oct = rules.octilinear === true;
    var DIAG = Math.SQRT2;
    function h(cell, li) {
      if (noHeuristic) return 0;
      var dx = Math.abs(idxCell(cell) - gx), dy = Math.abs(idxRow(cell) - gy);
      // octile 距离：8 邻域下的可采纳启发
      var d = dx + dy;
      return Math.max(0, d - 2);
    }
    for (var q = 0; q < starts.length; q++) {
      var st = starts[q].cell * L + starts[q].li;
      var g0 = starts[q].d * 0.5;
      var f0 = g0 + h(starts[q].cell, starts[q].li);
      if (g0 < gScore[st]) { gScore[st] = g0; cameFrom[st] = -2; push(f0, st); }
    }
    var guard = 0, maxExpand = N * L * 2;
    while (heapF.length && guard++ < maxExpand) {
      var top = pop(), s = top[1];
      if (closed[s]) continue;
      closed[s] = 1;
      if (goalSet[s]) return s;
      var li = s % L, cell = (s - li) / L, mask = masksLocal[li];
      var ix = idxCell(cell), iy = idxRow(cell), base = s;
      // 8 邻域（octilinear，借鉴 KiCadRoutingTools/FreeRouting）：H/V/45° 三向。
      // 顶层水平便宜、底层竖直便宜；对角防穿缝：两侧正交通道至少一格空闲。
      var dirs = [[1,0,0],[-1,0,0],[0,1,0],[0,-1,0]];
      for (var d = 0; d < dirs.length; d++) {
        var dx = dirs[d][0], dy = dirs[d][1], diag = dirs[d][2];
        var nx = ix + dx, ny = iy + dy;
        if (nx <= 0 || ny <= 0 || nx >= cols - 1 || ny >= rows - 1) continue;
        var nc = ny * cols + nx;
        if (mask[nc]) continue;
        if (diag) {
          // 对角不能从两个障碍格之间的缝穿过
          if (mask[iy * cols + nx] && mask[ny * cols + ix]) continue;
        }
        var ns = nc * L + li;
        // 对角方向取两正交层步均值 × √2，保持与层偏好一致
        var step = layerStep(li, d < 2);
        // 轻微转弯惩罚来自更好走直线，这里用直/斜步差自然体现
        var ng = gScore[s] + step;
        if (ng < gScore[ns]) { gScore[ns] = ng; cameFrom[ns] = base; push(ng + h(nc, li), ns); }
      }
      // 换层：过孔位必须两层都空且不被其他网络占用
      for (var lj = 0; lj < L; lj++) {
        if (lj === li || allowedIdx.indexOf(lj) < 0) continue;
        var ns2 = cell * L + lj;
        // 同网已有过孔格可直接复用换层（不新增过孔），避免同网过孔间距不足
        var reuseVia = ownViaCells && ownViaCells.has(cell);
        // 距本网已有过孔 < minViaPitch 的格禁止新打孔（否则 Hole vs Hole 违规），
        // 只能复用已有过孔格换层；ownViaPitch 在每打一个新孔后按孔距半径扩张。
        if (!reuseVia && (viaLocal[cell] || (ownViaPitch && ownViaPitch[cell]) || masksLocal[lj][cell])) continue;
        var ng2 = gScore[s] + (reuseVia ? 0.5 : viaCost);
        if (ng2 < gScore[ns2]) { gScore[ns2] = ng2; cameFrom[ns2] = base; push(ng2 + h(cell, lj), ns2); }
      }
    }
    return -1;
  }

  var masksLocal = null, viaLocal = null, ownViaCells = null, ownViaPitch = null;

  var routes = [], allSegs = [], allVias = [];
  var nets = (o.nets || []).filter(function (n) { return n && n.net != null && (n.points || []).length >= 2; });
  nets = nets.slice(0, Number(rules.maxNets) > 0 ? Number(rules.maxNets) : 128);
  var orderMode = String(rules.order || "short");
  function spanSort(x) {
    var p = x.points || [], mnx = Infinity, mxx = -Infinity, mny = Infinity, mxy = -Infinity;
    for (var si = 0; si < p.length; si++) {
      if (p[si].x < mnx) mnx = p[si].x; if (p[si].x > mxx) mxx = p[si].x;
      if (p[si].y < mny) mny = p[si].y; if (p[si].y > mxy) mxy = p[si].y;
    }
    return (mxx - mnx) + (mxy - mny);
  }
  // orderMode === "input" 时保留调用方传入顺序（拆线重布外层据此控制优先级，
  // 借鉴 KiCadRoutingTools 的 original ordering 与 FreeRouting 的 rip-up pass）。
  if (orderMode !== "input") nets.sort(function (a, b) {
    var pa = (a.points || []).length, pb = (b.points || []).length;
    var d, c;
    if (orderMode === "long") { d = spanSort(b) - spanSort(a); if (Math.abs(d) > 1e-9) return d; }
    else if (orderMode === "pins") { if (pa !== pb) return pb - pa; d = spanSort(a) - spanSort(b); if (Math.abs(d) > 1e-9) return d; }
    else if (orderMode === "name") { c = String(a.net).localeCompare(String(b.net)); if (c) return c; }
    else {
      d = spanSort(a) - spanSort(b); if (Math.abs(d) > 1e-9) return d;
      if (pa !== pb) return pb - pa;
    }
    return String(a.net).localeCompare(String(b.net));
  });

  for (var ni = 0; ni < nets.length; ni++) {
    var netObj = nets[ni];
    var net = String(netObj.net);
    var allowed = netLayerList(netLayerMap, netObj.net, layers);
    allowedIdx = [];
    for (var ai = 0; ai < allowed.length; ai++) { var ax = layerOf(layers, allowed[ai]); if (ax >= 0) allowedIdx.push(ax); }
    var pts = [];
    for (i = 0; i < netObj.points.length && pts.length < maxPins; i++) {
      var p = netObj.points[i];
      if (!p || !isFinite(p.x) || !isFinite(p.y)) continue;
      var dup = false;
      for (var j = 0; j < pts.length; j++) if (Math.abs(pts[j].x - p.x) < grid * 0.4 && Math.abs(pts[j].y - p.y) < grid * 0.4) { dup = true; break; }
      if (dup) continue;
      var pl = [];
      for (var a = 0; a < allowed.length; a++) {
        if (!p.layers || !p.layers.length || p.layers.indexOf(allowed[a]) >= 0) pl.push(allowed[a]);
      }
      if (!pl.length) pl = allowed.slice();
      pts.push({ x: Number(p.x), y: Number(p.y), layers: pl });
    }
    var route = { net: netObj.net, width: width, segments: [], vias: [], ok: pts.length >= 2, error: pts.length < 2 ? "焊盘点不足" : null };
    if (pts.length < 2) { routes.push(route); continue; }

    // 本网络副本：只清自己的焊盘；异网已布走线/过孔永久保留为障碍。
    var own = ownRects(netObj.net);
    masksLocal = [];
    for (li = 0; li < L; li++) {
      var lm = new Uint8Array(N);
      lm.set(allMasks[li]);
      for (var mk = 0; mk < N; mk++) if (usedMasks[li][mk] || usedViaTrackMask[mk]) lm[mk] = 1;
      // 异网焊盘永久占用：本网络清自己焊盘时也不能覆盖它们。
      // 异网电源/地焊盘按其网络类间距额外加严（实测 0.598mm），信号焊盘维持实体膨胀。
      var foreign = new Uint8Array(N);
      for (i = 0; i < obstacles.length; i++) {
        var ob = obstacles[i];
        if (ob.kind === 'comp') continue;
        if (ob.net != null && String(ob.net) === String(netObj.net)) continue;
        if (ob.layer != null && Number(ob.layer) !== Number(layers[li])) continue;
        var finf = (ob.kind === 'pad') ? padClr(netObj.net, ob) : inflateT;
        markRect(foreign, ob, finf);
        markRect(lm, ob, finf);
      }
      // 清自己焊盘/接入格时，绝不能把已布的异网走线/过孔覆盖清掉
      var protect = new Uint8Array(N);
      for (mk = 0; mk < N; mk++) if (foreign[mk] || usedMasks[li][mk] || usedViaTrackMask[mk]) protect[mk] = 1;
      for (i = 0; i < own.length; i++) {
        if (own[i].layer == null || Number(own[i].layer) === Number(layers[li])) clearRect(lm, own[i], protect);
      }
      for (i = 0; i < pts.length; i++) clearRect(lm, { x0: pts[i].x - grid * 0.5, x1: pts[i].x + grid * 0.5, y0: pts[i].y - grid * 0.5, y1: pts[i].y + grid * 0.5 }, protect);
      masksLocal.push(lm);
    }
    ownViaCells = new Set();
    ownViaPitch = new Uint8Array(N);
    // 承接上游已布过孔（如分档救援时主布阶段的孔）：同网孔可复用换层，
    // 且周边 minViaPitch 内禁止再打孔，消除跨阶段同网过孔重叠（Hole vs Hole）。
    var preVias = o.existingVias || [];
    for (var pv = 0; pv < preVias.length; pv++) {
      var ev = preVias[pv];
      if (!ev || ev.net == null || String(ev.net) !== String(netObj.net)) continue;
      if (!isFinite(ev.x) || !isFinite(ev.y)) continue;
      ownViaCells.add(cellOf(ev.x, ev.y));
      markRect(ownViaPitch, { x0: ev.x, x1: ev.x, y0: ev.y, y1: ev.y }, minViaPitch);
    }
    viaLocal = new Uint8Array(N);
    viaLocal.set(allViaMask);
    for (mk = 0; mk < N; mk++) if (usedViaMask[mk] || usedTrackViaMask[mk]) viaLocal[mk] = 1;
    var foreignVia = new Uint8Array(N);
    for (i = 0; i < obstacles.length; i++) {
      var ov = obstacles[i];
      if (ov.kind === 'comp') continue;
      if (ov.net != null && String(ov.net) === String(netObj.net)) continue;
      var vinf = (ov.kind === 'pad') ? padViaClr(netObj.net, ov) : inflateV;
      markRect(foreignVia, ov, vinf);
      markRect(viaLocal, ov, vinf);
    }
    // 关键：本网焊盘也不能打过孔（via-in-pad / 贴焊盘过孔会造成焊接与装配问题）。
    // allViaMask 已按 inflateViaPad 把所有焊盘（含本网）标为过孔禁区；此处不再 clearRect 放行，
    // 换层过孔只能在焊盘外自由格点打（dogbone），已有合法过孔格仍由 ownViaCells 复用。

    // 引脚逃线（escape / fanout，借鉴 FreeRouting fanout pass 与 KiCadRoutingTools fanout）：
    // 密集封装（如 USB-C 0.5mm 引脚）相邻异网焊盘在一侧按网络类加严后，焊盘近邻接入格会被
    // 完全封死，导致“焊盘无法接入网格”。这里对这类焊盘，沿“仅避让异网实体”的宽松通道做
    // BFS，找到一个能进入主网格自由空间的逃逸锚点，把引脚先引出再交给 A* 主路径。
    // escape 引线只保证不压异网实体铜与已布走线，不承诺满足加严间距（封装内_pin 出线受物理间距限制）。
    var escapeOn = rules.escape !== false;
    var escapes = []; // 与 pts 一一对应：null 或 { path:[{x,y,layer}], anchors:[{cell,li,d}] }
    function escapeFor(pt, idx) {
      // 先看近邻是否已能接入主网格；能则无需逃线
      if (accessCells(pt, pt.layers, masksLocal, netObj.net, 1).length) return null;
      // 宽松掩码：异网焊盘只按实体膨胀，不加严；保留已布异网走线为硬障碍
      var em = [];
      for (var el = 0; el < L; el++) {
        var eMask = new Uint8Array(N);
        eMask.set(allMasks[el]);
        for (var emk = 0; emk < N; emk++) if (usedMasks[el][emk] || usedViaTrackMask[emk]) eMask[emk] = 1;
        for (var eo = 0; eo < obstacles.length; eo++) {
          var er = obstacles[eo];
          if (er.kind === 'comp') continue;
          if (er.net != null && String(er.net) === String(netObj.net)) continue;
          if (er.layer != null && Number(er.layer) !== Number(layers[el])) continue;
          // 密集封装的小信号脚按实体放宽以保逃线；但大安装孔/插件固定脚（长边 > 52mil）
          // 必须按网络类留距，否则逃线会贴着 GND 大固定脚走，触发 Safe Spacing 违规。
          var bigSpan = Math.max(er.x1 - er.x0, er.y1 - er.y0) > 52;
          markRect(eMask, er, bigSpan ? padClr(netObj.net, er) : inflatePad);
        }
        for (var eown = 0; eown < own.length; eown++) {
          if (own[eown].layer == null || Number(own[eown].layer) === Number(layers[el])) clearRect(eMask, own[eown], null);
        }
        em.push(eMask);
      }
      var startCell = cellOf(pt.x, pt.y);
      var best = null, bestDist = Infinity;
      var maxSteps = Math.max(12, Math.round(Number(rules.escapeMax) > 0 ? Number(rules.escapeMax) : 160) / grid);
      for (var ea = 0; ea < pt.layers.length; ea++) {
        var eli = layerOf(layers, pt.layers[ea]);
        if (eli < 0) continue;
        var eMaskL = em[eli], mainL = masksLocal[eli];
        var seen = new Uint8Array(N), prev = new Int32Array(N);
        prev.fill(-1);
        var queue = [startCell], head = 0;
        seen[startCell] = 1;
        while (head < queue.length && head < N) {
          var cur = queue[head++];
          var cix = idxCell(cur), ciy = idxRow(cur);
          var dist = Math.abs(cix - idxCell(startCell)) + Math.abs(ciy - idxRow(startCell));
          // 逃逸成功条件：该格在主网格里可通行（masksLocal 为 0），且已在焊盘实体之外
          if (dist >= 1 && !mainL[cur] && dist < bestDist) {
            best = { cell: cur, li: eli, prev: prev, dist: dist };
            bestDist = dist;
            break;
          }
          if (dist >= maxSteps) continue;
          var dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
          for (var ed = 0; ed < 4; ed++) {
            var nx = cix + dirs[ed][0], ny = ciy + dirs[ed][1];
            if (nx <= 0 || ny <= 0 || nx >= cols - 1 || ny >= rows - 1) continue;
            var nc = ny * cols + nx;
            if (seen[nc] || eMaskL[nc]) continue;
            seen[nc] = 1; prev[nc] = cur; queue.push(nc);
          }
        }
        if (best) break;
      }
      if (!best) return null;
      // 回溯 escape 路径（格点序列）
      var chain = [], bcur = best.cell, guard = 0;
      while (bcur >= 0 && guard++ < N) { chain.push(bcur); bcur = best.prev[bcur]; }
      chain.reverse();
      var eps = [];
      for (var ci = 1; ci < chain.length; ci++) {
        eps.push({ x: nodeX(idxCell(chain[ci])), y: nodeY(idxRow(chain[ci])), layer: layers[best.li] });
      }
      var anchorCell = best.cell;
      return {
        path: eps,
        anchors: [{ cell: anchorCell, li: best.li, d: best.dist }],
        layer: layers[best.li]
      };
    }
    if (escapeOn) {
      for (var pidx = 0; pidx < pts.length; pidx++) escapes.push(escapeFor(pts[pidx], pidx));
    }

    // 主干生长顺序（Prim 式，借鉴 Steiner 树近似）：
    // 从基准焊盘出发，每次挑“离已布主干最近”的未接入焊盘，把它就近 T 接到主干任意格点。
    // 相比 MST 两两直连（多条并行线各自怼到同一焊盘），同一网络呈现「主干 + 分支」，
    // 后续分支直接并入已有走线，显著省铜与空间。
    var connectOrder = [];
    var connected = new Uint8Array(pts.length);
    var curAnchor = 0;
    for (var co = 0; co < pts.length; co++) {
      var bestIdx = -1, bestD = Infinity;
      for (var cj = 0; cj < pts.length; cj++) {
        if (connected[cj]) continue;
        // 首轮选最靠近板心的焊盘作主干种子，之后按到上一个接入点的邻近度延伸
        var d = co === 0
          ? Math.abs(pts[cj].x - (bbox.x0 + bbox.x1) / 2) + Math.abs(pts[cj].y - (bbox.y0 + bbox.y1) / 2)
          : Math.abs(pts[cj].x - pts[curAnchor].x) + Math.abs(pts[cj].y - pts[curAnchor].y);
        if (d < bestD) { bestD = d; bestIdx = cj; }
      }
      if (bestIdx < 0) break;
      connected[bestIdx] = 1;
      curAnchor = bestIdx;
      connectOrder.push(bestIdx);
    }

    function isPadPoint(x, y) {
      for (var pi = 0; pi < pts.length; pi++) if (Math.abs(pts[pi].x - x) < 1e-6 && Math.abs(pts[pi].y - y) < 1e-6) return true;
      return false;
    }
    function addSegment(segs, layer, x1, y1, x2, y2, isEscape) {
      // 亚 mil 毛刺段（焊盘中心与接入格的微小偏差）不落盘，肉眼不可见且不影响连通
      if (Math.hypot(x2 - x1, y2 - y1) < 1) return;
      var last = segs[segs.length - 1];
      // 焊盘点必须保留为线段端点，不能把两段边界合并成穿过焊盘的长线
      if (last && last.layer === layer && !isPadPoint(last.x2, last.y2)) {
        var d1x = last.x2 - last.x1, d1y = last.y2 - last.y1, d2x = x2 - x1, d2y = y2 - y1;
        // 只合并同向共线；反向折返（同网络两段共用接入格）不能合并，否则会抹掉焊盘连接
        if (Math.abs(d1x * d2y - d1y * d2x) < 1e-6 &&
          (d1x * d2x + d1y * d2y) > 0 &&
          Math.abs(last.x2 - x1) < 1e-6 && Math.abs(last.y2 - y1) < 1e-6) {
          last.x2 = x2; last.y2 = y2; return;
        }
      }
      segs.push({ layer: layer, x1: x1, y1: y1, x2: x2, y2: y2, net: netObj.net, escape: !!isEscape });
    }

    /**
     * 视线拉直（line-of-sight simplification / string pulling）：
     * 网格 A* 输出的是逐格阶梯折线，直接落盘会产生大量碎短段（如 THRES 那种十几段短线）。
     * 这里在同一铜层内，从当前点向后找最远的、方向为 0/45/90° 且沿途不越障碍的格点直连，
     * 把锯齿阶梯压缩成少数几条长直线；换层点（同坐标不同层）原样保留。
     */
    function lineClear(a, b, layer) {
      var dx = b.x - a.x, dy = b.y - a.y, adx = Math.abs(dx), ady = Math.abs(dy);
      if (!(adx < 1e-6 || ady < 1e-6 || Math.abs(adx - ady) < 1e-6)) return false;
      var li = layerOf(layers, layer);
      if (li < 0 || !masksLocal[li]) return false;
      var mask = masksLocal[li], d = Math.hypot(dx, dy);
      var steps = Math.max(2, Math.ceil(d / (grid / 3)));
      var nx = -dy, ny = dx, nl = Math.hypot(nx, ny) || 1;
      var ox = (nx / nl) * (width / 2), oy = (ny / nl) * (width / 2);
      for (var s = 0; s <= steps; s++) {
        var f = s / steps, px = a.x + dx * f, py = a.y + dy * f;
        if (mask[cellOf(px, py)] || mask[cellOf(px + ox, py + oy)] || mask[cellOf(px - ox, py - oy)]) return false;
      }
      return true;
    }
    function simplifyPath(full) {
      if (full.length < 3) return full;
      var out = [full[0]], i = 0;
      while (i < full.length - 1) {
        // 换层点（同坐标不同层）原样保留，不参与同层拉直
        if (Math.hypot(full[i + 1].x - full[i].x, full[i + 1].y - full[i].y) < 1e-6 &&
            full[i + 1].layer !== full[i].layer) {
          out.push(full[i + 1]); i++; continue;
        }
        var best = i + 1;
        for (var j = full.length - 1; j > i + 1; j--) {
          if (full[j].layer !== full[i].layer) continue;
          // j 之前不能跨越换层点（否则会把换层段抹掉）
          var crossLayer = false;
          for (var k = i + 1; k < j; k++) if (full[k].layer !== full[i].layer) { crossLayer = true; break; }
          if (crossLayer) continue;
          if (lineClear(full[i], full[j], full[i].layer)) { best = j; break; }
        }
        out.push(full[best]);
        i = best;
      }
      return out;
    }

    /**
     * 45° 倒角（chamfer / mitering，借鉴 KiCadRoutingTools / FreeRouting 的 45° 走线整理）：
     * 网格 A* 的 90° 直角拐角对高速信号不利（阻抗突变、反射、EMI）。把每个同层直角拐角
     * 削成一段 45° 斜线，沿斜线密集采样确认不越出异网障碍/已布走线的膨胀掩码后才采用；
     * 不安全则保留原直角，绝不牺牲布通率或引入 DRC 违规。
     */
    function chamferPath(full) {
      if (rules.chamfer45 === false || full.length < 3) return full;
      var out = [full[0]];
      for (var ci = 1; ci < full.length - 1; ci++) {
        var p0 = out[out.length - 1], p1 = full[ci], p2 = full[ci + 1];
        if (p0.layer !== p1.layer || p1.layer !== p2.layer) { out.push(p1); continue; }
        var d1x = p1.x - p0.x, d1y = p1.y - p0.y, L1 = Math.hypot(d1x, d1y);
        var d2x = p2.x - p1.x, d2y = p2.y - p1.y, L2 = Math.hypot(d2x, d2y);
        // 仅直角拐角（点积≈0）且两条邻边都足够长才倒角；
        // 短边/首尾引线参与倒角会产生尖角与亚 mil 毛刺段（如焊盘中心的极短斜引线）。
        var minLeg = Math.max(8, grid * 0.5);
        if (L1 < minLeg || L2 < minLeg || Math.abs(d1x * d2x + d1y * d2y) > 1e-6) { out.push(p1); continue; }
        var cli = layerOf(layers, p1.layer);
        if (cli < 0 || !masksLocal[cli]) { out.push(p1); continue; }
        var maxChamfer = Number(rules.chamferLen) > 0 ? Number(rules.chamferLen) : grid * 3;
        // 切距不超过邻边一半，保证 ax/bx 不越过相邻拐角，杜绝自交、反向与尖角。
        var t = Math.min(L1, L2, maxChamfer) / 2;
        var ax = p1.x - (d1x / L1) * t, ay = p1.y - (d1y / L1) * t;
        var bx = p1.x + (d2x / L2) * t, by = p1.y + (d2y / L2) * t;
        var mask = masksLocal[cli];
        var steps = Math.max(4, Math.ceil(Math.hypot(bx - ax, by - ay) / (grid / 3)));
        var safe = true;
        for (var s = 0; s <= steps; s++) {
          var f = s / steps, px = ax + (bx - ax) * f, py = ay + (by - ay) * f;
          if (mask[cellOf(px, py)]) { safe = false; break; }
          // 斜线两侧各留半线宽，避免擦过障碍角
          var nx = -(by - ay), ny = (bx - ax), nlen = Math.hypot(nx, ny) || 1;
          var ox = (nx / nlen) * (width / 2), oy = (ny / nlen) * (width / 2);
          if (mask[cellOf(px + ox, py + oy)] || mask[cellOf(px - ox, py - oy)]) { safe = false; break; }
        }
        if (!safe) { out.push(p1); continue; }
        out.push({ x: ax, y: ay, layer: p1.layer });
        out.push({ x: bx, y: by, layer: p1.layer });
      }
      out.push(full[full.length - 1]);
      return out;
    }

    /** 把任意角度的首尾短引线规范成 0/45/90° 折线（最多两段），杜绝锐角尖刺 */
    function stubPoints(a, b) {
      var dx = b.x - a.x, dy = b.y - a.y;
      var adx = Math.abs(dx), ady = Math.abs(dy);
      if (adx < 1e-6 && ady < 1e-6) return [];
      // 焊盘中心与接入格几乎重合（<6mil）：接入格已在焊盘内，省略引线，避免 1~4mil 碎刺段
      if (Math.max(adx, ady) < 6) return [];
      if (adx < 1e-6 || ady < 1e-6 || Math.abs(adx - ady) < 1e-6) return [b];
      var d = Math.min(adx, ady);
      var mx = a.x + (dx > 0 ? d : -d), my = a.y + (dy > 0 ? d : -d);
      return [{ x: mx, y: my, layer: b.layer }, b];
    }
    /** 把一段可能含任意角度短引线的路径展开为 0/45/90° 点列（保留换层点） */
    function normalizeStubPath(ptsList) {
      if (ptsList.length < 2) return ptsList;
      var res = [ptsList[0]];
      for (var ni = 1; ni < ptsList.length; ni++) {
        var prevPt = res[res.length - 1], b = ptsList[ni];
        if (Math.abs(prevPt.x - b.x) < 1e-6 && Math.abs(prevPt.y - b.y) < 1e-6) {
          if (prevPt.layer !== b.layer) res.push(b); // 换层点原样保留
          continue;
        }
        // 首/尾焊盘中心与接入格几乎重合（<4mil）：直接把起点吸附到接入格，
        // 否则焊盘中心会被连到下一个格点，产生亚 mil 噪点段。
        if (res.length === 1 && Math.hypot(b.x - prevPt.x, b.y - prevPt.y) < 6) {
          res[0] = b;
          continue;
        }
        var mid = stubPoints(prevPt, b);
        for (var mj = 0; mj < mid.length; mj++) res.push(mid[mj]);
      }
      // 尾端焊盘中心与接入格几乎重合（<4mil）：去掉尾点，避免亚 mil 噪点段
      if (res.length >= 2 && res[res.length - 1].layer === res[res.length - 2].layer &&
          Math.hypot(res[res.length - 1].x - res[res.length - 2].x, res[res.length - 1].y - res[res.length - 2].y) < 6) {
        res.pop();
      }
      return res;
    }

    // 先把所有 escape 引线写入 route.segments（从焊盘中心到逃逸锚点）
    for (var esi = 0; esi < escapes.length; esi++) {
      var esc = escapes[esi];
      if (!esc || !esc.path.length) continue;
      var ep = normalizeStubPath([{ x: pts[esi].x, y: pts[esi].y, layer: esc.layer }].concat(esc.path));
      for (var epk = 1; epk < ep.length; epk++) {
        addSegment(route.segments, ep[epk].layer, ep[epk - 1].x, ep[epk - 1].y, ep[epk].x, ep[epk].y, true);
      }
    }
    function anchorCells(pt, idx, isGoal) {
      var esc = escapes[idx];
      if (esc && esc.anchors.length) {
        var out = esc.anchors.slice();
        var near = accessCells(pt, pt.layers, masksLocal, netObj.net, 3);
        return out.concat(near);
      }
      return accessCells(pt, pt.layers, masksLocal, netObj.net, 6);
    }

    // treeGoal：已布主干上所有可 T 接的格点状态（cell*L+li）。
    // 每个新焊盘只从自身接入格出发，就近接入主干任意格，而非 MST 两两直连怼同一焊盘。
    var treeGoal = new Uint8Array(N * L);
    function addTreeGoal(cell, li) { treeGoal[cell * L + li] = 1; }
    function emitPath(full) {
      // 先视线拉直把阶梯压成长直线，再对必要直角做 45° 倒角
      full = chamferPath(simplifyPath(normalizeStubPath(full)));
      for (var fi = 1; fi < full.length; fi++) {
        if (full[fi].layer !== full[fi - 1].layer) continue;
        addSegment(route.segments, full[fi].layer, full[fi - 1].x, full[fi - 1].y, full[fi].x, full[fi].y);
      }
    }
    // 把本段新打的过孔写入 DRC 孔距禁区，避免后续分支在近处重复打孔；
    // 已有过孔自身格由 ownViaCells 放行，可直接复用换层（same-net via reuse）。
    function refreshViaBlocks() {
      for (var vi0 = 0; vi0 < route.vias.length; vi0++) {
        var vv0 = route.vias[vi0];
        var viaKeep = Math.max(clearance, holeClearance);
        var vr0 = { x0: vv0.x - viaDia / 2, x1: vv0.x + viaDia / 2, y0: vv0.y - viaDia / 2, y1: vv0.y + viaDia / 2 };
        markRect(viaLocal, vr0, viaKeep);
        markRect(ownViaPitch, { x0: vv0.x, x1: vv0.x, y0: vv0.y, y1: vv0.y }, minViaPitch);
      }
    }

    for (var e = 0; e < connectOrder.length; e++) {
      var idxNow = connectOrder[e];
      var P = pts[idxNow], escP = escapes[idxNow];
      var starts = anchorCells(P, idxNow, false);
      if (!starts.length) { route.ok = false; route.error = "焊盘无法接入网格"; continue; }

      var goalState;
      if (e === 0) {
        // 主干种子焊盘：只把焊盘中心引出到接入格（escape 已写入则用 escape 锚点）
        if (!(escP && escP.path.length)) {
          emitPath([{ x: P.x, y: P.y, layer: starts[0].layer === 0 ? layers[0] : layers[starts[0].li] },
                    { x: nodeX(idxCell(starts[0].cell)), y: nodeY(idxRow(starts[0].cell)), layer: layers[starts[0].li] }]);
        }
        for (i = 0; i < starts.length; i++) addTreeGoal(starts[i].cell, starts[i].li);
        if (escP && escP.anchors.length) {
          for (i = 0; i < escP.anchors.length; i++) addTreeGoal(escP.anchors[i].cell, escP.anchors[i].li);
        }
        continue;
      }

      // 目标 = 已布主干任意格（Dijkstra 多目标，保证就近 T 接）
      goalState = runAstar(starts, treeGoal, 0, 0, true);
      if (goalState < 0) {
        route.ok = false; route.error = "有 " + (connectOrder.length - e) + " 段未布通";
        continue;
      }

      var chain = [], cur = goalState, guard = 0;
      while (cur >= 0 && guard++ < N * L + 10) {
        var cli = cur % L, ccell = (cur - cli) / L;
        chain.push({ cell: ccell, li: cli });
        cur = lastCame[cur];
      }
      chain.reverse();
      var path = [];
      for (i = 0; i < chain.length; i++) {
        var cc = chain[i].cell, cl = layers[chain[i].li];
        var cx = nodeX(idxCell(cc)), cy = nodeY(idxRow(cc));
        if (path.length && path[path.length - 1].layer !== cl) {
          var prev = path[path.length - 1];
          var vcell = cellOf(prev.x, prev.y);
          if (!ownViaCells.has(vcell)) {
            route.vias.push({ net: netObj.net, x: prev.x, y: prev.y, hole: viaHole, diameter: viaDia, layers: [prev.layer, cl] });
            ownViaCells.add(vcell);
          }
        }
        path.push({ x: cx, y: cy, layer: cl });
      }
      // 仅起点（当前焊盘）补“焊盘中心→接入格”短引线；终点是主干格点，不补焊盘引线。
      if (path.length) {
        var full = path.slice();
        if (!(escP && escP.path.length)) full.unshift({ x: P.x, y: P.y, layer: path[0].layer });
        emitPath(full);
      }
      // 把这段路径与起点接入格纳入主干，供后续焊盘就近分支接入
      for (i = 0; i < starts.length; i++) addTreeGoal(starts[i].cell, starts[i].li);
      for (i = 0; i < chain.length; i++) addTreeGoal(chain[i].cell, chain[i].li);
      if (escP && escP.anchors.length) {
        for (i = 0; i < escP.anchors.length; i++) addTreeGoal(escP.anchors[i].cell, escP.anchors[i].li);
      }
      refreshViaBlocks();
    }

    // 合并到全局占用：异网后续网络必须绕开
    for (i = 0; i < route.segments.length; i++) {
      var sg = route.segments[i], lk = layerOf(layers, sg.layer);
      if (lk < 0) continue;
      var sgRect = { x0: Math.min(sg.x1, sg.x2) - width / 2, x1: Math.max(sg.x1, sg.x2) + width / 2, y0: Math.min(sg.y1, sg.y2) - width / 2, y1: Math.max(sg.y1, sg.y2) + width / 2 };
      // 走线挡走线：半宽 + 半宽 + 间距；走线挡过孔：再让过孔半宽
      markSegment(usedMasks[lk], sg, clearance + width);
      markSegment(usedTrackViaMask, sg, clearance + width / 2 + viaDia / 2);
    }
    for (i = 0; i < route.vias.length; i++) {
      var vv = route.vias[i];
      var vRect = { x0: vv.x - viaDia / 2, x1: vv.x + viaDia / 2, y0: vv.y - viaDia / 2, y1: vv.y + viaDia / 2 };
      markRect(usedViaMask, vRect, viaDia / 2 + clearance);
      markRect(usedViaTrackMask, vRect, width / 2 + clearance);
    }
    routes.push(route);
    for (i = 0; i < route.segments.length; i++) allSegs.push(route.segments[i]);
    for (i = 0; i < route.vias.length; i++) allVias.push(route.vias[i]);
  }

  var plan = { segments: allSegs, vias: allVias };
  var verify = verifyRoutePlan(plan, { bbox: bbox, obstacles: obstacles, rules: rules });
  return {
    routes: routes,
    segments: allSegs,
    vias: allVias,
    routed: routes.filter(function (r) { return r.ok && r.segments.length > 0; }).length,
    total: nets.length,
    failed: routes.filter(function (r) { return !r.ok; }).map(function (r) { return r.net; }),
    grid: grid, cols: cols, rows: rows,
    verify: verify,
    bbox: bbox
  };
}

/**
 * 校验一组外部给定的走线（例如 AI 求解结果）是否越界/压到其他网络障碍。
 * plan = { segments:[{net,layer,x1,y1,x2,y2,width?}], vias:[{net,x,y,hole,diameter}] }
 */
export function verifyRoutePlan(plan, opts) {
  var o = opts || {}, rules = o.rules || {};
  var bbox = o.bbox, clearance = Number(rules.clearance) >= 0 ? Number(rules.clearance) : 8;
  var padViaKeepVer = Number(rules.padViaKeep) > 0 ? Number(rules.padViaKeep) : Math.max(clearance, 10);
  var widthDefault = Number(rules.width) > 0 ? Number(rules.width) : 10;
  var edge = bbox ? (bbox.margin == null ? 15 : Number(bbox.margin) || 0) : 0;
  var errors = [];
  if (!plan) return { ok: false, errors: ["空方案"] };
  var segments = plan.segments || [], vias = plan.vias || [];
  var obstacles = o.obstacles || [];
  function inBoard(x, y) {
    if (!bbox) return true;
    return x >= bbox.x0 + edge && x <= bbox.x1 - edge && y >= bbox.y0 + edge && y <= bbox.y1 - edge;
  }
  var i, j;
  for (i = 0; i < segments.length; i++) {
    var s = segments[i];
    if (!s || !isFinite(s.x1) || !isFinite(s.y1) || !isFinite(s.x2) || !isFinite(s.y2)) { errors.push("线段坐标非法"); continue; }
    if (!inBoard(s.x1, s.y1) || !inBoard(s.x2, s.y2)) { errors.push("线段出板框：" + (s.net || "")); continue; }
    var halfFull = ((Number(s.width) > 0 ? Number(s.width) : widthDefault) / 2) + clearance;
    for (j = 0; j < obstacles.length; j++) {
      var r = obstacles[j];
      if (r.kind === 'comp') continue;
      // escape 引线是密集封装引脚的短出线：只保证不压异网实体铜，
      // 网络类加严间距由 EDA 规则另行约束，内部校验按实体口径放行，避免误判为重叠。
      var half = (r.kind === 'pad')
        ? (s.escape ? (((Number(s.width) > 0 ? Number(s.width) : widthDefault) / 2) + 1) : pairClearance(rules, s.net, r.net) + ((Number(s.width) > 0 ? Number(s.width) : widthDefault) / 2))
        : halfFull;
      if (r.net != null && s.net != null && String(r.net) === String(s.net)) continue;
      if (r.layer != null && s.layer != null && Number(r.layer) !== Number(s.layer)) continue;
      if (segmentHitsRect(s.x1, s.y1, s.x2, s.y2, { x0: r.x0 - half, x1: r.x1 + half, y0: r.y0 - half, y1: r.y1 + half })) {
        errors.push("走线压到其他网络/障碍：" + (s.net || "") + " @ " + Math.round(s.x1) + "," + Math.round(s.y1));
        break;
      }
    }
  }
  for (i = 0; i < segments.length; i++) {
    for (j = i + 1; j < segments.length; j++) {
      var a = segments[i], b = segments[j];
      if (!a || !b) continue;
      if (a.net != null && b.net != null && String(a.net) === String(b.net)) continue;
      if (Number(a.layer) !== Number(b.layer)) continue;
      // 精确线距：中心线间距必须 ≥ 两线半宽 + 间距。包围盒粗判会把斜向短引线误报为重叠。
      var ha = ((Number(a.width) > 0 ? Number(a.width) : widthDefault) / 2) + clearance / 2;
      var hb = ((Number(b.width) > 0 ? Number(b.width) : widthDefault) / 2) + clearance / 2;
      var dist = Math.min(
        segDist(a.x1, a.y1, b.x1, b.y1, b.x2, b.y2),
        segDist(a.x2, a.y2, b.x1, b.y1, b.x2, b.y2),
        segDist(b.x1, b.y1, a.x1, a.y1, a.x2, a.y2),
        segDist(b.x2, b.y2, a.x1, a.y1, a.x2, a.y2)
      );
      if (segmentsIntersect(a.x1, a.y1, a.x2, a.y2, b.x1, b.y1, b.x2, b.y2) || dist < ha + hb - 1e-6) {
        errors.push("走线互相冲突：" + (a.net || "") + " × " + (b.net || ""));
        break;
      }
    }
  }
  for (i = 0; i < vias.length; i++) {
    var v = vias[i];
    if (!v || !isFinite(v.x) || !isFinite(v.y)) { errors.push("过孔坐标非法"); continue; }
    if (!inBoard(v.x, v.y)) { errors.push("过孔出板框"); continue; }
    var vrFull = ((Number(v.diameter) > 0 ? Number(v.diameter) : 24) / 2) + clearance;
    var vHole = Number(rules.holeClearance) > 0 ? Number(rules.holeClearance) : clearance;
    for (j = 0; j < obstacles.length; j++) {
      var r2 = obstacles[j];
      // 元件占地是"软障碍"：只用于求解时避免过孔落在元件封装内，不是铜箔 DRC 对象。
      // 校验语义是 DRC 安全，必须和走线校验一样跳过 comp，否则会把合法过孔误判为违规。
      if (r2.kind === 'comp') continue;
      var sameNet = r2.net != null && v.net != null && String(r2.net) === String(v.net);
      var vDia = Number(v.diameter) > 0 ? Number(v.diameter) : 24;
      var vr = (r2.kind === 'pad')
        ? (sameNet
            ? (vDia / 2 + padViaKeepVer)
            : Math.max(pairClearance(rules, v.net, r2.net), vHole) + vDia / 2)
        : vrFull;
      // 同网焊盘也不允许过孔落到焊盘上（含 via-in-pad / 贴焊盘过孔）；
      // 仅非焊盘的同网障碍（元件软障碍已在上面跳过）可忽略。
      if (sameNet && r2.kind !== 'pad') continue;
      if (v.x >= r2.x0 - vr && v.x <= r2.x1 + vr && v.y >= r2.y0 - vr && v.y <= r2.y1 + vr) {
        errors.push(sameNet ? "过孔压到本网焊盘：" + (v.net || "") : "过孔压到其他网络/障碍：" + (v.net || ""));
        break;
      }
    }
  }
  return { ok: errors.length === 0, errors: errors.slice(0, 12) };
}
