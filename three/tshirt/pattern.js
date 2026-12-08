// Tシャツの型紙 — 寸法から平らな型紙を引き、縫い合わせの対応と三角形の網目を作る
// 単位 cm。型紙の座標は「表から見た」平面で、x 右、y 上、y = 0 が頸側点（SNP）の高さ。
// 前身頃は表から見て +x が着る人の左、後身頃は +x が着る人の右。
// 袖は表から見て、左袖は −x 側が前（C）、右袖は +x 側が前。
// Three.js に依存しない。ブラウザでも node でも動く。

export const DEFAULTS = {
  chest: 92,      // 体の胸囲
  ease: 12,       // 胸囲のゆとり（できあがり 104）
  length: 66,     // 着丈（頸側点から裾）
  neckW: 7.5,     // 衿ぐり幅の半分（頸側点の x）
  neckF: 8.5,     // 前衿ぐりの深さ
  neckB: 2.5,     // 後ろ衿ぐりの深さ
  shoulderW: 19,  // 肩幅の半分（肩先点の x）
  shoulderD: 4.5, // 肩の下がり（頸側点から肩先点まで）
  armhole: 22,    // 袖ぐりの深さ（頸側点の高さから脇まで）
  capH: 8,        // 袖山の高さ
  capEase: 0,     // 袖山のいせ（ニットは 0）
  sleeve: 20,     // 袖丈（袖山の頂点から袖口）
  taper: 2,       // 袖口の細り（片側）
  hemFlare: 0,    // 裾の広がり（片側）
  spacing: 2,     // 布の計算点の間隔
};

/* ---------- 曲線 ---------- */
const lerp2 = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const cubic = (p0, p1, p2, p3, n = 64) => {
  const out = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n, u = 1 - t;
    out.push([u * u * u * p0[0] + 3 * u * u * t * p1[0] + 3 * u * t * t * p2[0] + t * t * t * p3[0],
              u * u * u * p0[1] + 3 * u * u * t * p1[1] + 3 * u * t * t * p2[1] + t * t * t * p3[1]]);
  }
  return out;
};
const line = (a, b) => [a, b];
export const polyLen = p => { let L = 0; for (let i = 1; i < p.length; i++) L += dist(p[i - 1], p[i]); return L; };
// 弧長で n 区間に等分（n+1 点）
export function resample(p, n) {
  const cum = [0]; for (let i = 1; i < p.length; i++) cum.push(cum[i - 1] + dist(p[i - 1], p[i]));
  const L = cum[cum.length - 1], out = []; let j = 1;
  for (let k = 0; k <= n; k++) {
    const s = L * k / n;
    while (j < p.length - 1 && cum[j] < s) j++;
    const t = (s - cum[j - 1]) / ((cum[j] - cum[j - 1]) || 1);
    out.push(lerp2(p[j - 1], p[j], Math.min(1, Math.max(0, t))));
  }
  return out;
}
const mirX = p => p.map(([x, y]) => [-x, y]);
const rev = p => p.slice().reverse();

/* ---------- 製図 ---------- */
// 身頃の片側（+x）。返す辺はすべて「縫い合わせの向き」：衿 CN→SNP、肩 SNP→SP、袖ぐり SP→脇、脇 脇→裾。
function bodyHalf(m, front) {
  const cw = (m.chest + m.ease) / 4, nd = front ? m.neckF : m.neckB;
  const sw = m.shoulderW + (front ? 0 : .3), sd = m.shoulderD;
  const CN = [0, -nd], SNP = [m.neckW, 0], SP = [sw, -sd], UA = [cw, -m.armhole], HM = [cw + m.hemFlare, -m.length];
  const neck = front ? cubic(CN, [m.neckW * .55, -nd], [m.neckW, -nd * .5], SNP)
                     : cubic(CN, [m.neckW * .6, -nd], [m.neckW * .95, -nd * .4], SNP);
  // 前は袖ぐりを深くえぐる（腕が前へ動くため）、後ろは浅く
  const sc = front ? 1.3 : .6, tail = front ? 4.6 : 3.6;
  const arm = cubic(SP, [sw - sc, -sd - (m.armhole - sd) * .42], [cw - tail, -m.armhole], UA);
  return { CN, SNP, SP, UA, HM, neck, shoulder: line(SNP, SP), arm, side: line(UA, HM) };
}

