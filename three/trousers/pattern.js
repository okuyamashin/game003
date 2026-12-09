// ズボンの型紙 — 骨格＋筋肉の厚みから体の周りを出し、平らな型紙を引き、縫い合わせの対応と網目を作る
// 単位 cm。型紙の座標は「表から見た」平面で、x 右、y 上、y = 0 が脇のウエスト線の高さ。
// 前パンツは表から見て +x が着る人の左（左前は +x が脇）、後ろパンツは +x が着る人の右（右後ろは +x が脇）。
// ウエストバンドは表から見て、下の辺が身頃に付く辺。x = 0 が前中心で、左脇 → 後ろ中心 → 右脇 → 前中心と回る。
// 網目と三角分割は Tシャツと同じもの（pattern-core = three/tshirt/pattern.js）を使う。Three.js に依存しない。
import { polyLen, resample, area, mesh as meshCore } from 'pattern-core';
export { polyLen, resample };

export const DEFAULTS = {
  muscle: 1,      // 筋肉・脂肪の厚み（倍率）。体の周りが変わり、型紙も引き直される
  easeW: 2,       // ウエストのゆとり
  easeH: 8,       // ヒップのゆとり
  easeT: 6,       // わたり（太もも）の最小のゆとり。足りなければ股の出を広げる
  easeK: 10,      // ひざのゆとり
  hem: 44,        // 裾周り（できあがり、前後左右で一周）
  waistH: 101,    // 脇のウエスト線の高さ（床から）。腸骨稜の頂点（103）より少し下
  rise: 22,       // 股上（脇のウエスト線から股の線まで）
  length: 98,     // パンツ丈（脇のウエスト線から裾まで）
  frontDrop: 2,   // 前中心の下がり（脇のウエスト線より）
  backRise: 3,    // 後ろ中心の上がり（脇のウエスト線より）
  seat: 3.5,      // 後ろ中心の傾き（ヒップ線からウエストまでに脇へ寄る量）
  dart: 2,        // 後ろダーツの幅
  dartLen: 10,    // 後ろダーツの長さ
  band: 4,        // ウエストバンドの幅
  spacing: 2.5,   // 布の計算点の間隔
};

/* ---------- 体：骨格の断面＋筋肉・脂肪 ---------- */
// 骨格（three/fullbody/body.js）を自然に立たせて測った高さ
export const SKEL = {
  crestTop: 103.2,  // 腸骨稜のいちばん高いところ（脇）
  ringCF: 96.4,     // 腰のハンガーの輪の前中心（恥骨の上）
  ringCB: 97.9,     // 腰のハンガーの輪の後ろ中心（仙骨の上）
  crotch: 81,       // 股（恥骨の下＋軟部）
  knee: 48, ankle: 8,
};
// 高さごとの断面。骨（＋内臓）の楕円の半径 a（横）、b（前後）と、厚み1倍のときの肉の厚み（横、前、後ろ）
const LEVELS = {
  waist: { y: 103, a: 14.4, b: 10, side: 1.0, front: 1.5, back: 1.0, name: 'ウエスト（腸骨稜の高さ）' },
  hip:   { y: 86,  a: 15.5, b: 8,  side: 2.0, front: 2.5, back: 6.5, name: 'ヒップ（大転子・お尻）' },
  thigh: { y: 79,  a: 5,    b: 5,   side: 4,   front: 4,   back: 4, name: '太もも（股の下）' },
  knee:  { y: 48,  a: 4.5,  b: 4.5, side: 1.3, front: 1.3, back: 1.3, name: 'ひざ' },
  calf:  { y: 36,  a: 3.2,  b: 2.6, side: 3.2, front: 2.4, back: 4.0, name: 'ふくらはぎ' },
  ankle: { y: 10,  a: 3.6,  b: 2.6, side: .6,  front: .6,  back: .6,  name: '足首' },
};
const ellPerim = (a, b) => Math.PI * (3 * (a + b) - Math.sqrt((3 * a + b) * (a + 3 * b)));
// 断面の楕円（中心の前後のずれ dz も返す：お尻やふくらはぎは後ろに厚い）
export function section(k, muscle) {
  const L = LEVELS[k], a = L.a + L.side * muscle, f = L.b + L.front * muscle, bk = L.b + L.back * muscle;
  return { y: L.y, a, b: (f + bk) / 2, dz: (f - bk) / 2, name: L.name };
}
export function bodyGirths(muscle) {
  const out = {};
  for (const k in LEVELS) { const s = section(k, muscle); out[k] = { ...s, girth: ellPerim(s.a, s.b) }; }
  return out;
}

