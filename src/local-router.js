/**
 * 本地网格布线器（不依赖 EDA 自动布线）。
 *
 * 输入板框、网络焊盘点、障碍物（其他网络焊盘/孔/既有走线），
 * 在 TOP/BOTTOM 两层网格上按网络逐个做 A* 迷宫布线（8 方向 + 换层过孔），
 * 输出可直接交给 pcb_PrimitiveLine.create / pcb_PrimitiveVia.create 的分段与过孔。
 *
 * 这是纯函数，无 EDA 依赖；面板与扩展入口内联同一份实现（契约测试守一致）。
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

/**
 * 网格迷宫布线。
 * opts = {
 *   bbox: {x0,y0,x1,y1,margin?},
 *   nets: [{ net, width?, points: [{x,y,layers?:[1,2]}] }],
 *   obstacles: [{ x0,y0,x1,y1, net?, kind? }],   // 焊盘/孔/禁布区；同网络不阻挡
 *   rules: { grid?, clearance?, width?, viaHole?, viaDia?, layers?: [1,2], layerCost?, viaCost? }
 * }
 * 返回 { routes, segments, vias, routed, total, failed, grid }
 */
export function routeBoard(opts) {
  var o = opts || {};
  var bbox = o.bbox;
  if (!bbox || !(bbox.x1 > bbox.x0) || !(bbox.y1 > bbox.y0)) {
    return { routes: [], segments: [], vias: [], routed: 0, total: 0, failed: [], grid: 0, error: "板框无效" };
  }
  var rules = o.rules || {};
  var width = Number(rules.width) > 0 ? Number(rules.width) : 10;
  var clearance = Number(rules.clearance) >= 0 ? Number(rules.clearance) : 8;
  var viaHole = Number(rules.viaHole) > 0 ? Number(rules.viaHole) : 12;
  var viaDia = Number(rules.viaDia) > viaHole ? Number(rules.viaDia) : viaHole + 12;
  var layers = (rules.layers && rules.layers.length >= 2) ? rules.layers.slice(0, 2) : [1, 2];
  var L = layers.length;
  var viaCost = Number(rules.viaCost) > 0 ? Number(rules.viaCost) : 9;
  var maxPins = Number(rules.maxPinsPerNet) > 0 ? Number(rules.maxPinsPerNet) : 48;

  // 网格尺寸自适应：优先用规则网格，板子过大时按比例放大，避免节点爆炸
  var bw = bbox.x1 - bbox.x0, bh = bbox.y1 - bbox.y0;
  var want = Number(rules.grid) > 0 ? Number(rules.grid) : 20;
  var grid = Math.max(want, Math.ceil(Math.max(bw, bh) / 180));
  if (!isFinite(grid) || grid <= 0) grid = 20;
  var edge = (bbox.margin == null ? 15 : Number(bbox.margin) || 0) + edgePad();
  function edgePad() { return width / 2 + clearance + 2; }
  var x0 = bbox.x0 + edge, y0 = bbox.y0 + edge;
  var cols = Math.floor((bw - 2 * edge) / grid) + 1;
  var rows = Math.floor((bh - 2 * edge) / grid) + 1;
  if (cols < 3 || rows < 3) {
    return { routes: [], segments: [], vias: [], routed: 0, total: 0, failed: [], grid: grid, error: "可用板面太小" };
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

  // 预先把障碍按网络分组：同网络焊盘可走（要能接入自己的焊盘），其他网络全部阻挡
  var obstacles = (o.obstacles || []).filter(function (r) {
    return r && isFinite(r.x0) && isFinite(r.y0) && isFinite(r.x1) && isFinite(r.y1);
  });
  var ownRects = {}, netRects = {};
  function rectKey(r) { return (r.net == null ? "" : String(r.net)); }
  var inflateT = clearance + width / 2;
  var inflateV = clearance + viaDia / 2;

  function markRect(mask, r, inf) {
    var ix0 = Math.max(0, Math.ceil((r.x0 - inf - x0) / grid));
    var ix1 = Math.min(cols - 1, Math.floor((r.x1 + inf - x0) / grid));
    var iy0 = Math.max(0, Math.ceil((r.y0 - inf - y0) / grid));
    var iy1 = Math.min(rows - 1, Math.floor((r.y1 + inf - y0) / grid));
    for (var iy = iy0; iy <= iy1; iy++) {
      for (var ix = ix0; ix <= ix1; ix++) mask[iy * cols + ix] = 1;
    }
  }

  function buildMask(net) {
    var masks = [];
    for (var li = 0; li < L; li++) {
      var m = new Uint8Array(N);
      for (var i = 0; i < obstacles.length; i++) {
        var r = obstacles[i];
        if (r.net != null && String(r.net) === String(net)) continue;
        if (r.layer != null && Number(r.layer) !== Number(layers[li])) continue;
        markRect(m, r, inflateT);
      }
      // 板边一圈禁布
      for (var ix = 0; ix < cols; ix++) { m[ix] = 1; m[(rows - 1) * cols + ix] = 1; }
      for (var iy = 0; iy < rows; iy++) { m[iy * cols] = 1; m[iy * cols + cols - 1] = 1; }
      masks.push(m);
    }
    return masks;
  }
  /** 过孔位置要求：孔外径+间距范围内都不压其他网络（任何层都不能压） */
  function buildViaMask(net) {
    var vm = new Uint8Array(N);
    for (var i = 0; i < obstacles.length; i++) {
      var r = obstacles[i];
      if (r.net != null && String(r.net) === String(net)) continue;
      markRect(vm, r, inflateV);
    }
    for (var ix = 0; ix < cols; ix++) { vm[ix] = 1; vm[(rows - 1) * cols + ix] = 1; }
    for (var iy = 0; iy < rows; iy++) { vm[iy * cols] = 1; vm[iy * cols + cols - 1] = 1; }
    return vm;
  }
  function clearPadCells(mask, net, pts) {
    // 同网络焊盘内部及周边一格必须可进（否则引脚本身被自己焊盘扩边挡死）
    for (var i = 0; i < pts.length; i++) {
      var pt = pts[i];
      var c = cellOf(pt.x, pt.y), cx = idxCell(c), cy = idxRow(c);
      for (var dy = -1; dy <= 1; dy++) {
        for (var dx = -1; dx <= 1; dx++) {
          var nx = cx + dx, ny = cy + dy;
          if (nx <= 0 || ny <= 0 || nx >= cols - 1 || ny >= rows - 1) continue;
          mask[ny * cols + nx] = 0;
        }
      }
    }
  }

  // 已布好网络占用的障碍（供后续网络避让）
  var routedObstacles = [];

  function routeOneNet(netObj, baseMask, viaMask, dynObstacles) {
    var pts = [];
    for (var i = 0; i < (netObj.points || []).length; i++) {
      var p = netObj.points[i];
      if (!p || !isFinite(p.x) || !isFinite(p.y)) continue;
      var dup = false;
      for (var j = 0; j < pts.length; j++) {
        if (Math.abs(pts[j].x - p.x) < grid * 0.4 && Math.abs(pts[j].y - p.y) < grid * 0.4) { dup = true; break; }
      }
      if (dup) continue;
      pts.push({
        x: Number(p.x), y: Number(p.y),
        layers: (p.layers && p.layers.length) ? p.layers.slice() : layers.slice()
      });
      if (pts.length >= maxPins) break;
    }
    if (pts.length < 2) return { net: netObj.net, width: width, segments: [], vias: [], ok: pts.length < 2, error: pts.length < 2 ? null : "焊盘点不足" };

    // 同网络焊盘内部不阻挡
    var padRects = [];
    for (i = 0; i < obstacles.length; i++) {
      if (obstacles[i].net != null && String(obstacles[i].net) === String(netObj.net)) padRects.push(obstacles[i]);
    }
    for (i = 0; i < pts.length; i++) padRects.push({ x0: pts[i].x - grid, x1: pts[i].x + grid, y0: pts[i].y - grid, y1: pts[i].y + grid });

    function clearPadRect(m, r) {
      var ix0 = Math.max(0, Math.floor((r.x0 - x0) / grid));
      var ix1 = Math.min(cols - 1, Math.ceil((r.x1 - x0) / grid));
      var iy0 = Math.max(0, Math.floor((r.y0 - y0) / grid));
      var iy1 = Math.min(rows - 1, Math.ceil((r.y1 - y0) / grid));
      for (var yy = iy0; yy <= iy1; yy++) for (var xx = ix0; xx <= ix1; xx++) m[yy * cols + xx] = 0;
    }
    function localMasks() {
      var masks = [];
      for (var li = 0; li < L; li++) {
        var m = new Uint8Array(baseMask[li]);
        // 动态障碍（已布其他网络）先压上，再用本网络自己的焊盘/引脚把落点清出来，
        // 保证后布网络仍能接进自己的焊盘（哪怕前一条走线擦过焊盘附近）
        for (i = 0; i < dynObstacles.length; i++) {
          var d = dynObstacles[i];
          if (String(d.net) === String(netObj.net)) continue;
          if (d.layer != null && Number(d.layer) !== Number(layers[li])) continue;
          markRect(m, d, inflateT);
        }
        for (i = 0; i < padRects.length; i++) clearPadRect(m, padRects[i]);
        masks.push(m);
      }
      return masks;
    }
    var masks = localMasks();
    // 引脚所在格强制可走
    for (i = 0; i < pts.length; i++) {
      var pc = cellOf(pts[i].x, pts[i].y);
      for (var pl = 0; pl < L; pl++) masks[pl][pc] = 0;
    }
    var vmask = new Uint8Array(viaMask);
    for (i = 0; i < dynObstacles.length; i++) {
      if (String(dynObstacles[i].net) === String(netObj.net)) continue;
      markRect(vmask, dynObstacles[i], inflateV);
    }
    for (i = 0; i < padRects.length; i++) clearPadRect(vmask, padRects[i]);
    for (i = 0; i < pts.length; i++) { vmask[cellOf(pts[i].x, pts[i].y)] = 0; }

    // MST：按曼哈顿距离依次连接最近的焊盘点
    var edges = [];
    for (i = 0; i < pts.length; i++) for (j = i + 1; j < pts.length; j++) {
      edges.push({ a: i, b: j, d: Math.abs(pts[i].x - pts[j].x) + Math.abs(pts[i].y - pts[j].y) });
    }
    edges.sort(function (u, v) { return u.d - v.d; });
    var parent = [];
    for (i = 0; i < pts.length; i++) parent[i] = i;
    function find(a) { while (parent[a] !== a) { parent[a] = parent[parent[a]]; a = parent[a]; } return a; }
    var mst = [];
    for (i = 0; i < edges.length && mst.length < pts.length - 1; i++) {
      var ra = find(edges[i].a), rb = find(edges[i].b);
      if (ra !== rb) { parent[ra] = rb; mst.push(edges[i]); }
    }

    // A* 状态：cell * L + layerIndex；方向记录在独立字段里由状态扩展承载
    // state = ((cell * L + li) * 9 + dir)，dir 0..7 为八方向，8 为起点/无方向
    var DIRS = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];
    var STATES = N * L * 9;
    var gScore = new Float32Array(STATES);
    var came = new Int32Array(STATES);
    var closed = new Uint8Array(STATES);
    var heapF = [], heapS = [];
    function heapPush(f, s) {
      heapF.push(f); heapS.push(s);
      var i = heapF.length - 1;
      while (i > 0) {
        var p = (i - 1) >> 1;
        if (heapF[p] <= f) break;
        heapF[i] = heapF[p]; heapS[i] = heapS[p]; i = p;
      }
      heapF[i] = f; heapS[i] = s;
    }
    function heapPop() {
      var topF = heapF[0], topS = heapS[0];
      var lastF = heapF.pop(), lastS = heapS.pop();
      if (heapF.length) {
        var i = 0, n = heapF.length;
        while (true) {
          var l = i * 2 + 1, r = l + 1, m = i;
          if (l < n && heapF[l] < lastF) m = l;
          if (r < n && heapF[r] < heapF[m]) m = r;
          if (m === i) break;
          heapF[i] = heapF[m]; heapS[i] = heapS[m]; i = m;
        }
        heapF[i] = lastF; heapS[i] = lastS;
      }
      return topS;
    }

    function layerCost(li, d) {
      // 顶层偏好水平，底层偏好竖直；不让任何方向 < 1，保证曼哈顿启发式可采纳
      var vertical = (d === 2 || d === 3 || d === 4 || d === 5 || d === 6);
      if (layers[li] === 1) return vertical ? 1.25 : 1;
      if (layers[li] === 2) return vertical ? 1 : 1.25;
      return 1;
    }
    function heuristic(cell, li) {
      var ix = idxCell(cell), iy = idxRow(cell);
      return Math.abs(ix - gx) + Math.abs(iy - gy);
    }

    var gx = 0, gy = 0, goalCell = 0;
    function runAstar(scell, sLayers, gcell, gLayers) {
      gx = idxCell(gcell); gy = idxRow(gcell);
      goalCell = gcell;
      gScore.fill(Infinity); came.fill(-1); closed.fill(0);
      heapF.length = 0; heapS.length = 0;
      for (var li = 0; li < L; li++) {
        if (sLayers.indexOf(layers[li]) < 0 || masks[li][scell]) continue;
        var st = ((scell * L + li) * 9 + 8);
        gScore[st] = 0;
        heapPush(heuristic(scell, li), st);
      }
      if (!heapF.length) return -1;
      var goalState = -1;
      while (heapF.length) {
        var s = heapPop();
        if (closed[s]) continue;
        closed[s] = 1;
        var li = Math.floor(s / 9) % L;
        var cell = Math.floor(s / (L * 9));
        var dir = s % 9;
        if (cell === goalCell && gLayers.indexOf(layers[li]) >= 0) { goalState = s; break; }
        var ix = idxCell(cell), iy = idxRow(cell);
        var lm = masks[li];
        // 平面移动
        for (var d = 0; d < 8; d++) {
          var nx = ix + DIRS[d][0], ny = iy + DIRS[d][1];
          if (nx <= 0 || ny <= 0 || nx >= cols - 1 || ny >= rows - 1) continue;
          var nc = ny * cols + nx;
          if (lm[nc]) continue;
          if (d % 2 === 1) {
            // 对角：两侧正交格也要通，避免贴角穿障碍
            if (lm[iy * cols + nx] || lm[ny * cols + ix]) continue;
          }
          var cost = (d % 2 === 1 ? 1.4142 : 1) * layerCost(li, d);
          if (dir !== 8 && dir !== d) cost += 0.35;
          var ns = ((nc * L + li) * 9 + d);
          var ng = gScore[s] + cost;
          if (ng < gScore[ns]) {
            gScore[ns] = ng; came[ns] = s;
            heapPush(ng + heuristic(nc, li), ns);
          }
        }
        // 换层（过孔）
        for (var lj = 0; lj < L; lj++) {
          if (lj === li) continue;
          if (layers[lj] / 1 === layers[li] / 1) continue;
          if (vmask[cell] || masks[li][cell] || masks[lj][cell]) continue;
          // 目标层同格也必须可走（当前 mask 是按层独立的，换层两端都要通）
          var ns2 = ((cell * L + lj) * 9 + 8);
          var ng2 = gScore[s] + viaCost;
          if (ng2 < gScore[ns2]) {
            gScore[ns2] = ng2; came[ns2] = s;
            heapPush(ng2 + heuristic(cell, lj), ns2);
          }
        }
      }
      return goalState;
    }

    var segments = [], vias = [], ok = true, failCount = 0;
    function addSegment(layer, x1, y1, x2, y2) {
      if (Math.abs(x1 - x2) < 1e-6 && Math.abs(y1 - y2) < 1e-6) return;
      var last = segments[segments.length - 1];
      if (last && last.layer === layer && colinear(last, x1, y1, x2, y2)) {
        // 同层共线延长
        if (Math.abs(last.x2 - x1) < 1e-6 && Math.abs(last.y2 - y1) < 1e-6) { last.x2 = x2; last.y2 = y2; return; }
      }
      segments.push({ layer: layer, x1: x1, y1: y1, x2: x2, y2: y2, net: netObj.net });
    }
    function colinear(a, x1, y1, x2, y2) {
      var dx1 = a.x2 - a.x1, dy1 = a.y2 - a.y1, dx2 = x2 - x1, dy2 = y2 - y1;
      return Math.abs(dx1 * dy2 - dy1 * dx2) < 1e-6;
    }

    for (var e = 0; e < mst.length; e++) {
      var A = pts[mst[e].a], B = pts[mst[e].b];
      var scell = cellOf(A.x, A.y), gcell = cellOf(B.x, B.y);
      var startLayers = [], goalLayers = [];
      for (i = 0; i < L; i++) {
        if (A.layers.indexOf(layers[i]) >= 0) startLayers.push(layers[i]);
        if (B.layers.indexOf(layers[i]) >= 0) goalLayers.push(layers[i]);
      }
      if (!startLayers.length) startLayers = layers.slice();
      if (!goalLayers.length) goalLayers = layers.slice();
      var goalState = runAstar(scell, startLayers, gcell, goalLayers);
      if (goalState < 0) { ok = false; failCount++; continue; }

      // 回溯路径
      var chain = [];
      var cur = goalState, guard = 0;
      while (cur >= 0 && guard++ < STATES + 10) {
        var c = Math.floor(cur / (L * 9)), li = Math.floor(cur / 9) % L;
        chain.push({ cell: c, li: li });
        cur = came[cur];
      }
      chain.reverse();
      // 把每个状态节点转成（格点、层）；相邻不同层处打过孔
      var startLayerUsed = layers[chain[0].li], endLayerUsed = layers[chain[chain.length - 1].li];
      // 起点/终点补精确引脚坐标（网格吸附偏差）
      var pathPts = [];
      for (i = 0; i < chain.length; i++) {
        var c2 = chain[i].cell, l2 = layers[chain[i].li];
        var cx = nodeX(idxCell(c2)), cy = nodeY(idxRow(c2));
        if (pathPts.length) {
          var prev = pathPts[pathPts.length - 1];
          if (prev.layer !== l2) {
            // 层变化：在上一节点位置打过孔
            vias.push({ net: netObj.net, x: prev.x, y: prev.y, hole: viaHole, diameter: viaDia, layers: [prev.layer, l2] });
            // 过孔处新旧段在此断开
            prev.breakAfter = true;
            pathPts.push({ x: cx, y: cy, layer: l2, via: true });
            continue;
          }
        }
        pathPts.push({ x: cx, y: cy, layer: l2 });
      }
      // 首尾挪到真实引脚坐标（同层内直线补一小段）
      if (pathPts.length) {
        var f0 = pathPts[0];
        if (f0.layer === startLayerUsed) { f0.x = A.x; f0.y = A.y; }
        var f1 = pathPts[pathPts.length - 1];
        if (f1.layer === endLayerUsed) { f1.x = B.x; f1.y = B.y; }
      }
      // 压低输出为线段（层变化处已由过孔连接，自动分段）
      for (i = 1; i < pathPts.length; i++) {
        var p0 = pathPts[i - 1], p1 = pathPts[i];
        if (p0.layer !== p1.layer) continue;
        if (p0.breakAfter) continue;
        addSegment(p0.layer, p0.x, p0.y, p1.x, p1.y);
      }
      // 把本段路径记入动态障碍，供后续网络避让（走线只占自己的层，过孔占全层）
      for (i = 0; i < segments.length; i++) {
        var sg = segments[i];
        dynObstacles.push({
          net: netObj.net, kind: "track", layer: sg.layer,
          x0: Math.min(sg.x1, sg.x2) - width / 2, x1: Math.max(sg.x1, sg.x2) + width / 2,
          y0: Math.min(sg.y1, sg.y2) - width / 2, y1: Math.max(sg.y1, sg.y2) + width / 2
        });
      }
      for (i = 0; i < vias.length; i++) {
        var vv = vias[i];
        dynObstacles.push({
          net: netObj.net, kind: "via", layer: null,
          x0: vv.x - viaDia / 2, x1: vv.x + viaDia / 2, y0: vv.y - viaDia / 2, y1: vv.y + viaDia / 2
        });
      }
    }

    return { net: netObj.net, width: width, segments: segments, vias: vias, ok: ok && failCount === 0, error: ok ? null : "有 " + failCount + " 段未布通" };
  }

  var routes = [], allSegs = [], allVias = [];
  var nets = (o.nets || []).filter(function (n) { return n && n.net != null && (n.points || []).length >= 2; });
  // 短路优先：短网络先布，长网络后布更能绕开
  nets.sort(function (a, b) {
    function span(x) {
      var p = x.points || [], minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
      for (var i = 0; i < p.length; i++) {
        if (p[i].x < minX) minX = p[i].x; if (p[i].x > maxX) maxX = p[i].x;
        if (p[i].y < minY) minY = p[i].y; if (p[i].y > maxY) maxY = p[i].y;
      }
      return (maxX - minX) + (maxY - minY);
    }
    return span(a) - span(b);
  });
  nets = nets.slice(0, Number(rules.maxNets) > 0 ? Number(rules.maxNets) : 128);
  var baseWidth = width;
  for (var ni = 0; ni < nets.length; ni++) {
    var no = nets[ni];
    width = no.width > 0 ? Number(no.width) : baseWidth;
    var baseMask = buildMask(no.net);
    var viaMask = buildViaMask(no.net);
    // 动态障碍为已经是其他网络的走线/过孔
    var r = routeOneNet(no, baseMask, viaMask, routedObstacles);
    routes.push(r);
    for (var s = 0; s < r.segments.length; s++) allSegs.push(r.segments[s]);
    for (var v = 0; v < r.vias.length; v++) allVias.push(r.vias[v]);
  }
  width = baseWidth;
  var routed = routes.filter(function (r) { return r.ok && r.segments.length > 0; }).length;
  return {
    routes: routes,
    segments: allSegs,
    vias: allVias,
    routed: routed,
    total: nets.length,
    failed: routes.filter(function (r) { return !r.ok; }).map(function (r) { return r.net; }),
    grid: grid,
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
    if (!s || !isFinite(s.x1) || !isFinite(s.y1) || !isFinite(s.x2) || !isFinite(s.x2)) { errors.push("线段坐标非法"); continue; }
    if (!inBoard(s.x1, s.y1) || !inBoard(s.x2, s.y2)) { errors.push("线段出板框：" + (s.net || "")); continue; }
    var half = ((Number(s.width) > 0 ? Number(s.width) : widthDefault) / 2) + clearance;
    for (j = 0; j < obstacles.length; j++) {
      var r = obstacles[j];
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
      // 线段包围盒膨胀后粗判相交（足够拦截明显重叠）
      var ha = ((Number(a.width) > 0 ? Number(a.width) : widthDefault) / 2) + clearance;
      var hb = ((Number(b.width) > 0 ? Number(b.width) : widthDefault) / 2) + clearance;
      var ax0 = Math.min(a.x1, a.x2) - ha, ax1 = Math.max(a.x1, a.x2) + ha;
      var ay0 = Math.min(a.y1, a.y2) - ha, ay1 = Math.max(a.y1, a.y2) + ha;
      if (segmentHitsRect(b.x1, b.y1, b.x2, b.y2, { x0: ax0, x1: ax1, y0: ay0, y1: ay1 }) &&
        segmentHitsRect(a.x1, a.y1, a.x2, a.y2, { x0: Math.min(b.x1, b.x2) - hb, x1: Math.max(b.x1, b.x2) + hb, y0: Math.min(b.y1, b.y2) - hb, y1: Math.max(b.y1, b.y2) + hb })) {
        errors.push("走线互相冲突：" + (a.net || "") + " × " + (b.net || ""));
        break;
      }
    }
  }
  for (i = 0; i < vias.length; i++) {
    var v = vias[i];
    if (!v || !isFinite(v.x) || !isFinite(v.y)) { errors.push("过孔坐标非法"); continue; }
    if (!inBoard(v.x, v.y)) { errors.push("过孔出板框"); continue; }
    var vr = ((Number(v.diameter) > 0 ? Number(v.diameter) : 24) / 2) + clearance;
    for (j = 0; j < obstacles.length; j++) {
      var r2 = obstacles[j];
      if (r2.net != null && v.net != null && String(r2.net) === String(v.net)) continue;
      if (v.x >= r2.x0 - vr && v.x <= r2.x1 + vr && v.y >= r2.y0 - vr && v.y <= r2.y1 + vr) {
        errors.push("过孔压到其他网络/障碍：" + (v.net || ""));
        break;
      }
    }
  }
  return { ok: errors.length === 0, errors: errors.slice(0, 12) };
}