// 袖山の片側の曲線（頂点 → 脇）。幅 w を変えて長さを目標に合わせる。
const capCurve = (w, h, s) => cubic([0, 0], [s * w * .42, 0], [s * w * .62, -h], [s * w, -h]);
function solveCap(target, h, s) {
  let lo = .5, hi = 60;
  for (let i = 0; i < 60; i++) { const mid = (lo + hi) / 2; if (polyLen(capCurve(mid, h, s)) < target) lo = mid; else hi = mid; }
  return (lo + hi) / 2;
}

export function draft(input = {}) {
  const m = { ...DEFAULTS, ...input };
  const F = bodyHalf(m, true), B = bodyHalf(m, false);
  const lenCF = polyLen(F.arm), lenCB = polyLen(B.arm);
  const wf = solveCap(lenCF + m.capEase / 2, m.capH, -1), wb = solveCap(lenCB + m.capEase / 2, m.capH, 1);
  const capF = capCurve(wf, m.capH, -1), capB = capCurve(wb, m.capH, 1);
  const cuffF = [-(wf - m.taper), -m.sleeve], cuffB = [wb - m.taper, -m.sleeve];
  const S = { capF, capB, UAf: [-wf, -m.capH], UAb: [wb, -m.capH], cuffF, cuffB, underF: line([-wf, -m.capH], cuffF), underB: line([wb, -m.capH], cuffB) };

  // 辺。pts は縫い合わせの向き、side は着る人の左右。
  const E = {};
  const edge = (id, piece, pts, kind) => (E[id] = { id, piece, pts, kind });
  // 前身頃：+x が左
  edge('F.neck', 'front', [...rev(mirX(F.neck)), ...F.neck.slice(1)], 'open'); // 右の頸側点 → 前中心 → 左の頸側点
  edge('F.A.L', 'front', F.shoulder, 'A'); edge('F.A.R', 'front', mirX(F.shoulder), 'A');
  edge('F.C.L', 'front', F.arm, 'C'); edge('F.C.R', 'front', mirX(F.arm), 'C');
  edge('F.B.L', 'front', F.side, 'B'); edge('F.B.R', 'front', mirX(F.side), 'B');
  edge('F.hem', 'front', [[F.HM[0], F.HM[1]], [-F.HM[0], F.HM[1]]], 'open');
  // 後身頃：+x が右
  edge('K.neck', 'back', [...rev(mirX(B.neck)), ...B.neck.slice(1)], 'open');
  edge('K.A.R', 'back', B.shoulder, 'A'); edge('K.A.L', 'back', mirX(B.shoulder), 'A');
  edge('K.C.R', 'back', B.arm, "C'"); edge('K.C.L', 'back', mirX(B.arm), "C'");
  edge('K.B.R', 'back', B.side, 'B'); edge('K.B.L', 'back', mirX(B.side), 'B');
  edge('K.hem', 'back', [[B.HM[0], B.HM[1]], [-B.HM[0], B.HM[1]]], 'open');
  // 袖：左袖は −x が前、右袖はその鏡像
  for (const [side, mx] of [['L', p => p], ['R', mirX]]) {
    const pc = 'sleeve' + side;
    edge(`S${side}.C`, pc, mx(capF), 'C'); edge(`S${side}.C'`, pc, mx(capB), "C'");
    edge(`S${side}.D.f`, pc, mx(S.underF), 'D'); edge(`S${side}.D.b`, pc, mx(S.underB), 'D');
    edge(`S${side}.hem`, pc, mx(line(cuffF, cuffB)), 'open');
  }

  // 縫い合わせ（同じ記号の辺どうし、向きをそろえて点を一対一に）
  const seams = [];
  for (const s of ['L', 'R']) {
    seams.push({ id: 'A.' + s, a: `F.A.${s}`, b: `K.A.${s}` });
    seams.push({ id: 'B.' + s, a: `F.B.${s}`, b: `K.B.${s}` });
    seams.push({ id: 'C.' + s, a: `F.C.${s}`, b: `S${s}.C` });
    seams.push({ id: "C'." + s, a: `K.C.${s}`, b: `S${s}.C'` });
    seams.push({ id: 'D.' + s, a: `S${s}.D.f`, b: `S${s}.D.b` });
  }

  // 型紙の外周（反時計回り、表から見て）。[辺, 逆向きか]
  const R = true, N = false;
  const pieces = {
    front: { name: '前身頃', ring: [['F.hem', R], ['F.B.L', R], ['F.C.L', R], ['F.A.L', R], ['F.neck', R], ['F.A.R', N], ['F.C.R', N], ['F.B.R', N]] },
    back: { name: '後身頃', ring: [['K.hem', R], ['K.B.R', R], ['K.C.R', R], ['K.A.R', R], ['K.neck', R], ['K.A.L', N], ['K.C.L', N], ['K.B.L', N]] },
    sleeveL: { name: '左袖', ring: [['SL.hem', N], ['SL.D.b', R], ["SL.C'", R], ['SL.C', N], ['SL.D.f', N]] },
    sleeveR: { name: '右袖', ring: [['SR.hem', R], ['SR.D.f', R], ['SR.C', R], ["SR.C'", N], ['SR.D.b', N]] },
  };
  // 外周の向きをそろえる（面積が正＝反時計回り）
  for (const k in pieces) {
    const poly = ringPoints(pieces[k], E);
    if (area(poly) < 0) pieces[k].ring = pieces[k].ring.slice().reverse().map(([e, r]) => [e, !r]);
    pieces[k].outline = ringPoints(pieces[k], E);
  }

  // ピン（骨の吊り点に留める点）
  const pins = [
    { piece: 'front', at: [0, -m.neckF], bone: 'FNP', label: '前衿ぐりの中心' },
    { piece: 'back', at: [0, -m.neckB], bone: 'BNP', label: '後ろ衿ぐりの中心' },
    { piece: 'front', at: [m.neckW, 0], bone: 'SNPl', label: '左の頸側点' },
    { piece: 'front', at: [-m.neckW, 0], bone: 'SNPr', label: '右の頸側点' },
    { piece: 'front', at: [m.shoulderW, -m.shoulderD], bone: 'SPl', label: '左の肩先点' },
    { piece: 'front', at: [-m.shoulderW, -m.shoulderD], bone: 'SPr', label: '右の肩先点' },
  ];

  const lens = { chestFinished: m.chest + m.ease, frontArmhole: lenCF, backArmhole: lenCB, capFront: polyLen(capF), capBack: polyLen(capB),
    sleeveWidth: wf + wb, sleeveOpening: wf + wb - 2 * m.taper, neckline: 2 * (polyLen(F.neck) + polyLen(B.neck)), shoulderSeam: polyLen(F.shoulder),
    shoulderWidth: 2 * m.shoulderW, hem: 2 * 2 * (F.HM[0]) };
  return { m, edges: E, seams, pieces, pins, lens };
}