/* ---------- 曲線 ---------- */
const lerp = (a, b, t) => a + (b - a) * t;
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const cubic = (p0, p1, p2, p3, n = 48) => {
  const out = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n, u = 1 - t;
    out.push([u * u * u * p0[0] + 3 * u * u * t * p1[0] + 3 * u * t * t * p2[0] + t * t * t * p3[0],
              u * u * u * p0[1] + 3 * u * u * t * p1[1] + 3 * u * t * t * p2[1] + t * t * t * p3[1]]);
  }
  return out;
};
const line = (a, b) => [a, b];
const join = (...ps) => ps.reduce((o, p) => o.concat(o.length ? p.slice(1) : p), []);
const mirX = p => p.map(([x, y]) => [-x, y]);
const rev = p => p.slice().reverse();
const bisect = (f, lo, hi) => { // f は単調増加。f(x) = 0 の x
  for (let i = 0; i < 60; i++) { const m = (lo + hi) / 2; if (f(m) < 0) lo = m; else hi = m; }
  return (lo + hi) / 2;
};

/* ---------- 製図 ---------- */
// 前パンツ（左前の向き：+x が脇、−x が股）。折り目線（布目）が x = 0。
function frontPanel(m, g, Y, X) {
  const H = g.hip.girth + m.easeH, W = g.waist.girth + m.easeW, K = g.knee.girth + m.easeK;
  const fH = H / 4 - 1, fE = H / 16 + X.f, fK = K / 2 - 1, fM = m.hem / 2 - 1;
  const xs = (fH + fE) / 2, xf = -xs, xcf = xf + fE;
  const CFW = [xcf + 1, -m.frontDrop], CFH = [xcf, Y.hip], FORK = [xf, Y.crotch];
  const SW = [CFW[0] + Math.sqrt(Math.max(1, (W / 4) ** 2 - m.frontDrop ** 2)), 0];
  const HIP = [xs, Y.hip], KO = [fK / 2, Y.knee], KI = [-fK / 2, Y.knee], MO = [fM / 2, Y.hem], MI = [-fM / 2, Y.hem];
  const outseam = join(cubic(SW, [lerp(SW[0], xs, .45), Y.hip * .3], [xs, Y.hip * .7], HIP),
                       cubic(HIP, [xs, lerp(Y.hip, Y.knee, .45)], [KO[0], lerp(Y.hip, Y.knee, .8)], KO), line(KO, MO));
  const inseam = join(cubic(FORK, [lerp(xf, KI[0], .55), lerp(Y.crotch, Y.knee, .25)], [KI[0], lerp(Y.crotch, Y.knee, .7)], KI), line(KI, MI));
  const crotch = join(line(CFW, CFH), cubic(CFH, [xcf, lerp(Y.hip, Y.crotch, .6)], [xf + fE * .55, Y.crotch], FORK));
  return { A: outseam, B: inseam, C: crotch, W: line(CFW, SW), hem: line(MO, MI), pts: { CFW, CFH, FORK, SW, HIP, KO, KI, MO, MI },
           w: { hip: fH, ext: fE, knee: fK, hem: fM, thigh: fH + fE } };
}
// 後ろパンツ（右後ろの向き：+x が脇、−x が股）。股の深さと脇のウエストの高さは、前と縫い目の長さがそろうように解く。
function backPanel(m, g, Y, F, X) {
  const H = g.hip.girth + m.easeH, W = g.waist.girth + m.easeW, K = g.knee.girth + m.easeK;
  const bH = H / 4 + 1, bE = H / 8 + X.b, bK = K / 2 + 1, bM = m.hem / 2 + 1;
  const xs = (bH + bE) / 2, xf = -xs, xcb = xf + bE;
  const CBH = [xcb, Y.hip], CBW = [xcb + m.seat, m.backRise];
  const down = [CBH[0] - CBW[0], CBH[1] - CBW[1]], dl = Math.hypot(...down); down[0] /= dl; down[1] /= dl;
  const HIP = [xs, Y.hip], KO = [bK / 2, Y.knee], KI = [-bK / 2, Y.knee], MO = [bM / 2, Y.hem], MI = [-bM / 2, Y.hem];
  const inseamOf = drop => { const FK = [xf, Y.crotch - drop];
    return join(cubic(FK, [lerp(xf, KI[0], .5), lerp(FK[1], Y.knee, .25)], [KI[0], lerp(FK[1], Y.knee, .7)], KI), line(KI, MI)); };
  const drop = bisect(d => polyLen(F.B) - polyLen(inseamOf(d)), -3, 6);   // 後ろの股下を前と同じ長さに
  const FORK = [xf, Y.crotch - drop], inseam = inseamOf(drop);
  const bW = W / 4 + m.dart;
  const sideOf = ys => { const SW = [CBW[0] + Math.sqrt(Math.max(1, bW ** 2 - (ys - CBW[1]) ** 2)), ys];
    return join(cubic(SW, [lerp(SW[0], xs, .5), lerp(ys, Y.hip, .35)], [xs, lerp(ys, Y.hip, .7)], HIP),
                cubic(HIP, [xs, lerp(Y.hip, Y.knee, .45)], [KO[0], lerp(Y.hip, Y.knee, .8)], KO), line(KO, MO)); };
  const ys = bisect(y => polyLen(sideOf(y)) - polyLen(F.A), -6, 6);       // 後ろの脇線を前と同じ長さに
  const outseam = sideOf(ys), SW = outseam[0];
  const k = Math.abs(Y.hip - FORK[1]) * .5;
  const crotch = join(line(CBW, CBH), cubic(CBH, [CBH[0] + down[0] * k, CBH[1] + down[1] * k], [xf + bE * .45, FORK[1]], FORK));
  // ダーツ：ウエスト線の中ほどに、線と直角に下へ
  const u = [SW[0] - CBW[0], SW[1] - CBW[1]], ul = Math.hypot(...u); u[0] /= ul; u[1] /= ul;
  const nrm = [u[1], -u[0]];                                               // ウエスト線から下（内側）へ
  const mid = [lerp(CBW[0], SW[0], .5), lerp(CBW[1], SW[1], .5)];
  const D1 = [mid[0] - u[0] * m.dart / 2, mid[1] - u[1] * m.dart / 2], D2 = [mid[0] + u[0] * m.dart / 2, mid[1] + u[1] * m.dart / 2];
  const DP = [mid[0] + nrm[0] * m.dartLen, mid[1] + nrm[1] * m.dartLen];
  return { A: outseam, B: inseam, C: crotch, W1: line(CBW, D1), W2: line(D2, SW), E1: line(D1, DP), E2: line(D2, DP), hem: line(MO, MI),
           pts: { CBW, CBH, FORK, SW, HIP, KO, KI, MO, MI, DP, D1, D2 }, drop, sideY: ys,
           w: { hip: bH, ext: bE, knee: bK, hem: bM, thigh: bH + bE, waist: dist(CBW, SW) - m.dart } };
}

