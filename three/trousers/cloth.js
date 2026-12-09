// ズボンの布の計算（PBD）。型紙の網目を縫い目でつなぎ、ウエストバンドを腰のハンガーに留めて垂らす。
// 単位 cm、秒。Three.js は呼ぶ側から受け取る。Tシャツの cloth.js と同じ仕組みで、当たり形状だけが下半身用。
// 1ステップ：骨の動きを近くの布に移す → 重力で動かす → 帯を骨盤に合わせる → 伸び・曲げ・綱の拘束を数回解く（途中で体と布どうしの当たり）。
import { section } from './pattern.js';

const GAP = .5;       // 布の厚みの半分（体の表面からこれだけ離す）

export function createCloth(THREE, P, M, G) {
  const V3 = THREE.Vector3, v = () => new V3(), mu = P.m.muscle;

  /* ---------- 縫う：型紙の点を粒子にまとめる ---------- */
  const keys = Object.keys(M.pieces), base = {}; let n0 = 0;
  for (const k of keys) { base[k] = n0; n0 += M.pieces[k].verts.length; }
  const par = Int32Array.from({ length: n0 }, (_, i) => i), find = i => { while (par[i] !== i) i = par[i] = par[par[i]]; return i; };
  for (const s of M.seams) for (const [a, b] of s.pairs) { const ra = find(base[s.pa] + a), rb = find(base[s.pb] + b); if (ra !== rb) par[ra] = rb; }
  const pid = new Int32Array(n0).fill(-1); let N = 0;
  for (let i = 0; i < n0; i++) { const r = find(i); if (pid[r] < 0) pid[r] = N++; pid[i] = pid[r]; }
  const P_ = (k, i) => pid[base[k] + i];

  // 三角形と辺（自然長は平らな型紙での長さ。縫い目で重なる辺は平均）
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
  // 曲げ：隣り合う三角形の向かいの頂点どうしを、平らに開いたときの距離でつなぐ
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

  /* ---------- 骨にくっつく当たり形状（肉の厚み込み） ---------- */
  const wp = o => o.getWorldPosition(v()), wq = o => o.getWorldQuaternion(new THREE.Quaternion());
  const bones = [], boneIx = o => { let i = bones.indexOf(o); if (i < 0) { i = bones.length; bones.push(o); } return i; };
  const pel = (x, y, z) => G.pelvis.localToWorld(new V3(x, y - 94, z));
  let slices = [], cones = [];
  // 胴：高さごとの楕円（骨盤に固定）。脚：太さの変わるカプセル（大腿骨・脛骨・足に固定）
  function bind() {
    G.root.updateMatrixWorld(true);
    const qi = wq(G.pelvis).invert(), ex = new V3(1, 0, 0).applyQuaternion(qi), ez = new V3(0, 0, 1).applyQuaternion(qi);
    const ring = (k, y, z, sc = 1) => { const s = section(k, mu), c = pel(0, y, z + s.dz); return { B: G.pelvis, bi: boneIx(G.pelvis), c: G.pelvis.worldToLocal(c), ex, ez, a: s.a * sc + GAP, b: s.b * sc + GAP, C: v(), X: v(), Z: v() }; };
    // お尻の下（殿溝）：股の高さでは胴は細く浅くなり、残りは太ももの付け根が受け持つ
    const seat = () => { const s = section('hip', mu), c = pel(0, 82, -3); return { B: G.pelvis, bi: boneIx(G.pelvis), c: G.pelvis.worldToLocal(c), ex, ez, a: s.a * .72 + GAP, b: 6 + GAP, C: v(), X: v(), Z: v() }; };
    slices = [ring('waist', 112, .8, .97), ring('waist', 103, .8), ring('hip', 92, -.1, .97), ring('hip', 86, -.1), seat()];
    cones = [];
    for (const s of [1, -1]) {
      const L = G.legs[s], hip = wp(L.femur), knee = wp(L.tibia), ank = wp(L.rear);
      const at = (y, a, b) => a.clone().lerp(b, (a.y - y) / (a.y - b.y));
      const sec = (k1, k2, t = 0) => { const a = section(k1, mu), b = section(k2 || k1, mu); return { r: (a.a + a.b) / 2 * (1 - t) + (b.a + b.b) / 2 * t, dz: a.dz * (1 - t) + b.dz * t }; };
      const pt = (B, p, sc) => ({ B, bi: boneIx(B), l: B.worldToLocal(p.clone().add(new V3(0, 0, sc.dz))), r: sc.r + GAP, W: v() });
      const th = y => at(y, hip, knee).add(new V3(s * 1.2, 0, 0)), sh = y => at(y, knee, ank);
      const F = L.femur, T = L.tibia, R = L.rear;
      const thigh = [pt(F, th(79), sec('thigh')), pt(F, th(62), sec('thigh', 'knee', .45)), pt(F, knee.clone(), sec('knee'))];
      const shank = [pt(T, knee.clone(), sec('knee')), pt(T, sh(40), sec('knee', 'calf', .7)), pt(T, sh(34), sec('calf')), pt(T, sh(22), sec('calf', 'ankle', .6)), pt(T, sh(10), sec('ankle'))];
      for (const ch of [thigh, shank]) for (let i = 0; i + 1 < ch.length; i++) cones.push([ch[i], ch[i + 1]]);
      const heel = { B: R, bi: boneIx(R), l: new V3(0, -4.2, -3.5), r: 3.4, W: v() }, ball = { B: R, bi: boneIx(R), l: new V3(-s * .8, -5.2, 13), r: 2.6, W: v() };
      cones.push([{ B: R, bi: boneIx(R), l: new V3(0, -1, 0), r: 4, W: v() }, heel], [heel, ball]);
    }
    updateProxies(); bindPins(); saveM();
  }
  function updateProxies() {
    for (const s of slices) { const q = wq(s.B); s.C.copy(s.c); s.B.localToWorld(s.C); s.X.copy(s.ex).applyQuaternion(q); s.Z.copy(s.ez).applyQuaternion(q); }
    for (const [a, b] of cones) for (const p of [a, b]) { p.W.copy(p.l); p.B.localToWorld(p.W); }
  }
  // 骨の動き：前のステップからの変化 D = M新 · M旧⁻¹
  let Mold = [], Dm = [];
  function saveM() { Mold = bones.map(b => b.matrixWorld.clone()); }
  function boneDelta() {
    const inv4 = new THREE.Matrix4();
    Dm = bones.map((b, i) => { const m = Mold[i] ? b.matrixWorld.clone().multiply(inv4.copy(Mold[i]).invert()) : new THREE.Matrix4(); return m.elements; });
    saveM();
  }
  // 楕円の筒の中なら [補間の t, 楕円の中心と軸]（筒の外の高さなら null）
  const E = { cx: 0, cy: 0, cz: 0, ex: 0, ey: 0, ez: 0, zx: 0, zy: 0, zz: 0, A: 0, B: 0, bi: 0 };
  function sliceAt(x, y, z) {
    for (let i = 0; i < slices.length - 1; i++) {
      const s0 = slices[i], s1 = slices[i + 1];
      const ax = s1.C.x - s0.C.x, ay = s1.C.y - s0.C.y, az = s1.C.z - s0.C.z, al = ax * ax + ay * ay + az * az;
      const t = ((x - s0.C.x) * ax + (y - s0.C.y) * ay + (z - s0.C.z) * az) / al;
      if (t < 0 || t > 1) continue;
      E.cx = s0.C.x + ax * t; E.cy = s0.C.y + ay * t; E.cz = s0.C.z + az * t;
      E.ex = s0.X.x; E.ey = s0.X.y; E.ez = s0.X.z; E.zx = s0.Z.x; E.zy = s0.Z.y; E.zz = s0.Z.z;
      E.A = s0.a + (s1.a - s0.a) * t; E.B = s0.b + (s1.b - s0.b) * t; E.bi = s0.bi;
      return E;
    }
    return null;
  }
  // 太さの変わるカプセル：表面からの距離と、外向きの単位ベクトル
  const CN = { d: 0, nx: 0, ny: 0, nz: 0, r: 0 };
  function coneDist(a, b, x, y, z) {
    const A = a.W, B = b.W, bx = B.x - A.x, by = B.y - A.y, bz = B.z - A.z, bl = bx * bx + by * by + bz * bz;
    let t = bl ? ((x - A.x) * bx + (y - A.y) * by + (z - A.z) * bz) / bl : 0; t = t < 0 ? 0 : t > 1 ? 1 : t;
    const dx = x - A.x - bx * t, dy = y - A.y - by * t, dz = z - A.z - bz * t, dl = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1e-9;
    CN.r = a.r + (b.r - a.r) * t; CN.d = dl - CN.r; CN.nx = dx / dl; CN.ny = dy / dl; CN.nz = dz / dl; CN.t = t;
    return CN;
  }
  // 点にいちばん近い当たり形状の骨と、表面からの距離
  function nearest(x, y, z) {
    let bi = -1, bd = Infinity;
    const e = sliceAt(x, y, z);
    if (e) { const dx = x - e.cx, dy = y - e.cy, dz = z - e.cz, lx = dx * e.ex + dy * e.ey + dz * e.ez, lz = dx * e.zx + dy * e.zy + dz * e.zz;
      bd = (Math.sqrt((lx / e.A) ** 2 + (lz / e.B) ** 2) - 1) * Math.min(e.A, e.B); bi = e.bi; }
    for (const [a, b] of cones) { const c = coneDist(a, b, x, y, z); if (c.d < bd) { bd = c.d; bi = c.t < .5 ? a.bi : b.bi; } }
    return [bi, bd];
  }

  /* ---------- ウエストバンドのピン（骨盤に固定した輪） ---------- */
  // 帯の x（前中心からの長さ）を、腰の楕円の上の弧長で角度に。高さは脇 waistH、前は frontDrop だけ下、後ろは backRise だけ上。
  const band = M.pieces.band, pins = [], tot = P.band.total, m = P.m;
  function ringPos(x, y) { // 世界座標（今の骨盤）
    const s = section('waist', mu), k = tot / (Math.PI * (3 * (s.a + s.b) - Math.sqrt((3 * s.a + s.b) * (s.a + 3 * s.b))));
    const A = s.a * k + GAP, B = s.b * k + GAP, f = phiOf(x / tot, A, B), c = Math.cos(f);
    const h = m.waistH + y + (c > 0 ? -m.frontDrop * c : -m.backRise * c);
    const C = pel(0, h, .8 + s.dz);
    return C.add(new V3(A * Math.sin(f), 0, B * c));
  }
  const phiTab = {};
  function phiOf(u, A, B) { // 楕円の弧長の割合 u → 角度（前中心 0、左脇 π/2）
    const key = A.toFixed(3) + ',' + B.toFixed(3);
    let T = phiTab[key];
    if (!T) { T = [0]; for (let i = 1; i <= 720; i++) { const f = 2 * Math.PI * i / 720, g = 2 * Math.PI * (i - 1) / 720; T.push(T[i - 1] + Math.hypot(A * (Math.sin(f) - Math.sin(g)), B * (Math.cos(f) - Math.cos(g)))); } phiTab[key] = T; }
    const s = u * T[720]; let j = 1; while (j < 720 && T[j] < s) j++;
    return 2 * Math.PI * (j - 1 + (s - T[j - 1]) / (T[j] - T[j - 1] || 1)) / 720;
  }
  function bindPins() {
    pins.length = 0;
    const seen = new Set();
    band.verts.forEach(([x, y], i) => { const p = P_('band', i); if (seen.has(p)) return; seen.add(p); pins.push({ p, l: G.pelvis.worldToLocal(ringPos(x, y)) }); });
  }
  const pinPos = (pn, out) => { out.copy(pn.l); return G.pelvis.localToWorld(out); };

  /* ---------- 遠くからの綱：どの点も、いちばん近いピンから布の上の道のり以上には離れない ---------- */
  const geo_d = new Float64Array(N), geo_p = new Int32Array(N);
  function geodesic() {
    geo_d.fill(Infinity); geo_p.fill(-1);
    const adj = Array.from({ length: N }, () => []);
    for (const e of edges.values()) { adj[e.a].push(e.b, e.L); adj[e.b].push(e.a, e.L); }
    const heap = [];
    pins.forEach((pn, i) => { geo_d[pn.p] = 0; geo_p[pn.p] = i; heap.push([0, pn.p]); });
    while (heap.length) {
      let bi = 0; for (let i = 1; i < heap.length; i++) if (heap[i][0] < heap[bi][0]) bi = i;
      const [d, u] = heap[bi]; heap[bi] = heap[heap.length - 1]; heap.pop();
      if (d > geo_d[u]) continue;
      const a = adj[u]; for (let i = 0; i < a.length; i += 2) { const w = a[i], nd = d + a[i + 1]; if (nd < geo_d[w]) { geo_d[w] = nd; geo_p[w] = geo_p[u]; heap.push([nd, w]); } }
    }
  }

  /* ---------- 最初の形：股より上は腰を囲む楕円、下は脚を囲む円柱。縫い目の点は平均 ---------- */
  const pos = new Float32Array(N * 3), prev = new Float32Array(N * 3), inv = new Float32Array(N).fill(1), cnt = new Float32Array(N);
  function rowRange(outline, y) {
    let lo = Infinity, hi = -Infinity;
    for (let i = 0; i < outline.length; i++) {
      const [x0, y0] = outline[i], [x1, y1] = outline[(i + 1) % outline.length];
      if ((y0 - y) * (y1 - y) > 0 || y0 === y1) continue;
      const x = x0 + (x1 - x0) * (y - y0) / (y1 - y0); lo = Math.min(lo, x); hi = Math.max(hi, x);
    }
    return lo < hi ? [lo, hi] : [-1, 1];
  }
  function initShape() {
    pos.fill(0); cnt.fill(0);
    const hs = section('hip', mu), kH = P.lens.hipFinished / (2 * Math.PI * Math.sqrt((hs.a * hs.a + hs.b * hs.b) / 2));
    const At = hs.a * kH, Bt = hs.b * kH, zt = pel(0, 86, -.1).z, R = Math.max(P.lens.thighFinished / (2 * Math.PI), section('thigh', mu).a + 2.5) + 1;
    // 脚の円柱の中心は、股関節 → 膝 → 足首の線に沿わせる（立ち姿でも膝は少し前に出ている）
    const legC = {};
    for (const [k, s] of [['L', 1], ['R', -1]]) { const h = wp(G.legs[s].femur), kn = wp(G.legs[s].tibia), an = wp(G.legs[s].rear);
      legC[k] = y => { const q = y > kn.y ? h.clone().lerp(kn, (h.y - y) / (h.y - kn.y)) : kn.clone().lerp(an, Math.min(1.2, (kn.y - y) / (kn.y - an.y))); return q.add(new V3(s * 1.2, 0, 0)); }; }
    const put = (k, i, q) => { const p = P_(k, i); pos[3 * p] += q.x; pos[3 * p + 1] += q.y; pos[3 * p + 2] += q.z; cnt[p]++; };
    const sm = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
    for (const k of ['frontL', 'frontR', 'backL', 'backR']) {
      const out = P.pieces[k].outline, front = k.startsWith('front'), left = k.endsWith('L');
      M.pieces[k].verts.forEach(([x, y], i) => {
        const [lo, hi] = rowRange(out, y), u = (x - lo) / (hi - lo);
        // 腰の楕円の角度（前中心 0、左脇 π/2、後ろ π）
        const phi = front ? (left ? u : u - 1) * Math.PI / 2 : (left ? Math.PI / 2 + u * Math.PI / 2 : Math.PI + u * Math.PI / 2);
        const T = new V3(At * Math.sin(phi), m.waistH + y, zt + Bt * Math.cos(phi));
        // 脚の円柱の角度（前 0、外 ±π/2）
        const psi = front ? (u - .5) * Math.PI : Math.PI / 2 + u * Math.PI, c = legC[left ? 'L' : 'R'](m.waistH + y);
        const Lg = new V3(c.x + R * Math.sin(psi), m.waistH + y, c.z + R * Math.cos(psi));
        put(k, i, Lg.lerp(T, sm(P.Y.crotch - 3, P.Y.crotch + 6, y)));
      });
    }
    for (const pn of pins) pos[3 * pn.p] = pos[3 * pn.p + 1] = pos[3 * pn.p + 2] = cnt[pn.p] = 0;
    const tq = v(); for (const pn of pins) { pinPos(pn, tq); pos[3 * pn.p] = tq.x; pos[3 * pn.p + 1] = tq.y; pos[3 * pn.p + 2] = tq.z; cnt[pn.p] = 1; }
    for (let p = 0; p < N; p++) if (cnt[p] > 1) for (let c = 0; c < 3; c++) pos[3 * p + c] /= cnt[p];
    prev.set(pos);
    inv.fill(1); for (const pn of pins) inv[pn.p] = 0;
    geodesic(); saveM();
  }

  /* ---------- 1ステップ ---------- */
  // 胴と脚の当たり形状は股のあたりで重なるので、2回まわして重なりの外へ出す
  function collide(fric) {
    for (let p = 0; p < N; p++) {
      if (!inv[p]) continue;
      let x = pos[3 * p], y = pos[3 * p + 1], z = pos[3 * p + 2], hit = false;
      for (let pass = 0; pass < 2; pass++) {
      const e = sliceAt(x, y, z);
      if (e) {
        const dx = x - e.cx, dy = y - e.cy, dz = z - e.cz, lx = dx * e.ex + dy * e.ey + dz * e.ez, lz = dx * e.zx + dy * e.zy + dz * e.zz;
        const k = (lx / e.A) ** 2 + (lz / e.B) ** 2;
        if (k < 1 && k > 1e-6) { const f = 1 / Math.sqrt(k) - 1; x += (e.ex * lx + e.zx * lz) * f; y += (e.ey * lx + e.zy * lz) * f; z += (e.ez * lx + e.zz * lz) * f; hit = true; }
      }
      for (const [a, b] of cones) {
        const c = coneDist(a, b, x, y, z);
        if (c.d < 0) { x -= c.nx * c.d; y -= c.ny * c.d; z -= c.nz * c.d; hit = true; }
      }
      }
      if (y < GAP) { y = GAP; hit = true; }
      if (hit) {
        pos[3 * p] = x; pos[3 * p + 1] = y; pos[3 * p + 2] = z;
        if (fric) for (let c = 0; c < 3; c++) prev[3 * p + c] += (pos[3 * p + c] - prev[3 * p + c]) * fric;
      }
    }
  }
  function solve(C, k) {
    for (let i = 0; i < C.length; i += 3) {
      const a = 3 * C[i], b = 3 * C[i + 1], wa = inv[C[i]], wb = inv[C[i + 1]], w = wa + wb; if (!w) continue;
      const dx = pos[b] - pos[a], dy = pos[b + 1] - pos[a + 1], dz = pos[b + 2] - pos[a + 2], L = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1e-9;
      const f = (L - C[i + 2]) / (L * w) * k;
      pos[a] += dx * f * wa; pos[a + 1] += dy * f * wa; pos[a + 2] += dz * f * wa;
      pos[b] -= dx * f * wb; pos[b + 1] -= dy * f * wb; pos[b + 2] -= dz * f * wb;
    }
  }
  const pinT = [];
  // 布どうしの衝突：となり合わない点どうしを THICK より近づけない（空間ハッシュ）
  const THICK = Math.max(1.8, m.spacing * .72), CELL = THICK;
  const nbr = new Set(); for (const e of edges.values()) nbr.add(e.a * N + e.b);
  for (let i = 0; i < BD.length; i += 3) { const a = BD[i], b = BD[i + 1]; nbr.add(Math.min(a, b) * N + Math.max(a, b)); }
  const HS = 4096, head = new Int32Array(HS), next = new Int32Array(N);
  const hk = (i, j, k) => (((i * 73856093) ^ (j * 19349663) ^ (k * 83492791)) >>> 0) % HS;
  let selfHits = 0, selfOn = true;
  function selfCollide(fric) {
    if (!selfOn) return;
    head.fill(-1);
    for (let p = 0; p < N; p++) { const h = hk(Math.floor(pos[3 * p] / CELL), Math.floor(pos[3 * p + 1] / CELL), Math.floor(pos[3 * p + 2] / CELL)); next[p] = head[h]; head[h] = p; }
    const D2 = THICK * THICK; let hits = 0;
    for (let p = 0; p < N; p++) {
      const j = 3 * p, ci = Math.floor(pos[j] / CELL), cj = Math.floor(pos[j + 1] / CELL), ck = Math.floor(pos[j + 2] / CELL);
      for (let di = -1; di <= 1; di++) for (let dj = -1; dj <= 1; dj++) for (let dk = -1; dk <= 1; dk++) {
        for (let q = head[hk(ci + di, cj + dj, ck + dk)]; q >= 0; q = next[q]) {
          if (q <= p) continue;
          const k = 3 * q, dx = pos[k] - pos[j], dy = pos[k + 1] - pos[j + 1], dz = pos[k + 2] - pos[j + 2], d2 = dx * dx + dy * dy + dz * dz;
          if (d2 >= D2 || nbr.has(p * N + q)) continue;
          const wa = inv[p], wb = inv[q], w = wa + wb; if (!w) continue;
          const d = Math.sqrt(d2) || 1e-6, f = (THICK - d) / (d * w);
          pos[j] -= dx * f * wa; pos[j + 1] -= dy * f * wa; pos[j + 2] -= dz * f * wa;
          pos[k] += dx * f * wb; pos[k + 1] += dy * f * wb; pos[k + 2] += dz * f * wb;
          if (fric) for (let c = 0; c < 3; c++) { const va = pos[j + c] - prev[j + c], vb = pos[k + c] - prev[k + c], mm = (va * wa + vb * wb) / w;
            prev[j + c] += (va - mm) * fric * (wa > 0); prev[k + c] += (vb - mm) * fric * (wb > 0); }
          hits++;
        }
      }
    }
    selfHits = hits;
  }
  function tether() {
    for (let p = 0; p < N; p++) {
      const k = geo_p[p]; if (k < 0 || !inv[p]) continue;
      const q = pinT[k], j = 3 * p, dx = pos[j] - q.x, dy = pos[j + 1] - q.y, dz = pos[j + 2] - q.z, L = Math.sqrt(dx * dx + dy * dy + dz * dz), R = geo_d[p] * 1.1 + 1.5;   // お尻のふくらみをまわる分、まっすぐの距離に余裕を持たせる
      if (L > R) { const f = R / L; pos[j] = q.x + dx * f; pos[j + 1] = q.y + dy * f; pos[j + 2] = q.z + dz * f; }
    }
  }
  /* ---------- 着た形へ戻す力（皮膚のように骨に付けた「着た形」） ---------- */
  // 立ち姿で落ち着いた形を、近い2本の骨に重みで結び付けて覚える（線形ブレンドスキニング）。
  // 毎ステップ、今の骨の位置から出した「着た形」へ少しだけ引き戻す。しゃがむたびにずり上がった布や、
  // 脚が布を突き抜けて絡んだ状態が積み重ならない。ひどく絡んだら、着た形に置き直して布どうしの当たりを少し切る。
  const PULL = .02, rest = new Float32Array(N * 3), bw = new Float32Array(N * 2), bb = new Int32Array(N * 2).fill(-1), tgt = new Float32Array(N * 3);
  let Mrest = [], bound = false, bad = 0, resets = 0, calm = 0, stepN = 0, lost = 0, LOST = .01, cool = 0;
  function boneDist(x, y, z) { // 骨ごとの表面からの距離
    const d = new Float64Array(bones.length).fill(Infinity);
    const e = sliceAt(x, y, z);
    if (e) { const dx = x - e.cx, dy = y - e.cy, dz = z - e.cz, lx = dx * e.ex + dy * e.ey + dz * e.ez, lz = dx * e.zx + dy * e.zy + dz * e.zz;
      d[e.bi] = Math.min(d[e.bi], (Math.sqrt((lx / e.A) ** 2 + (lz / e.B) ** 2) - 1) * Math.min(e.A, e.B)); }
    else { const top = slices[0].C.y; if (y > top) d[slices[0].bi] = y - top; }
    for (const [a, b] of cones) { const c = coneDist(a, b, x, y, z), bi = c.t < .5 ? a.bi : b.bi; d[bi] = Math.min(d[bi], c.d); }
    return d;
  }
  function settle() {
    updateProxies();
    rest.set(pos); Mrest = bones.map(b => b.matrixWorld.clone().invert());
    for (let p = 0; p < N; p++) {
      const d = boneDist(pos[3 * p], pos[3 * p + 1], pos[3 * p + 2]);
      const o = [...d.keys()].filter(i => Number.isFinite(d[i])).sort((i, j) => d[i] - d[j]).slice(0, 2);
      if (!o.length) { bb[2 * p] = 0; bw[2 * p] = 1; continue; }
      // 2本目の骨は、1本目とほぼ同じ近さのときだけ効く（境目でなめらかに）
      const w1 = o.length > 1 ? Math.exp(-Math.max(0, d[o[1]] - d[o[0]]) / 3) : 0, sw = 1 + w1;
      bb[2 * p] = o[0]; bw[2 * p] = 1 / sw; bb[2 * p + 1] = o.length > 1 ? o[1] : -1; bw[2 * p + 1] = w1 / sw;
    }
    bound = true; bad = 0;
  }
  function skinTargets() {
    const Ms = bones.map((b, i) => new THREE.Matrix4().multiplyMatrices(b.matrixWorld, Mrest[i]).elements);
    for (let p = 0; p < N; p++) {
      const j = 3 * p, x = rest[j], y = rest[j + 1], z = rest[j + 2]; let tx = 0, ty = 0, tz = 0;
      for (let k = 0; k < 2; k++) { const bi = bb[2 * p + k]; if (bi < 0) continue; const e = Ms[bi], w = bw[2 * p + k];
        tx += w * (e[0] * x + e[4] * y + e[8] * z + e[12]); ty += w * (e[1] * x + e[5] * y + e[9] * z + e[13]); tz += w * (e[2] * x + e[6] * y + e[10] * z + e[14]); }
      tgt[j] = tx; tgt[j + 1] = ty; tgt[j + 2] = tz;
    }
  }
  function redrape() { // 着た形に置き直す
    for (let p = 0; p < N; p++) if (inv[p]) for (let c = 0; c < 3; c++) pos[3 * p + c] = prev[3 * p + c] = tgt[3 * p + c];
    calm = 120; resets++; bad = 0;
  }

  function step(dt, it = 7, g = 981) {
    updateProxies();
    while (pinT.length < pins.length) pinT.push(v());
    pins.forEach((pn, i) => pinPos(pn, pinT[i]));
    if (bound) skinTargets();
    const damp = .985, gy = -g * dt * dt, pull = bound ? PULL : 0;
    for (let p = 0; p < N; p++) {
      if (!inv[p]) continue;
      for (let c = 0; c < 3; c++) { const i = 3 * p + c, vel = (pos[i] - prev[i]) * damp; prev[i] = pos[i]; pos[i] += vel + (c === 1 ? gy : 0) + (tgt[i] - pos[i]) * pull; }
    }
    pins.forEach((pn, i) => { const j = 3 * pn.p; prev[j] = pos[j]; prev[j + 1] = pos[j + 1]; prev[j + 2] = pos[j + 2]; pos[j] = pinT[i].x; pos[j + 1] = pinT[i].y; pos[j + 2] = pinT[i].z; });
    const self = selfOn && calm <= 0;
    for (let k = 0; k < it; k++) {
      solve(ST, 1); solve(BD, .1); tether();
      if (k === (it >> 1)) { collide(0); if (self) selfCollide(0); }
    }
    if (self) selfCollide(.3); else selfHits = 0;
    collide(.3);
    if (calm > 0) calm--;
    // 絡みの見張り：着た形から 12cm 以上はぐれた点が 1% を超えた状態が 0.5 秒続いたら置き直す
    // （きつい姿勢で布が伸びるのは正しいので、伸びではなく「はぐれ」で見る）
    if (bound && ++stepN % 15 === 0) { lost = 0; for (let p = 0; p < N; p++) { const j = 3 * p; if ((pos[j] - tgt[j]) ** 2 + (pos[j + 1] - tgt[j + 1]) ** 2 + (pos[j + 2] - tgt[j + 2]) ** 2 > 144) lost++; }
      bad = lost > N * LOST ? bad + 1 : 0; if (bad >= 4 && cool <= 0) { redrape(); cool = 600; } }
    if (cool > 0) cool--; // 置き直しは5秒に1回まで（型紙が届かない無理な姿勢で置き直しを繰り返さない）
  }
  function measure() { // いちばん伸びている辺（%）
    let mx = 0; for (let i = 0; i < ST.length; i += 3) { const a = 3 * ST[i], b = 3 * ST[i + 1]; const L = Math.hypot(pos[b] - pos[a], pos[b + 1] - pos[a + 1], pos[b + 2] - pos[a + 2]); mx = Math.max(mx, L / ST[i + 2]); }
    return (mx - 1) * 100;
  }
  function stretchStats() { const r = []; for (let i = 0; i < ST.length; i += 3) { const a = 3 * ST[i], b = 3 * ST[i + 1]; r.push(Math.hypot(pos[b] - pos[a], pos[b + 1] - pos[a + 1], pos[b + 2] - pos[a + 2]) / ST[i + 2]); }
    r.sort((x, y) => x - y); const q = f => (r[Math.floor(f * (r.length - 1))] - 1) * 100; return { p50: q(.5), p99: q(.99), max: q(1), over20: r.filter(x => x > 1.2).length }; }
  function worst() { let mx = 0, at = -1; for (let i = 0; i < ST.length; i += 3) { const a = 3 * ST[i], b = 3 * ST[i + 1]; const r = Math.hypot(pos[b] - pos[a], pos[b + 1] - pos[a + 1], pos[b + 2] - pos[a + 2]) / ST[i + 2]; if (r > mx) { mx = r; at = i; } }
    return { r: mx, a: ST[at], b: ST[at + 1], L: ST[at + 2], pa: [pos[3 * ST[at]], pos[3 * ST[at] + 1], pos[3 * ST[at] + 2]], pinA: !inv[ST[at]], pinB: !inv[ST[at + 1]] }; }
  // 股の縫い目のいちばん低い点の高さ（床から）
  const forkIds = M.seams.filter(s => s.id === 'C' || s.id === "C'").flatMap(s => s.pairs.map(([a]) => P_(s.pa, a)));
  const crotchY = () => Math.min(...forkIds.map(p => pos[3 * p + 1]));

  /* ---------- 描画用 ---------- */
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setIndex(tris.flat());
  const seamLines = M.seams.map(s => ({ kind: P.edges[s.a].kind, ids: s.pairs.map(([a]) => P_(s.pa, a)) }));
  const openLines = Object.values(P.edges).filter(e => e.kind === 'open').map(e => ({ ids: M.pieces[e.piece].edgeIdx[e.id].map(i => P_(e.piece, i)) }));

  return {
    N, tris: tris.length, geo, pos, seamLines, openLines, pins, slices: () => slices, cones: () => cones,
    bind, initShape, settle, step, measure, get resets() { return resets; }, get lost() { return lost; }, worst, stretchStats, origin: p => { const out = []; for (const k of keys) M.pieces[k].verts.forEach((q, i) => { if (P_(k, i) === p) out.push(k + ':' + q.map(x => x.toFixed(1))); }); return out; }, updateProxies, crotchY, get selfHits() { return selfHits; },
    set selfOn(b) { selfOn = b; },
  };
}