function ringPoints(pc, E) {
  const out = [];
  for (const [id, r] of pc.ring) { const p = r ? rev(E[id].pts) : E[id].pts; out.push(...(out.length ? p.slice(1) : p)); }
  out.pop(); // 最後の点は最初の点と同じ
  return out;
}
export const area = p => { let a = 0; for (let i = 0; i < p.length; i++) { const q = p[(i + 1) % p.length]; a += p[i][0] * q[1] - q[0] * p[i][1]; } return a / 2; };
export function inside(pt, poly) {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if ((yi > pt[1]) !== (yj > pt[1]) && pt[0] < (xj - xi) * (pt[1] - yi) / (yj - yi) + xi) c = !c;
  }
  return c;
}
const segDist = (p, a, b) => {
  const dx = b[0] - a[0], dy = b[1] - a[1], L = dx * dx + dy * dy || 1;
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L));
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
};

/* ---------- 網目 ---------- */
// 縫い合わせる辺は相手と同じ点数で区切る。各型紙を三角形に分け、縫い目の点の対応を返す。
export function mesh(P) {
  const h = P.m.spacing, segs = {};
  for (const id in P.edges) segs[id] = Math.max(1, Math.round(polyLen(P.edges[id].pts) / h));
  for (const s of P.seams) { const n = Math.max(segs[s.a], segs[s.b]); segs[s.a] = segs[s.b] = n; }

  const out = { pieces: {}, seams: [] };
  for (const k in P.pieces) {
    const pc = P.pieces[k], verts = [], edgeIdx = {};
    for (const [id, r] of pc.ring) {
      const pts = resample(P.edges[id].pts, segs[id]);         // 縫い合わせの向き
      const idx = pts.map(() => -1);
      const order = r ? pts.map((_, i) => pts.length - 1 - i) : pts.map((_, i) => i);
      order.forEach((i, j) => {
        if (j === 0 && verts.length) { idx[i] = verts.length - 1; return; } // 前の辺の終点と共有
        idx[i] = verts.length; verts.push(pts[i]);
      });
      edgeIdx[id] = idx;
    }
    // 最後の点は最初の点と同じ
    const last = verts.length - 1, first = 0;
    verts.pop();
    for (const id in edgeIdx) edgeIdx[id] = edgeIdx[id].map(i => (i === last ? first : i));
    const nb = verts.length, ring = verts.slice();
    // 内部の点：正三角形の格子
    const xs = ring.map(p => p[0]), ys = ring.map(p => p[1]);
    const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys), dy = h * Math.sqrt(3) / 2;
    for (let j = 0, y = y0 + dy / 2; y < y1; y += dy, j++)
      for (let x = x0 + (j % 2 ? h / 2 : 0); x < x1; x += h) {
        const p = [x, y];
        if (!inside(p, ring)) continue;
        let dmin = Infinity; for (let i = 0; i < nb; i++) dmin = Math.min(dmin, segDist(p, ring[i], ring[(i + 1) % nb]));
        if (dmin > h * .55) verts.push(p);
      }
    const tris = delaunay(verts).filter(([a, b, c]) => {
      const g = [(verts[a][0] + verts[b][0] + verts[c][0]) / 3, (verts[a][1] + verts[b][1] + verts[c][1]) / 3];
      if (!inside(g, ring)) return false;
      // 外周の点だけでできた三角形は、辺の中点も内側か確かめる
      for (const [u, v] of [[a, b], [b, c], [c, a]]) if (u < nb && v < nb && !((u + 1) % nb === v || (v + 1) % nb === u)) {
        if (!inside(lerp2(verts[u], verts[v], .5), ring)) return false;
      }
      return true;
    }).map(t => (area([verts[t[0]], verts[t[1]], verts[t[2]]]) < 0 ? [t[0], t[2], t[1]] : t));
    out.pieces[k] = { verts, tris, nb, edgeIdx };
  }
  for (const s of P.seams) {
    const pa = P.edges[s.a].piece, pb = P.edges[s.b].piece;
    const ia = out.pieces[pa].edgeIdx[s.a], ib = out.pieces[pb].edgeIdx[s.b];
    out.seams.push({ id: s.id, a: s.a, b: s.b, pa, pb, pairs: ia.map((v, i) => [v, ib[i]]) });
  }
  out.check = sewCheck(out);
  return out;
}

