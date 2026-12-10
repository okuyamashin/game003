// 服の布の計算（PBD）— どの服もこの一つの仕組みで縫って着せる。
// 服は「型紙のデータ」だけで決まる（garments.js）：型紙の網目・縫い目・骨への留め方（anchors）・最初の巻き方（wrap）・
// 袖口の止まり（stops）・袖口のつかみ（grips）・布の性質（fabric）。この計算は、Tシャツ・ズボン・長袖の区別を知らない。
// 何枚でも同じ体（collider.js：肉のパーツ＋手・足・床）に重ねて着せられ、重ねた服どうしは押し合う（下の服も上の服に押される）。
// 単位 cm、秒。Three.js は呼ぶ側から受け取る。
//
// 1ステップ（全部の服をまとめて）：骨の動きを近くの布に移す → 重力で動かす → ピンを骨に合わせる →
//   伸び・曲げ・綱を数回解く（途中で体・布どうし・服どうしの当たり）→ 袖口のつかみ → 最後にもう一度当たり。
// 着た形（立ち姿で落ち着いた形）を骨に結び付けて少しだけ引き戻し、ひどく絡んだら置き直す（2段のリセット）。

const MARGIN = .5;   // 布と体の間（布の厚みの半分）
const THICK = 1.8;   // 同じ服の中で、となり合わない点どうしの最小距離
const LAYER = .8;    // 重ねた服の間隔（上の服は下の服の面の外へ）
const CELL = 2;      // 空間ハッシュの升目
const PULL = .02, LOST = .01;
const TETHER_EASE = 150; // 縫い始めの綱をゆるめておくステップ数
const CROSS_DELAY = 20; // 縫い始めてから服どうしを当て始めるまでのステップ // 着た形へ戻す力・置き直しの目安
export const SEW_POSE = { elev: 75, elbow: 0, pron: 0 }; // 縫う姿勢（腕を上げ肘を伸ばす）

const ss = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
function rowRange(outline, y) { // 型紙の高さ y の横の範囲
  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i < outline.length; i++) {
    const [x0, y0] = outline[i], [x1, y1] = outline[(i + 1) % outline.length];
    if ((y0 - y) * (y1 - y) > 0 || y0 === y1) continue;
    const x = x0 + (x1 - x0) * (y - y0) / (y1 - y0); lo = Math.min(lo, x); hi = Math.max(hi, x);
  }
  return lo < hi ? [lo, hi] : null;
}
// 筒の系統：同じ系統の下の服があれば、その分だけ外に巻く
const FAMILY = { torso: 'trunk', hips: 'trunk', arm: 'arm', leg: 'leg' };