export function draft(input = {}) {
  const m = { ...DEFAULTS, ...input };
  const g = bodyGirths(m.muscle);
  // 体の周りを外から渡せる（肉のパーツで測った値など）。渡さなければ骨格＋筋肉の厚みから
  if (input.girths) for (const k in input.girths) if (g[k] && input.girths[k]) g[k] = { ...g[k], girth: input.girths[k] };
  const Y = { hip: -m.rise * .68, crotch: -m.rise, knee: -(m.waistH - 52), hem: -m.length };
  // わたり：前後の幅（ヒップ＋股の出）が太もも＋ゆとりに足りなければ、股の出を前4：後ろ6で広げる
  const H = g.hip.girth + m.easeH, short = Math.max(0, g.thigh.girth + m.easeT - (H / 2 + H / 16 + H / 8));
  const X = { f: short * .4, b: short * .6, short };
  const F = frontPanel(m, g, Y, X), B = backPanel(m, g, Y, F, X);

  const E = {};
  const edge = (id, piece, pts, kind) => (E[id] = { id, piece, pts, kind });
  // 前：左前はそのまま、右前は鏡像。向きは A 脇線 ウエスト→裾、B 股下 股→裾、C 前股ぐり ウエスト→股
  for (const [s, mx] of [['L', p => p], ['R', mirX]]) {
    const pc = 'front' + s, p = 'F' + s;
    edge(p + '.A', pc, mx(F.A), 'A'); edge(p + '.B', pc, mx(F.B), 'B'); edge(p + '.C', pc, mx(F.C), 'C');
    edge(p + '.W', pc, mx(F.W), 'W'); edge(p + '.hem', pc, mx(F.hem), 'open');
  }
  // 後ろ：右後ろはそのまま、左後ろは鏡像
  for (const [s, mx] of [['R', p => p], ['L', mirX]]) {
    const pc = 'back' + s, p = 'B' + s;
    edge(p + '.A', pc, mx(B.A), 'A'); edge(p + '.B', pc, mx(B.B), 'B'); edge(p + '.C', pc, mx(B.C), "C'");
    edge(p + '.W1', pc, mx(B.W1), 'W'); edge(p + '.W2', pc, mx(B.W2), 'W');
    edge(p + '.E1', pc, mx(B.E1), 'E'); edge(p + '.E2', pc, mx(B.E2), 'E'); edge(p + '.hem', pc, mx(B.hem), 'open');
  }
  // ウエストバンド：前中心から左脇 → 後ろ中心 → 右脇 → 前中心。身頃のウエストの辺と同じ長さに区切る
  const order = [['FL.W', 1], ['BL.W2', -1], ['BL.W1', -1], ['BR.W1', 1], ['BR.W2', 1], ['FR.W', -1]]; // 1: 身頃の辺と同じ向き
  let x = 0; const marks = [0];
  order.forEach(([id, dir], i) => {
    const L = polyLen(E[id].pts), a = [x, 0], b = [x + L, 0];
    edge('WB.w' + i, 'band', dir > 0 ? [a, b] : [b, a], 'W'); x += L; marks.push(x);
  });
  const total = x;
  edge('WB.endL', 'band', [[0, 0], [0, m.band]], 'F'); edge('WB.endR', 'band', [[total, 0], [total, m.band]], 'F');
  edge('WB.top', 'band', [[total, m.band], [0, m.band]], 'open');

  const seams = [];
  for (const s of ['L', 'R']) {
    seams.push({ id: 'A.' + s, a: `F${s}.A`, b: `B${s}.A` });
    seams.push({ id: 'B.' + s, a: `F${s}.B`, b: `B${s}.B` });
    seams.push({ id: 'E.' + s, a: `B${s}.E1`, b: `B${s}.E2` });
  }
  seams.push({ id: 'C', a: 'FL.C', b: 'FR.C' }, { id: "C'", a: 'BL.C', b: 'BR.C' });
  order.forEach(([id], i) => seams.push({ id: 'W.' + i, a: id, b: 'WB.w' + i }));
  seams.push({ id: 'F', a: 'WB.endL', b: 'WB.endR' });

  const ringOf = ids => autoRing(ids, E);
  const pieces = {
    frontR: { name: '右前', ring: ringOf(['FR.W', 'FR.A', 'FR.hem', 'FR.B', 'FR.C']) },
    frontL: { name: '左前', ring: ringOf(['FL.W', 'FL.A', 'FL.hem', 'FL.B', 'FL.C']) },
    backL: { name: '左後ろ', ring: ringOf(['BL.W1', 'BL.E1', 'BL.E2', 'BL.W2', 'BL.A', 'BL.hem', 'BL.B', 'BL.C']) },
    backR: { name: '右後ろ', ring: ringOf(['BR.W1', 'BR.E1', 'BR.E2', 'BR.W2', 'BR.A', 'BR.hem', 'BR.B', 'BR.C']) },
    band: { name: 'ウエストバンド', ring: ringOf(['WB.w0', 'WB.w1', 'WB.w2', 'WB.w3', 'WB.w4', 'WB.w5', 'WB.endR', 'WB.top', 'WB.endL']) },
  };
  for (const k in pieces) {
    if (area(ringPoints(pieces[k], E)) < 0) pieces[k].ring = pieces[k].ring.slice().reverse().map(([e, r]) => [e, !r]);
    pieces[k].outline = ringPoints(pieces[k], E);
  }

  // ピン：ウエストバンドの下の辺を、腰のハンガー（腸骨稜の頂点と仙骨）に留める
  const pins = [
    { piece: 'band', at: [marks[1], 0], bone: 'crestL', label: '左脇 → 左の腸骨稜の頂点' },
    { piece: 'band', at: [marks[3], 0], bone: 'sacrum', label: '後ろ中心 → 仙骨の上' },
    { piece: 'band', at: [marks[5], 0], bone: 'crestR', label: '右脇 → 右の腸骨稜の頂点' },
  ];

  const lens = {
    waistBody: g.waist.girth, hipBody: g.hip.girth, thighBody: g.thigh.girth, kneeBody: g.knee.girth, ankleBody: g.ankle.girth,
    waistFinished: total, hipFinished: 2 * (F.w.hip + B.w.hip), thighFinished: F.w.thigh + B.w.thigh,
    kneeFinished: F.w.knee + B.w.knee, hemFinished: F.w.hem + B.w.hem,
    frontRise: polyLen(F.C), backRise: polyLen(B.C), crotchTotal: 2 * (polyLen(F.C) + polyLen(B.C)) / 2,
    inseam: polyLen(F.B), outseam: polyLen(F.A), backForkDrop: B.drop, backSideY: B.sideY, extWiden: X.short,
  };
  return { m, g, Y, F, B, edges: E, seams, pieces, pins, lens, band: { total, marks } };
}