// Bowyer–Watson（点数は型紙一枚で千数百なので素直な実装で足りる）
function delaunay(pts) {
  const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
  const mx = Math.min(...xs), Mx = Math.max(...xs), my = Math.min(...ys), My = Math.max(...ys), d = Math.max(Mx - mx, My - my) * 20;
  const cx = (mx + Mx) / 2, cy = (my + My) / 2, n = pts.length;
  const P = pts.concat([[cx - d, cy - d], [cx + d, cy - d], [cx, cy + d]]);
  const circ = (a, b, c) => {
    const [ax, ay] = P[a], [bx, by] = P[b], [qx, qy] = P[c], D = 2 * (ax * (by - qy) + bx * (qy - ay) + qx * (ay - by));
    const ux = ((ax * ax + ay * ay) * (by - qy) + (bx * bx + by * by) * (qy - ay) + (qx * qx + qy * qy) * (ay - by)) / D;
    const uy = ((ax * ax + ay * ay) * (qx - bx) + (bx * bx + by * by) * (ax - qx) + (qx * qx + qy * qy) * (bx - ax)) / D;
    return [ux, uy, (ax - ux) ** 2 + (ay - uy) ** 2];
  };
  let T = [[n, n + 1, n + 2, ...circ(n, n + 1, n + 2)]];
  for (let i = 0; i < n; i++) {
    const [px, py] = P[i], bad = [], keep = [];
    for (const t of T) ((px - t[3]) ** 2 + (py - t[4]) ** 2 < t[5] * (1 - 1e-12) ? bad : keep).push(t);
    const cnt = new Map();
    for (const t of bad) for (const [u, v] of [[t[0], t[1]], [t[1], t[2]], [t[2], t[0]]]) {
      const key = u < v ? u + ',' + v : v + ',' + u; cnt.set(key, (cnt.get(key) || 0) + 1);
    }
    for (const t of bad) for (const [u, v] of [[t[0], t[1]], [t[1], t[2]], [t[2], t[0]]]) {
      const key = u < v ? u + ',' + v : v + ',' + u;
      if (cnt.get(key) === 1) keep.push([u, v, i, ...circ(u, v, i)]);
    }
    T = keep;
  }
  return T.filter(t => t[0] < n && t[1] < n && t[2] < n).map(t => [t[0], t[1], t[2]]);
}