/* ================================================================ */
export function createWardrobe(THREE, G, body) {
  const V3 = THREE.Vector3, v = () => new V3();
  const wp = o => o.getWorldPosition(v()), wq = o => o.getWorldQuaternion(new THREE.Quaternion());
  const bones = body.bones, NB = bones.length;
  const list = [];

  /* ---------- 骨の動き（全部の服で共通）：前のステップからの変化 D = M新 · M旧⁻¹ ---------- */
  let Mold = null; const Dm = Array.from({ length: NB }, () => new Float64Array(16)), Ms = Array.from({ length: NB }, () => new Float64Array(16));
  const m4 = new THREE.Matrix4(), m5 = new THREE.Matrix4();
  function boneDelta() {
    for (let i = 0; i < NB; i++) {
      if (Mold) { m4.copy(bones[i].matrixWorld).multiply(m5.copy(Mold[i]).invert()); Dm[i].set(m4.elements); } else Dm[i].set(m4.identity().elements);
    }
    Mold = bones.map(b => b.matrixWorld.clone());
  }

  /* ---------- 服を一枚、型紙のデータから作る ---------- */
  function make(spec) {
    const { P, M } = spec, fab = { bend: .12, tether: [1.03, 0], follow: .35, selfDelay: 0, ...spec.fabric };
    // 縫う：型紙の点を粒子にまとめる（縫い目の両側は同じ粒子）
    const keys = Object.keys(M.pieces), base = {}; let n0 = 0;
    for (const k of keys) { base[k] = n0; n0 += M.pieces[k].verts.length; }
    const par = Int32Array.from({ length: n0 }, (_, i) => i), find = i => { while (par[i] !== i) i = par[i] = par[par[i]]; return i; };
    for (const s of M.seams) for (const [a, b] of s.pairs) { const ra = find(base[s.pa] + a), rb = find(base[s.pb] + b); if (ra !== rb) par[ra] = rb; }
    const pid = new Int32Array(n0).fill(-1); let N = 0;
    for (let i = 0; i < n0; i++) { const r = find(i); if (pid[r] < 0) pid[r] = N++; pid[i] = pid[r]; }
    const P_ = (k, i) => pid[base[k] + i];
    const edgeParticles = id => { const e = P.edges[id]; return M.pieces[e.piece].edgeIdx[id].map(i => P_(e.piece, i)); };

    // 三角形と辺（自然長は平らな型紙での長さ）、曲げ（隣り合う三角形の向かいの頂点を、平らに開いた距離で）
    const tris = [], edges = new Map();
    const addE = (a, b, L) => { const key = a < b ? a * N + b : b * N + a, e = edges.get(key); if (e) { e.L = (e.L * e.n + L) / (e.n + 1); e.n++; } else edges.set(key, { a: Math.min(a, b), b: Math.max(a, b), L, n: 1, tri: [] }); return edges.get(key); };
    for (const k of keys) {
      const vs = M.pieces[k].verts;
      for (const t of M.pieces[k].tris) {
        const q = t.map(i => P_(k, i)); if (q[0] === q[1] || q[1] === q[2] || q[0] === q[2]) continue;
        const ti = tris.length; tris.push(q);
        for (const [u, w] of [[0, 1], [1, 2], [2, 0]]) addE(q[u], q[w], Math.hypot(vs[t[u]][0] - vs[t[w]][0], vs[t[u]][1] - vs[t[w]][1])).tri.push(ti);
      }
    }
    const len = (a, b) => edges.get(a < b ? a * N + b : b * N + a).L;
    const st = [], bd = [];
    for (const e of edges.values()) {
      st.push(e.a, e.b, e.L);
      if (e.tri.length !== 2) continue;
      const c = tris[e.tri[0]].find(x => x !== e.a && x !== e.b), d = tris[e.tri[1]].find(x => x !== e.a && x !== e.b);
      if (c === undefined || d === undefined || c === d) continue;
      const L = e.L, ac = len(e.a, c), bc = len(e.b, c), ad = len(e.a, d), bdd = len(e.b, d);
      const xc = (ac * ac - bc * bc + L * L) / (2 * L), yc = Math.sqrt(Math.max(0, ac * ac - xc * xc));
      const xd = (ad * ad - bdd * bdd + L * L) / (2 * L), yd = -Math.sqrt(Math.max(0, ad * ad - xd * xd));
      bd.push(c, d, Math.hypot(xc - xd, yc - yd));
    }
    const ST = Float64Array.from(st), BD = Float64Array.from(bd);
    const adj = Array.from({ length: N }, () => []);
    for (const e of edges.values()) { adj[e.a].push(e.b, e.L); adj[e.b].push(e.a, e.L); }
    const nbr = new Set(); for (const e of edges.values()) nbr.add(e.a * N + e.b);
    for (let i = 0; i < BD.length; i += 3) { const a = BD[i], b = BD[i + 1]; nbr.add(Math.min(a, b) * N + Math.max(a, b)); }
    // 布の上の道のり（Dijkstra）：始点の一覧から
    function geodesic(src) {
      const d = new Float64Array(N).fill(Infinity), from = new Int32Array(N).fill(-1), heap = [];
      src.forEach((p, i) => { d[p] = 0; from[p] = i; heap.push([0, p]); });
      while (heap.length) {
        let bi = 0; for (let i = 1; i < heap.length; i++) if (heap[i][0] < heap[bi][0]) bi = i;
        const [dd, u] = heap[bi]; heap[bi] = heap[heap.length - 1]; heap.pop();
        if (dd > d[u]) continue;
        const a = adj[u]; for (let i = 0; i < a.length; i += 2) { const w = a[i], nd = dd + a[i + 1]; if (nd < d[w]) { d[w] = nd; from[w] = from[u]; heap.push([nd, w]); } }
      }
      return { d, from };
    }

    /* ---- ピン（anchors）：型紙のどの点を、骨のどこへ留めるか ---- */
    const pins = []; // { p, soft, a: anchor, x | l(骨の局所座標) }
    for (const a of spec.anchors) {
      if (a.type === 'line') { // 縫い目の点を、目印 from → to の線に、型紙の |x| で並べる（肩線）
        const pc = M.pieces[a.piece], idx = pc.edgeIdx[a.edge], xs = idx.map(i => Math.abs(pc.verts[i][0])), x0 = Math.min(...xs), x1 = Math.max(...xs);
        for (const i of idx) { const x = Math.abs(pc.verts[i][0]); pins.push({ p: P_(a.piece, i), x, a, soft: a.soft != null && (x - x0) / (x1 - x0) > a.soft }); }
      } else if (a.type === 'ring') { // 型紙一枚を、骨のまわりの輪に巻いて留める（ウエストバンド）
        const seen = new Set();
        M.pieces[a.piece].verts.forEach(([x, y], i) => { const p = P_(a.piece, i); if (seen.has(p)) return; seen.add(p); pins.push({ p, a, u: x, h: y, soft: false }); });
      }
    }
    const g = {
      id: spec.id, spec, P, M, N, tris, ST, BD, nbr, adj, pins, fab, layer: spec.layer, zones: spec.zones || [],
      pos: new Float32Array(N * 3), prev: new Float32Array(N * 3), inv: new Float32Array(N).fill(1),
      pinT: pins.map(() => v()), tgt: new Float32Array(N * 3), rest: new Float32Array(N * 3),
      bn: new Float32Array(N * 3), // 体の表面の外向き（ステップの初めに測る）
      bb: new Int32Array(N * 2).fill(-1), bw: new Float32Array(N * 2), Mrest: null,
      bound: false, bad: 0, resets: 0, calm: 0, cool: 0, stepN: 0, lost: 0, selfHits: 0, layerHits: 0, age: 0,
      geodesic, edgeParticles, P_,
    };
    // 袖口の止まり：この辺の点は、手首から手の向きに past cm より先へ出られない
    g.press = new Uint8Array(N); for (const pn of pins) if (pn.a.press) g.press[pn.p] = 1;
    g.stops = (spec.stops || []).map(s => ({ ids: edgeParticles(s.edge), side: s.side, past: s.past }));
    // 袖口のつかみ：辺から len cm（布の上の道のり）までの点を、前腕のひねりに合わせて回す
    g.grips = (spec.grips || []).map(s => { const { d } = geodesic(edgeParticles(s.edge)), ids = [], k = [];
      for (let p = 0; p < N; p++) if (d[p] < s.len) { ids.push(p); k.push(s.k * (1 - d[p] / s.len)); } return { ids, k, side: s.side }; });
    // 描画用
    g.geo = new THREE.BufferGeometry();
    g.geo.setAttribute('position', new THREE.BufferAttribute(g.pos, 3));
    g.geo.setIndex(tris.flat());
    return g;
  }

  /* ---------- ピンの位置 ---------- */
  // その場所（zone）を覆う下の服の枚数だけ、ピンを外へ出す
  const under = g => list.filter(o => o !== g && o.layer < g.layer);
  const zoneMargin = (g, zone) => under(g).filter(o => o.zones.includes(zone)).length * LAYER;
  const L3 = v();
  function pinPos(g, pn, out) {
    const a = pn.a;
    if (a.type === 'line') {
      const A = wp(G.pins[a.from]), B = wp(G.pins[a.to]), F = G.V[a.frame];
      const dir = B.clone().sub(A); dir.normalize();
      const up = new V3(0, 1, 0).applyQuaternion(wq(F)), back = new V3(0, 0, -1).applyQuaternion(wq(F));
      const u = pn.x - Math.abs(A.x - wp(F).x); // 目印からの距離（型紙の衿ぐりは首より広い）
      out.copy(A).addScaledVector(dir, u).addScaledVector(back, a.back || 0).addScaledVector(up, a.up || 0);
      return body.outside(out, .6 + zoneMargin(g, a.zone));
    }
    out.copy(pn.l); return a.B.localToWorld(out);
  }
  // 輪のピン：立ち姿で、肉のその高さの輪を型紙の長さまで広げ、弧の長さで点を並べる。骨（骨盤）の局所座標で覚える
  function bindRing(g) {
    const groups = new Map();
    for (const pn of g.pins) if (pn.a.type === 'ring') { if (!groups.has(pn.a)) groups.set(pn.a, []); groups.get(pn.a).push(pn); }
    for (const [a, pns] of groups) {
      const B = a.bone === 'pelvis' ? G.pelvis : G.V[a.bone]; a.B = B;
      const sec = body.section(a.y), extra = .6 + zoneMargin(g, a.zone);
      const NA = 96, ring = [];
      const C = sec ? sec.C.clone() : new V3(wp(G.pelvis).x, a.y, -2);
      for (let k = 0; k < NA; k++) { // 肉の輪の半径（なければ骨盤のまわりの楕円）
        const th = 2 * Math.PI * k / NA;
        let r;
        if (sec) { const u = th / (2 * Math.PI) * sec.R.length, i = Math.floor(u) % sec.R.length, f = u - Math.floor(u); r = sec.R[i] * (1 - f) + sec.R[(i + 1) % sec.R.length] * f; }
        else r = 1 / Math.hypot(Math.sin(th) / 15, Math.cos(th) / 11);
        ring.push(r + extra);
      }
      const pt = (th, r) => [r * Math.sin(th), r * Math.cos(th)];
      let L0 = 0; const cum = [0];
      for (let k = 0; k < NA; k++) { const [x0, z0] = pt(2 * Math.PI * k / NA, ring[k]), [x1, z1] = pt(2 * Math.PI * (k + 1) / NA, ring[(k + 1) % NA]); L0 += Math.hypot(x1 - x0, z1 - z0); cum.push(L0); }
      const total = Math.max(...pns.map(p => p.u)), sc = Math.max(1, total / L0); // 帯が体より長ければ輪を広げる
      for (const pn of pns) {
        const s = pn.u / total * L0; let k = 0; while (k < NA - 1 && cum[k + 1] < s) k++;
        const f = (s - cum[k]) / (cum[k + 1] - cum[k] || 1), th = 2 * Math.PI * (k + f) / NA, r = (ring[k] * (1 - f) + ring[(k + 1) % NA] * f) * sc;
        const c = Math.cos(th), h = a.y + pn.h + (c > 0 ? -(a.front || 0) * c : -(a.back || 0) * c);
        const q = new V3(C.x + r * Math.sin(th), h, C.z + r * c);
        body.outside(q, extra);
        pn.l = B.worldToLocal(q);
      }
    }
  }

  /* ---------- 最初の形：型紙の各片を、体の筒（胴・腰・腕・脚）に巻く ---------- */
  // 筒の上で、角度 θ は前（U）から V の向きに増える。V = 筒の上向き × U なので、型紙を表から見た向き（x 右・y 上）と一致する。
  function tube(name, side, g) {
    if (name === 'torso' || name === 'hips') {
      // 胴の肉のその高さの輪の形を、型紙の一周の長さまで相似に広げて巻く（円にすると脇が張り出し、下ろす腕が布を巻き込む）
      const cache = new Map(), NA = 96;
      const ringAt = (y, Ltot, off) => {
        const key = Math.round(y * 2) + ':' + Math.round(Ltot * 2) + ':' + off; if (cache.has(key)) return cache.get(key);
        const sec = body.section(y), R0 = [];
        for (let i = 0; i < NA; i++) { const th = 2 * Math.PI * i / NA;
          if (sec) { const u = i / NA * sec.R.length, a = Math.floor(u) % sec.R.length, f = u - Math.floor(u); R0.push(sec.R[a] * (1 - f) + sec.R[(a + 1) % sec.R.length] * f); }
          else R0.push(1 / Math.hypot(Math.sin(th) / 15, Math.cos(th) / 11)); }
        const per = R => { let L = 0; for (let i = 0; i < NA; i++) { const a = 2 * Math.PI * i / NA, b = 2 * Math.PI * (i + 1) / NA; L += Math.hypot(R[i] * Math.sin(a) - R[(i + 1) % NA] * Math.sin(b), R[i] * Math.cos(a) - R[(i + 1) % NA] * Math.cos(b)); } return L; };
        const k = Math.max(.7, (Ltot + 2 * Math.PI * (1 + off)) / per(R0)), R = R0.map(r => r * k), cum = [0];
        for (let i = 0; i < NA; i++) { const a = 2 * Math.PI * i / NA, b = 2 * Math.PI * (i + 1) / NA; cum.push(cum[i] + Math.hypot(R[i] * Math.sin(a) - R[(i + 1) % NA] * Math.sin(b), R[i] * Math.cos(a) - R[(i + 1) % NA] * Math.cos(b))); }
        const o = { R, cum, L: cum[NA], cx: sec ? sec.C.x : 0, cz: sec ? sec.C.z : -4 }; cache.set(key, o); return o;
      };
      // center の角度から、一周の長さ Ltot のうち s だけ進んだ点
      return { ring: true, at(y, center, s, Ltot, off) {
        const o = ringAt(y, Ltot, off), ic = ((center / (2 * Math.PI)) % 1 + 1) % 1 * NA, i0 = Math.floor(ic);
        const a0 = o.cum[i0] + (o.cum[i0 + 1] - o.cum[i0]) * (ic - i0);
        let A = (a0 + s / Math.max(Ltot, 1) * o.L) % o.L; if (A < 0) A += o.L;
        let i = 0; while (i < NA - 1 && o.cum[i + 1] < A) i++;
        const f = (A - o.cum[i]) / (o.cum[i + 1] - o.cum[i] || 1), th = 2 * Math.PI * (i + f) / NA, r = o.R[i] * (1 - f) + o.R[(i + 1) % NA] * f;
        return new V3(o.cx + r * Math.sin(th), y, o.cz + r * Math.cos(th));
      } };
    }
    if (name === 'leg') {
      const L = G.legs[side], h = wp(L.femur), kn = wp(L.tibia), an = wp(L.rear);
      return (y, th, r) => { const q = y > kn.y ? h.clone().lerp(kn, (h.y - y) / (h.y - kn.y)) : kn.clone().lerp(an, Math.min(1.2, (kn.y - y) / (kn.y - an.y)));
        q.x += side * 1.2; return q.add(new V3(r * Math.sin(th), 0, r * Math.cos(th))); };
    }
    if (name === 'arm') { // 肩先から腕の線に沿って。s は肩先からの距離
      const S = G.side[side], h = wp(S.hum), e = wp(S.elbow), d = e.clone().sub(h).normalize(), fz = new V3(0, 0, 1);
      const U = new V3().crossVectors(d, fz).negate().normalize().multiplyScalar(side < 0 ? -1 : 1); if (U.y < 0) U.negate();
      const Vv = new V3().crossVectors(d.clone().negate(), U);
      const end = wp(G.pins[side > 0 ? 'SPl' : 'SPr']), O = h.clone().addScaledVector(d, end.clone().sub(h).dot(d) + 1);
      return Object.assign((s, th, r) => O.clone().addScaledVector(d, s).addScaledVector(U, r * Math.cos(th)).addScaledVector(Vv, r * Math.sin(th)), { reach: wp(S.hand).sub(O).dot(d) + 1 });
    }
    throw new Error('筒がない: ' + name);
  }
  function initShape(g) {
    const { P, M, N, pos, prev, inv, spec } = g, cnt = new Float32Array(N);
    pos.fill(0);
    // 同じ筒に巻く片の、高さごとの幅の合計 → 一周の長さ
    const users = {};
    for (const k in spec.wrap) for (const w of [].concat(spec.wrap[k].a || spec.wrap[k], spec.wrap[k].b || [])) { const key = w.tube + (w.side || ''); (users[key] = users[key] || []).push(k); }
    const ringLen = (key, y) => users[key].reduce((s, k) => { const r = rowRange(P.pieces[k].outline, y); return s + (r ? r[1] - r[0] : 0); }, 0);
    // 同じ系統の筒に巻く下の服の枚数だけ、外に巻く
    const fams = o => new Set(Object.values(o.spec.wrap).flatMap(w => [].concat(w.a || w, w.b || [])).map(q => FAMILY[q.tube]));
    const offOf = {}, tubes = {};
    for (const f of new Set(Object.values(FAMILY))) offOf[f] = under(g).filter(o => fams(o).has(f)).length * LAYER * 1.5;
    const y0 = spec.origin.pin ? wp(G.pins[spec.origin.pin]).y + (spec.origin.dy || 0) : spec.origin.y;
    const place = (w, k, x, y) => {
      const key = w.tube + (w.side || ''), T = tubes[key] || (tubes[key] = tube(w.tube, w.side, g)), off = offOf[FAMILY[w.tube]];
      const Ltot = ringLen(key, y), R = Ltot / (2 * Math.PI) + 1 + off, row = rowRange(P.pieces[k].outline, y) || [x, x];
      const xc = w.xc != null ? w.xc : (row[0] + row[1]) / 2, th = w.center + (x - xc) / Math.max(R, 1);
      if (T.ring) return T.at(y0 + y, w.center, x - xc, Ltot, off);
      if (w.tube === 'arm') { // 袖が腕より長いときは、袖山より下を縮めて袖口を手首に
        const [c0, L] = w.fit || [0, 1e9], k2 = Math.min(1, (T.reach - c0) / Math.max(1, L - c0)), s = -y <= c0 ? -y : c0 + (-y - c0) * k2;
        return T(s, th, R);
      }
      return T(y0 + y, th, R);
    };
    for (const k in spec.wrap) {
      const w = spec.wrap[k];
      M.pieces[k].verts.forEach(([x, y], i) => {
        let q;
        if (w.a) { const qa = place(w.a, k, x, y), qb = place(w.b, k, x, y); q = qb.lerp(qa, ss(w.blend[0], w.blend[1], y)); } else q = place(w, k, x, y);
        const p = g.P_(k, i); pos[3 * p] += q.x; pos[3 * p + 1] += q.y; pos[3 * p + 2] += q.z; cnt[p]++;
      });
    }
    for (let p = 0; p < N; p++) if (cnt[p]) for (let c = 0; c < 3; c++) pos[3 * p + c] /= cnt[p];
    g.pins.forEach((pn, i) => { pinPos(g, pn, g.pinT[i]); if (!pn.soft || !cnt[pn.p]) g.pinT[i].toArray(pos, 3 * pn.p); });
    prev.set(pos);
    inv.fill(1); for (const pn of g.pins) if (!pn.soft) inv[pn.p] = 0;
    // 遠くからの綱：どの点も、いちばん近いピンから布の上の道のり以上には離れない
    const G0 = g.geodesic(g.pins.map(pn => pn.p)); g.geo_d = G0.d; g.geo_p = G0.from;
    // 巻いた形は型紙より一回り大きいので、最初はピンから今の距離までゆるし、TETHER_EASE ステップかけて布の上の道のりへ締める
    // （いきなり締めると身頃が肩のほうへ引き上げられ、胸のふくらみの上に引っかかって戻らない）
    g.geo_0 = new Float32Array(N);
    for (let p = 0; p < N; p++) { const k = g.geo_p[p]; if (k < 0) continue; const q = g.pinT[k]; g.geo_0[p] = Math.hypot(pos[3 * p] - q.x, pos[3 * p + 1] - q.y, pos[3 * p + 2] - q.z); }
    g.bound = false; g.age = 0; g.calm = 0;
  }

  /* ---------- 拘束 ---------- */
  function solve(g, K, k) {
    const { pos, inv } = g;
    for (let i = 0; i < K.length; i += 3) {
      const a = 3 * K[i], b = 3 * K[i + 1], wa = inv[K[i]], wb = inv[K[i + 1]], w = wa + wb; if (!w) continue;
      const dx = pos[b] - pos[a], dy = pos[b + 1] - pos[a + 1], dz = pos[b + 2] - pos[a + 2], L = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1e-9;
      const f = (L - K[i + 2]) / (L * w) * k;
      pos[a] += dx * f * wa; pos[a + 1] += dy * f * wa; pos[a + 2] += dz * f * wa;
      pos[b] -= dx * f * wb; pos[b + 1] -= dy * f * wb; pos[b + 2] -= dz * f * wb;
    }
  }
  function tether(g) {
    const { pos, inv, geo_d, geo_0, pinT, N } = g, geo_p = g.geo_p, [ks, kc] = g.fab.tether, e0 = Math.max(0, 1 - g.age / TETHER_EASE);
    for (let p = 0; p < N; p++) {
      const k = geo_p[p]; if (k < 0 || !inv[p]) continue;
      const q = pinT[k], j = 3 * p, dx = pos[j] - q.x, dy = pos[j + 1] - q.y, dz = pos[j + 2] - q.z, L = Math.sqrt(dx * dx + dy * dy + dz * dz), R = Math.max(geo_d[p] * ks + kc, e0 > 0 ? geo_0[p] * e0 + geo_d[p] * ks * (1 - e0) : 0);
      if (L > R) { const f = R / L; pos[j] = q.x + dx * f; pos[j + 1] = q.y + dy * f; pos[j + 2] = q.z + dz * f; }
    }
  }
  function softPins(g) {
    g.pins.forEach((pn, i) => { if (!pn.soft) return; const j = 3 * pn.p, q = g.pinT[i]; g.pos[j] += (q.x - g.pos[j]) * .2; g.pos[j + 1] += (q.y - g.pos[j + 1]) * .2; g.pos[j + 2] += (q.z - g.pos[j + 2]) * .2; });
  }
  // 体との当たり（＋袖口の止まり）
  let W = {};
  function collide(g, fric) {
    const { pos, prev, inv, N } = g;
    for (let p = 0; p < N; p++) {
      if (!inv[p]) continue;
      if (body.push(pos, 3 * p, MARGIN) && fric) for (let c = 0; c < 3; c++) prev[3 * p + c] += (pos[3 * p + c] - prev[3 * p + c]) * fric;
    }
    for (const s of g.stops) {
      const { w, ax } = W[s.side];
      for (const p of s.ids) { const j = 3 * p, o = (pos[j] - w.x) * ax.x + (pos[j + 1] - w.y) * ax.y + (pos[j + 2] - w.z) * ax.z - s.past;
        if (o > 0) { pos[j] -= ax.x * o; pos[j + 1] -= ax.y * o; pos[j + 2] -= ax.z * o; } }
    }
  }

  /* ---------- 布どうし・服どうしの当たり（全部の服の点を一つの空間ハッシュに） ---------- */
  const HS = 16384, head = new Int32Array(HS);
  let next = new Int32Array(0), gid = new Int32Array(0);
  const hk = (i, j, k) => (((i * 73856093) ^ (j * 19349663) ^ (k * 83492791)) >>> 0) % HS;
  function clothCollide(fric) {
    let tot = 0; for (const g of list) tot += g.N;
    if (next.length < tot) { next = new Int32Array(tot); gid = new Int32Array(tot); }
    head.fill(-1);
    const off = []; let o = 0;
    list.forEach((g, gi) => { off.push(o); const P = g.pos; for (let p = 0; p < g.N; p++) { const id = o + p, h = hk(Math.floor(P[3 * p] / CELL), Math.floor(P[3 * p + 1] / CELL), Math.floor(P[3 * p + 2] / CELL)); next[id] = head[h]; head[h] = id; gid[id] = gi; } o += g.N; g.selfHits = g.layerHits = 0; });
    const T2 = THICK * THICK;
    for (let ga = 0; ga < list.length; ga++) {
      const A = list[ga], pa = A.pos, ia = A.inv, selfA = A.age >= A.fab.selfDelay && A.calm <= 0;
      for (let p = 0; p < A.N; p++) {
        const j = 3 * p, ci = Math.floor(pa[j] / CELL), cj = Math.floor(pa[j + 1] / CELL), ck = Math.floor(pa[j + 2] / CELL), idp = off[ga] + p;
        for (let di = -1; di <= 1; di++) for (let dj = -1; dj <= 1; dj++) for (let dk = -1; dk <= 1; dk++) {
          for (let id = head[hk(ci + di, cj + dj, ck + dk)]; id >= 0; id = next[id]) {
            if (id <= idp) continue;
            const gb = gid[id], B = list[gb], q = id - off[gb], pb = B.pos, k = 3 * q;
            let dx = pb[k] - pa[j], dy = pb[k + 1] - pa[j + 1], dz = pb[k + 2] - pa[j + 2];
            const d2 = dx * dx + dy * dy + dz * dz; if (d2 > 4.5) continue;
            const wa = ia[p], wb = B.inv[q], w = wa + wb; if (!w) continue;
            let sa = 0, sb = 0, nx = 0, ny = 0, nz = 0, depth = 0;
            if (A !== B && Math.min(A.age, B.age) < CROSS_DELAY) continue; // 縫ってすぐ（形が落ち着く前）は服どうしを当てない
            if (A === B || A.layer === B.layer) { // 同じ服（または同じ層）：どの向きでも THICK まで離す
              if (d2 >= T2 || A === B && (!selfA || A.nbr.has(p * A.N + q))) continue;
              const d = Math.sqrt(d2) || 1e-6; nx = dx / d; ny = dy / d; nz = dz / d; depth = THICK - d; sa = -wa / w; sb = wb / w;
              A === B ? A.selfHits++ : A.layerHits++;
            } else { // 上の服の点は、下の服の面の外へ LAYER 以上（両方が動く：下の服も押される）
              // 外向きは、下の服の点に近い体の表面の向き（布の面の向きは、折れたしわで裏返ることがある）
              const up = A.layer > B.layer, U = up ? A : B, D = up ? B : A, iu = up ? j : k, id_ = up ? k : j, Pu = U.pos, Pd = D.pos;
              nx = D.bn[id_]; ny = D.bn[id_ + 1]; nz = D.bn[id_ + 2];
              const ex = Pu[iu] - Pd[id_], ey = Pu[iu + 1] - Pd[id_ + 1], ez = Pu[iu + 2] - Pd[id_ + 2], dn = ex * nx + ey * ny + ez * nz;
              if (dn >= LAYER || dn < -3) continue;
              const lx = ex - dn * nx, ly = ey - dn * ny, lz = ez - dn * nz; if (lx * lx + ly * ly + lz * lz > 1.6 * 1.6) continue;
              // 上の服のピン（肩線など）は下の服を押さない。押すのは press のピン（ウエストバンドが下のシャツを押さえる）だけ
              if (!U.inv[up ? p : q] && !U.press[up ? p : q]) continue;
              depth = LAYER - dn;
              // 上の点は n の向きに外へ、下の点は内へ（重さの逆数で分ける）
              if (up) { sa = wa / w; sb = -wb / w; } else { sa = -wa / w; sb = wb / w; }
              U.layerHits++;
            }
            // a を sa·depth、b を sb·depth だけ n の向きに動かす
            pa[j] += nx * depth * sa; pa[j + 1] += ny * depth * sa; pa[j + 2] += nz * depth * sa;
            pb[k] += nx * depth * sb; pb[k + 1] += ny * depth * sb; pb[k + 2] += nz * depth * sb;
            if (fric) for (let c = 0; c < 3; c++) { // 摩擦：二点の相対的な動きを少し消す
              const va = pa[j + c] - A.prev[j + c], vb = pb[k + c] - B.prev[k + c], m = (va * wa + vb * wb) / w;
              A.prev[j + c] += (va - m) * fric * (wa > 0); B.prev[k + c] += (vb - m) * fric * (wb > 0);
            }
          }
        }
      }
    }
  }

  /* ---------- 着た形（2段のリセット） ---------- */
  // 立ち姿で落ち着いた形を、骨に重みで結び付けて覚える（線形ブレンドスキニング）。重みは「いちばん近い肉の部品の骨」を
  // 布の上でならして、境目でなめらかにする（2本まで）。
  function settle(g) {
    const { N, pos, bb, bw, adj } = g;
    g.rest.set(pos); g.Mrest = bones.map(b => b.matrixWorld.clone().invert());
    let Wt = Array.from({ length: N }, (_, p) => {
      if (!g.inv[p]) { const pn = g.pins.find(q => q.p === p); const B = pn.a.B || G.V[pn.a.frame]; return new Map([[bones.indexOf(B) >= 0 ? bones.indexOf(B) : nearestBone(pos, p), 1]]); }
      return new Map([[nearestBone(pos, p), 1]]);
    });
    for (let it = 0; it < 6; it++) {
      Wt = Wt.map((m, p) => {
        const o = new Map(); for (const [b, w] of m) o.set(b, w * .5);
        const a = adj[p], n = a.length / 2; for (let i = 0; i < a.length; i += 2) for (const [b, w] of Wt[a[i]]) o.set(b, (o.get(b) || 0) + .5 * w / n);
        return o;
      });
    }
    for (let p = 0; p < N; p++) {
      const top = [...Wt[p]].sort((x, y) => y[1] - x[1]).slice(0, 2), s = top.reduce((a, [, w]) => a + w, 0);
      bb[2 * p] = top[0][0]; bw[2 * p] = top[0][1] / s; bb[2 * p + 1] = top[1] ? top[1][0] : -1; bw[2 * p + 1] = top[1] ? top[1][1] / s : 0;
    }
    g.bound = true; g.bad = 0;
  }
  function nearestBone(pos, p) {
    const j = 3 * p, [bi] = body.nearest(pos[j], pos[j + 1], pos[j + 2]);
    if (bi >= 0) return bi;
    let best = 0, bd = Infinity; bones.forEach((b, i) => { const q = wp(b), d = (q.x - pos[j]) ** 2 + (q.y - pos[j + 1]) ** 2 + (q.z - pos[j + 2]) ** 2; if (d < bd) { bd = d; best = i; } });
    return best;
  }
  function skinTargets(g) {
    for (let i = 0; i < NB; i++) { m4.multiplyMatrices(bones[i].matrixWorld, g.Mrest[i]); Ms[i].set(m4.elements); }
    const { rest, tgt, bb, bw, N } = g;
    for (let p = 0; p < N; p++) {
      const j = 3 * p, x = rest[j], y = rest[j + 1], z = rest[j + 2]; let tx = 0, ty = 0, tz = 0;
      for (let k = 0; k < 2; k++) { const bi = bb[2 * p + k]; if (bi < 0) continue; const e = Ms[bi], w = bw[2 * p + k];
        tx += w * (e[0] * x + e[4] * y + e[8] * z + e[12]); ty += w * (e[1] * x + e[5] * y + e[9] * z + e[13]); tz += w * (e[2] * x + e[6] * y + e[10] * z + e[14]); }
      tgt[j] = tx; tgt[j + 1] = ty; tgt[j + 2] = tz;
    }
  }
  function redrape(g) {
    for (let p = 0; p < g.N; p++) if (g.inv[p]) for (let c = 0; c < 3; c++) g.pos[3 * p + c] = g.prev[3 * p + c] = g.tgt[3 * p + c];
    g.calm = 120; g.resets++; g.bad = 0;
  }
  // 袖口のつかみ：点と着た形を、前腕の軸（肘 → 手首）のまわりの角度で比べ、差の一部だけ回す
  function twistGrip(g) {
    const { pos, tgt } = g;
    for (const gr of g.grips) {
      const { w, elbow: O } = W[gr.side], a = w.clone().sub(O).normalize();
      gr.ids.forEach((p, i) => {
        const k = gr.k[i], j = 3 * p;
        const px = pos[j] - O.x, py = pos[j + 1] - O.y, pz = pos[j + 2] - O.z, pa = px * a.x + py * a.y + pz * a.z;
        const rx = px - pa * a.x, ry = py - pa * a.y, rz = pz - pa * a.z;
        const tx = tgt[j] - O.x, ty = tgt[j + 1] - O.y, tz = tgt[j + 2] - O.z, ta = tx * a.x + ty * a.y + tz * a.z;
        const sx = tx - ta * a.x, sy = ty - ta * a.y, sz = tz - ta * a.z;
        const cx = ry * sz - rz * sy, cy = rz * sx - rx * sz, cz = rx * sy - ry * sx;
        const ang = Math.atan2(cx * a.x + cy * a.y + cz * a.z, rx * sx + ry * sy + rz * sz) * k;
        if (!(Math.abs(ang) > 1e-5)) return;
        const c = Math.cos(ang), sn = Math.sin(ang), d = (a.x * rx + a.y * ry + a.z * rz) * (1 - c);
        pos[j] += rx * c + (a.y * rz - a.z * ry) * sn + a.x * d - rx; pos[j + 1] += ry * c + (a.z * rx - a.x * rz) * sn + a.y * d - ry; pos[j + 2] += rz * c + (a.x * ry - a.y * rx) * sn + a.z * d - rz;
      });
    }
  }

  /* ---------- 1ステップ（全部の服をまとめて） ---------- */
  const SF = { bi: -1, d: 0, nx: 0, ny: 0, nz: 0 };
  function step(dt, it = 7, grav = 981) {
    if (!list.length) return;
    body.update(); boneDelta();
    W = { 1: body.wrist(1), [-1]: body.wrist(-1) };
    const damp = .985, gy = -grav * dt * dt;
    for (const g of list) {
      g.pins.forEach((pn, i) => pinPos(g, pn, g.pinT[i]));
      if (g.bound) skinTargets(g);
      const { pos, prev, inv, tgt, N, bn } = g, pull = g.bound ? PULL : 0, fol = g.fab.follow, needN = list.some(o => o.layer > g.layer);
      for (let p = 0; p < N; p++) {
        const j = 3 * p;
        if (fol || needN) { // 体のいちばん近い表面（骨・距離・外向き）
          body.surface(pos[j], pos[j + 1], pos[j + 2], SF);
          if (SF.bi >= 0) { bn[j] = SF.nx; bn[j + 1] = SF.ny; bn[j + 2] = SF.nz; }
        }
        if (!inv[p]) continue;
        if (fol) { // 体の動きについていく：近い骨の動きを、表面に近いほど強く移す（速さは変えない）
          const bi = SF.bi, d = SF.d;
          if (bi >= 0) {
            const e = Dm[bi], w = Math.min(1, Math.max(fol, 1 - Math.max(0, d) / 8)), x = pos[j], y = pos[j + 1], z = pos[j + 2];
            const dx = (e[0] * x + e[4] * y + e[8] * z + e[12] - x) * w, dy = (e[1] * x + e[5] * y + e[9] * z + e[13] - y) * w, dz = (e[2] * x + e[6] * y + e[10] * z + e[14] - z) * w;
            pos[j] += dx; pos[j + 1] += dy; pos[j + 2] += dz; prev[j] += dx; prev[j + 1] += dy; prev[j + 2] += dz;
          }
        }
        for (let c = 0; c < 3; c++) { const i = j + c, vel = (pos[i] - prev[i]) * damp; prev[i] = pos[i]; pos[i] += vel + (c === 1 ? gy : 0) + (tgt[i] - pos[i]) * pull; }
      }
      g.pins.forEach((pn, i) => { if (pn.soft) return; const j = 3 * pn.p; prev[j] = pos[j]; prev[j + 1] = pos[j + 1]; prev[j + 2] = pos[j + 2]; g.pinT[i].toArray(pos, j); });
    }
    for (let k = 0; k < it; k++) {
      for (const g of list) { solve(g, g.ST, 1); solve(g, g.BD, g.fab.bend); tether(g); softPins(g); }
      if (k === (it >> 1)) { for (const g of list) collide(g, 0); clothCollide(0); }
    }
    for (const g of list) if (g.bound && g.grips.length) twistGrip(g);
    clothCollide(.3);
    for (const g of list) {
      collide(g, .25);
      g.age++; if (g.calm > 0) g.calm--;
      // 絡みの見張り：着た形から 12cm 以上はぐれた点が 1% を超えた状態が 0.5 秒続いたら置き直す
      if (g.bound && ++g.stepN % 15 === 0) {
        const { pos, tgt, N } = g; let lost = 0;
        for (let p = 0; p < N; p++) { const j = 3 * p; if ((pos[j] - tgt[j]) ** 2 + (pos[j + 1] - tgt[j + 1]) ** 2 + (pos[j + 2] - tgt[j + 2]) ** 2 > 144) lost++; }
        g.lost = lost; g.bad = lost > N * LOST ? g.bad + 1 : 0;
        if (g.bad >= 4 && g.cool <= 0) { redrape(g); g.cool = 600; }
      }
      if (g.cool > 0) g.cool--;
    }
  }

  /* ---------- 測る ---------- */
  function stretch(g) { // [いちばん伸びた辺, 99% の辺]（%）
    const r = []; const { pos, ST } = g;
    for (let i = 0; i < ST.length; i += 3) { const a = 3 * ST[i], b = 3 * ST[i + 1]; r.push(Math.hypot(pos[b] - pos[a], pos[b + 1] - pos[a + 1], pos[b + 2] - pos[a + 2]) / ST[i + 2]); }
    r.sort((x, y) => x - y);
    return { max: (r.at(-1) - 1) * 100, p99: (r[Math.floor(r.length * .99)] - 1) * 100, med: (r[r.length >> 1] - 1) * 100 };
  }
  // 体の中にもぐった点の数（MARGIN の半分より深い）
  function inside(g) { let n = 0; const { pos, N } = g; for (let p = 0; p < N; p++) { const d = body.nearest(pos[3 * p], pos[3 * p + 1], pos[3 * p + 2])[1]; if (d < -.3) n++; } return n; }

  return {
    list, LAYER,
    // 着せる：服の仕様（garments.js）の一覧。下の層から順に。立ち姿で呼ぶこと（輪のピンを測る）。縫う姿勢は呼ぶ側が後で取らせ initShape する。
    dress(specs) { list.length = 0; for (const s of specs) list.push(make(s)); body.update(); for (const g of list) bindRing(g); return list; },
    initShape() { body.update(); for (const g of list) initShape(g); Mold = null; boneDelta(); },
    settle() { body.update(); for (const g of list) settle(g); },
    step, stretch, inside, redrape,
    // GPU 版（gpu.js）が使う：1ステップの前準備（骨の変化・手首・ピンの位置）と、内部の値
    gpu: {
      prep() { body.update(); boneDelta(); W = { 1: body.wrist(1), [-1]: body.wrist(-1) }; for (const g of list) g.pins.forEach((pn, i) => pinPos(g, pn, g.pinT[i])); return { Dm, W }; },
      skinTargets, bones, NB,
      K: { MARGIN, THICK, LAYER, CELL, PULL, LOST, TETHER_EASE, CROSS_DELAY },
    },
  };
}