// 辺の端点のつながりから、外周の順と向きを決める
function autoRing(ids, E) {
  const ring = [], near = (a, b) => dist(a, b) < 1e-6;
  let end = null;
  ids.forEach((id, i) => {
    const p = E[id].pts;
    if (i === 0) { const nx = E[ids[1]].pts, r = !(near(p.at(-1), nx[0]) || near(p.at(-1), nx.at(-1))); ring.push([id, r]); end = r ? p[0] : p.at(-1); return; }
    if (near(p[0], end)) { ring.push([id, false]); end = p.at(-1); }
    else if (near(p.at(-1), end)) { ring.push([id, true]); end = p[0]; }
    else throw new Error('辺がつながらない: ' + id);
  });
  return ring;
}
function ringPoints(pc, E) {
  const out = [];
  for (const [id, r] of pc.ring) { const p = r ? rev(E[id].pts) : E[id].pts; out.push(...(out.length ? p.slice(1) : p)); }
  out.pop();
  return out;
}

// 網目。ズボンは縫うと、ウエストバンドの上・裾2つの3つの穴が開いた一枚の布（V−E+F = 2 − 3 = −1）
export function mesh(P) {
  const M = meshCore(P), c = M.check;
  c.expectHoles = 3; c.ok = c.chi === 2 - c.holes && c.holes === 3 && c.nonManifold === 0;
  return M;
}

export function toJSON(P) {
  const r = v => Math.round(v * 100) / 100, rp = p => p.map(([x, y]) => [r(x), r(y)]);
  return {
    units: 'cm', coords: '型紙ごとに表から見た平面。x 右、y 上、y=0 が脇のウエスト線の高さ（ウエストバンドは下の辺が y=0）',
    measurements: P.m,
    body: Object.fromEntries(Object.entries(P.g).map(([k, v]) => [k, { name: v.name, height: v.y, girth: r(v.girth) }])),
    pieces: Object.fromEntries(Object.entries(P.pieces).map(([k, pc]) => [k, { name: pc.name, edges: pc.ring.map(([id, rv]) => ({ id, reversed: rv })), outline: rp(pc.outline) }])),
    edges: Object.fromEntries(Object.entries(P.edges).map(([k, e]) => [k, { piece: e.piece, seam: e.kind, length: r(polyLen(e.pts)), points: rp(e.pts.length > 20 ? resample(e.pts, 20) : e.pts) }])),
    seams: P.seams,
    pins: P.pins.map(p => ({ ...p, at: rp([p.at])[0] })),
    lengths: Object.fromEntries(Object.entries(P.lens).map(([k, v]) => [k, r(v)])),
  };
}