// 縫い合わせたあとの形を数える。首・裾・袖口2つの穴が開いた一枚の袋なら V−E+F = 2 − 4 = −2。
function sewCheck(M) {
  const base = {}; let n = 0;
  for (const k in M.pieces) { base[k] = n; n += M.pieces[k].verts.length; }
  const par = Array.from({ length: n }, (_, i) => i), find = i => (par[i] === i ? i : (par[i] = find(par[i])));
  for (const s of M.seams) for (const [a, b] of s.pairs) par[find(base[s.pa] + a)] = find(base[s.pb] + b);
  const V = new Set(), E = new Map(); let F = 0;
  for (const k in M.pieces) for (const t of M.pieces[k].tris) {
    F++;
    const ids = t.map(i => find(base[k] + i)); ids.forEach(i => V.add(i));
    for (const [u, v] of [[ids[0], ids[1]], [ids[1], ids[2]], [ids[2], ids[0]]]) { const key = u < v ? u + ',' + v : v + ',' + u; E.set(key, (E.get(key) || 0) + 1); }
  }
  // 布の縁（三角形が一つだけの辺）をつないで輪を数える
  const adj = new Map(); let bad = 0;
  for (const [key, c] of E) {
    if (c > 2) bad++;
    if (c !== 1) continue;
    const [u, v] = key.split(',').map(Number);
    (adj.get(u) || adj.set(u, []).get(u)).push(v); (adj.get(v) || adj.set(v, []).get(v)).push(u);
  }
  const seen = new Set(); let loops = 0;
  for (const s of adj.keys()) {
    if (seen.has(s)) continue; loops++;
    const st = [s]; while (st.length) { const u = st.pop(); if (seen.has(u)) continue; seen.add(u); st.push(...adj.get(u)); }
  }
  return { V: V.size, E: E.size, F, chi: V.size - E.size + F, holes: loops, nonManifold: bad, ok: V.size - E.size + F === 2 - loops && loops === 4 && bad === 0 };
}

// JSON にして書き出す（網目は含めない：寸法から毎回作れる）
export function toJSON(P) {
  const r = v => Math.round(v * 100) / 100, rp = p => p.map(([x, y]) => [r(x), r(y)]);
  return {
    units: 'cm', coords: '型紙ごとに表から見た平面。x 右、y 上、y=0 が頸側点の高さ',
    measurements: P.m,
    pieces: Object.fromEntries(Object.entries(P.pieces).map(([k, pc]) => [k, { name: pc.name, edges: pc.ring.map(([id, rv]) => ({ id, reversed: rv })), outline: rp(pc.outline) }])),
    edges: Object.fromEntries(Object.entries(P.edges).map(([k, e]) => [k, { piece: e.piece, seam: e.kind, length: r(polyLen(e.pts)), points: rp(e.pts.length > 20 ? resample(e.pts, 20) : e.pts) }])),
    seams: P.seams,
    pins: P.pins.map(p => ({ ...p, at: rp([p.at])[0] })),
    lengths: Object.fromEntries(Object.entries(P.lens).map(([k, v]) => [k, r(v)])),
  };
}
