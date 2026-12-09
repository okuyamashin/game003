// Tシャツの布の計算（PBD）— three/tshirt/cloth.js を、当たり形状だけ「肉のパーツ」に差し替えたもの。
// 楕円の積み重ね・カプセル・肩甲骨の板の代わりに、flesh.js の collider（部品の輪の表）に当てる。
// 肩線のピンも「筋肉の厚み」の値ではなく、骨の線から肉の表面の上に出るまで持ち上げて決める。
// 単位 cm、秒。Three.js は呼ぶ側から受け取る。
// 1ステップ：重力で動かす → 肩線のピンを骨に合わせる → 伸び・曲げの拘束を数回解く（途中で当たり形状の外へ押し出す）。

const MARGIN = .5;          // 布と肉の間に空ける距離（布の厚みの半分ほど）
const follow = .35;         // 体から離れた布でも、骨の動きをこれだけは移す
const SEAM_BACK = 4;        // 肩線を骨の稜線より少し後ろに置く（首の付け根の輪は後ろが深い）

export function createCloth(THREE, P, M, G, C) {
  const V3 = THREE.Vector3, v = () => new V3();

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

  /* ---------- 当たり形状＝肉のパーツ ---------- */
  const wp = o => o.getWorldPosition(v()), wq = o => o.getWorldQuaternion(new THREE.Quaternion());
  const bones = C.bones;
  // 骨の動き：前のステップからの変化 D = M新 · M旧⁻¹
  let Mold = [], Dm = [];
  function saveM() { Mold = bones.map(b => b.matrixWorld.clone()); }
  function boneDelta() {
    const inv4 = new THREE.Matrix4();
    Dm = bones.map((b, i) => { const m = Mold[i] ? b.matrixWorld.clone().multiply(inv4.copy(Mold[i]).invert()) : new THREE.Matrix4(); return m.elements; });
    saveM();
  }
  const nearest = (x, y, z) => C.nearest(x, y, z); // [骨の番号, 表面からの距離]
  function updateProxies() { C.update(); }
  function bindSlices() { G.root.updateMatrixWorld(true); updateProxies(); saveM(); }

  /* ---------- 肩線のピン ---------- */
  // 縫い目 A の点を、頸側点 → 肩先点の線に、型紙の x（前中心からの距離）で並べる。筋肉の厚みの分だけ首側を持ち上げる。
  const pins = [];
  for (const sd of ['L', 'R']) {
    const idx = M.pieces.front.edgeIdx['F.A.' + sd];
    const xs = idx.map(i => Math.abs(M.pieces.front.verts[i][0])), x0 = Math.min(...xs), x1 = Math.max(...xs);
    // 首側の6割は骨に固定、肩先側は柔らかいばね（腕を上げると三角筋の上に乗り上げられる）
    for (const i of idx) { const x = Math.abs(M.pieces.front.verts[i][0]); pins.push({ p: P_('front', i), x, s: sd, soft: (x - x0) / (x1 - x0) > .6 }); }
  }
  const pp = new Float64Array(3);
  const pinPos = (pn, out) => {
    const snp = wp(G.pins[pn.s === 'L' ? 'SNPl' : 'SNPr']), sp = wp(G.pins[pn.s === 'L' ? 'SPl' : 'SPr']);
    const dir = sp.clone().sub(snp), L = dir.length(); dir.divideScalar(L);
    const up = new V3(0, 1, 0).applyQuaternion(wq(G.V.T1));
    const u = (pn.x - Math.abs(snp.x - wp(G.V.T1).x)); // 頸側点からの距離（型紙の衿ぐりは首より広い）
    const back = new V3(0, 0, -1).applyQuaternion(wq(G.V.T1));
    out.copy(snp).addScaledVector(dir, u).addScaledVector(back, SEAM_BACK).addScaledVector(up, .4);
    // 肉（僧帽筋・三角筋の部品）の表面の外へ、面の向きに押し出す（首の横では横へ、肩の上では上へ）
    pp[0] = out.x; pp[1] = out.y; pp[2] = out.z;
    for (let k = 0; k < 4; k++) if (!C.push(pp, 0, .6)) break;
    return out.set(pp[0], pp[1], pp[2]);
  };

  // 遠くからの綱（long range attachment）：どの点も、いちばん近いピンから布の上の道のり以上には離れない。重さで布が伸びきるのを防ぐ。
  const geo_d = new Float64Array(N).fill(Infinity), geo_p = new Int32Array(N).fill(-1);
  {
    const adj = Array.from({ length: N }, () => []);
    for (const e of edges.values()) { adj[e.a].push(e.b, e.L); adj[e.b].push(e.a, e.L); }
    const heap = []; // 素朴な優先度つき待ち行列（点は二千ほど）
    pins.forEach((pn, i) => { geo_d[pn.p] = 0; geo_p[pn.p] = i; heap.push([0, pn.p]); });
    while (heap.length) {
      let bi = 0; for (let i = 1; i < heap.length; i++) if (heap[i][0] < heap[bi][0]) bi = i;
      const [d, u] = heap[bi]; heap[bi] = heap[heap.length - 1]; heap.pop();
      if (d > geo_d[u]) continue;
      const a = adj[u]; for (let i = 0; i < a.length; i += 2) { const w = a[i], nd = d + a[i + 1]; if (nd < geo_d[w]) { geo_d[w] = nd; geo_p[w] = geo_p[u]; heap.push([nd, w]); } }
    }
  }

  /* ---------- 最初の形：胴は楕円の筒、袖は腕のまわりの筒 ---------- */
  const pos = new Float32Array(N * 3), prev = new Float32Array(N * 3), inv = new Float32Array(N).fill(1), cnt = new Float32Array(N);
  function initShape() {
    pos.fill(0); cnt.fill(0);
    const top = Math.max(...pins.filter(p => !p.soft).map(p => pinPos(p, v()).y)), ytop = top + 1.1, k = P.lens.chestFinished / 104, A = 18.2 * k, B = 15 * k, cz = -4;
    // 楕円の弧長の表
    const T = [[0, 0]]; for (let i = 1; i <= 400; i++) { const f = Math.PI * i / 400, g = Math.PI * (i - 1) / 400; T.push([f, T[i - 1][1] + Math.hypot(A * (Math.sin(f) - Math.sin(g)), B * (Math.cos(f) - Math.cos(g)))]); }
    const phi = s => { const a = Math.abs(s); let j = 1; while (j < 400 && T[j][1] < a) j++; const t = (a - T[j - 1][1]) / (T[j][1] - T[j - 1][1] || 1); return Math.sign(s) * (T[j - 1][0] + (T[j][0] - T[j - 1][0]) * t); };
    const put = (k, i, x, y, z) => { const p = P_(k, i); pos[3 * p] += x; pos[3 * p + 1] += y; pos[3 * p + 2] += z; cnt[p]++; };
    for (const k of ['front', 'back']) M.pieces[k].verts.forEach(([x, y], i) => {
      const f = (k === 'front' ? 0 : Math.PI) + phi(x);
      put(k, i, A * Math.sin(f), ytop + y, cz + B * Math.cos(f));
    });
    const rs = P.lens.sleeveWidth / (2 * Math.PI), fz = new V3(0, 0, 1);
    for (const [k, sd] of [['sleeveL', 1], ['sleeveR', -1]]) {
      const S = G.side[sd], h = wp(S.hum), e = wp(S.elbow), d = e.clone().sub(h).normalize();
      const u = new V3().crossVectors(d, fz).negate().normalize().multiplyScalar(sd < 0 ? -1 : 1);
      if (u.y < 0) u.negate();
      const end = pinPos(pins.filter(p => p.s === (sd > 0 ? 'L' : 'R')).at(-1), v());
      const O = end.clone().addScaledVector(u, -rs - 1).addScaledVector(d, 1);
      M.pieces[k].verts.forEach(([x, y], i) => {
        const th = x / rs, q = O.clone().addScaledVector(d, -y).addScaledVector(u, (rs + 1) * Math.cos(th)).addScaledVector(fz, -sd * (rs + 1) * Math.sin(th));
        put(k, i, q.x, q.y, q.z);
      });
    }
    for (let p = 0; p < N; p++) for (let c = 0; c < 3; c++) pos[3 * p + c] /= cnt[p];
    prev.set(pos);
    inv.fill(1); for (const pn of pins) if (!pn.soft) inv[pn.p] = 0;
    saveM();
  }

  /* ---------- 1ステップ ---------- */
  const tmp = v(), tq = v(), d3 = v();
  let stretch = 0;
  function collide(fric) {
    for (let p = 0; p < N; p++) {
      if (!inv[p]) continue;
      if (C.push(pos, 3 * p, MARGIN) && fric) for (let c = 0; c < 3; c++) prev[3 * p + c] += (pos[3 * p + c] - prev[3 * p + c]) * fric; // 摩擦
    }
  }
  function solve(K, k) {
    for (let i = 0; i < K.length; i += 3) {
      const a = 3 * K[i], b = 3 * K[i + 1], wa = inv[K[i]], wb = inv[K[i + 1]], w = wa + wb; if (!w) continue;
      const dx = pos[b] - pos[a], dy = pos[b + 1] - pos[a + 1], dz = pos[b + 2] - pos[a + 2], L = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1e-9;
      const f = (L - K[i + 2]) / (L * w) * k;
      pos[a] += dx * f * wa; pos[a + 1] += dy * f * wa; pos[a + 2] += dz * f * wa;
      pos[b] -= dx * f * wb; pos[b + 1] -= dy * f * wb; pos[b + 2] -= dz * f * wb;
    }
  }
  const pinT = pins.map(() => v());
  // 布どうしの衝突：となり合わない点どうしを THICK より近づけない（空間ハッシュ）。
  // 点の間隔は約2cmなので、三角形の真ん中（頂点から約1.15cm）を別の層の点がすり抜けないよう、厚みをそれより大きくとる。
  const THICK = 1.8, CELL = THICK, cellOf = new Int32Array(N), order = new Int32Array(N);
  const nbr = new Set(); for (const e of edges.values()) nbr.add(e.a * N + e.b);
  for (let i = 0; i < BD.length; i += 3) { const a = BD[i], b = BD[i + 1]; nbr.add(Math.min(a, b) * N + Math.max(a, b)); }
  const HS = 4096, head = new Int32Array(HS), next = new Int32Array(N);
  const hk = (i, j, k) => (((i * 73856093) ^ (j * 19349663) ^ (k * 83492791)) >>> 0) % HS;
  let selfHits = 0;
  function selfCollide(fric) {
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
          if (fric) { // 布どうしの摩擦：二点の相対的な動きを少し消す
            for (let c = 0; c < 3; c++) { const va = pos[j + c] - prev[j + c], vb = pos[k + c] - prev[k + c], m = (va * wa + vb * wb) / w;
              prev[j + c] += (va - m) * fric * (wa > 0); prev[k + c] += (vb - m) * fric * (wb > 0); }
          }
          hits++;
        }
      }
    }
    selfHits = hits;
  }
  function softPins() {
    pins.forEach((pn, i) => { if (!pn.soft) return; const j = 3 * pn.p, q = pinT[i]; pos[j] += (q.x - pos[j]) * .2; pos[j + 1] += (q.y - pos[j + 1]) * .2; pos[j + 2] += (q.z - pos[j + 2]) * .2; });
  }
  function tether() {
    for (let p = 0; p < N; p++) {
      const k = geo_p[p]; if (k < 0 || !inv[p]) continue;
      const q = pinT[k], j = 3 * p, dx = pos[j] - q.x, dy = pos[j + 1] - q.y, dz = pos[j + 2] - q.z, L = Math.sqrt(dx * dx + dy * dy + dz * dz), R = geo_d[p] * 1.03;
      if (L > R) { const f = R / L; pos[j] = q.x + dx * f; pos[j + 1] = q.y + dy * f; pos[j + 2] = q.z + dz * f; }
    }
  }
  function step(dt, it = 7, g = 981) {
    updateProxies();
    pins.forEach((pn, i) => pinPos(pn, pinT[i]));
    boneDelta();
    const damp = .985, gy = -g * dt * dt;
    for (let p = 0; p < N; p++) {
      if (!inv[p]) continue;
      // 体の動きについていく：近い骨の動きを、表面に近いほど強く移す（速さは変えない）
      const j = 3 * p, [bi, d] = nearest(pos[j], pos[j + 1], pos[j + 2]);
      if (bi >= 0) {
        const e = Dm[bi], w = Math.min(1, Math.max(follow, 1 - Math.max(0, d) / 8));
        const x = pos[j], y = pos[j + 1], z = pos[j + 2];
        const nx = e[0] * x + e[4] * y + e[8] * z + e[12], ny = e[1] * x + e[5] * y + e[9] * z + e[13], nz = e[2] * x + e[6] * y + e[10] * z + e[14];
        const dx = (nx - x) * w, dy = (ny - y) * w, dz = (nz - z) * w;
        pos[j] += dx; pos[j + 1] += dy; pos[j + 2] += dz; prev[j] += dx; prev[j + 1] += dy; prev[j + 2] += dz;
      }
      for (let c = 0; c < 3; c++) { const i = 3 * p + c, vel = (pos[i] - prev[i]) * damp; prev[i] = pos[i]; pos[i] += vel + (c === 1 ? gy : 0); }
    }
    pins.forEach((pn, i) => { if (pn.soft) return; const j = 3 * pn.p; prev[j] = pos[j]; prev[j + 1] = pos[j + 1]; prev[j + 2] = pos[j + 2]; pos[j] = pinT[i].x; pos[j + 1] = pinT[i].y; pos[j + 2] = pinT[i].z; });
    for (let k = 0; k < it; k++) {
      solve(ST, 1); solve(BD, .12); tether(); softPins();
      if (k === (it >> 1)) { collide(0); selfCollide(0); }
    }
    selfCollide(.3);
    collide(.25);
  }
  function measure() { // いちばん伸びている辺（%）
    let m = 0; for (let i = 0; i < ST.length; i += 3) { const a = 3 * ST[i], b = 3 * ST[i + 1]; const L = Math.hypot(pos[b] - pos[a], pos[b + 1] - pos[a + 1], pos[b + 2] - pos[a + 2]); m = Math.max(m, L / ST[i + 2]); }
    return stretch = (m - 1) * 100;
  }

  function worst(n = 8) { // 伸びている辺（調べる用）：[伸び%, 中点 x, y, z]
    const out = [];
    for (let i = 0; i < ST.length; i += 3) { const a = 3 * ST[i], b = 3 * ST[i + 1]; const L = Math.hypot(pos[b] - pos[a], pos[b + 1] - pos[a + 1], pos[b + 2] - pos[a + 2]); out.push([(L / ST[i + 2] - 1) * 100, (pos[a] + pos[b]) / 2, (pos[a + 1] + pos[b + 1]) / 2, (pos[a + 2] + pos[b + 2]) / 2]); }
    return out.sort((p, q) => q[0] - p[0]).slice(0, n);
  }

  /* ---------- 描画用 ---------- */
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setIndex(tris.flat());
  // 縫い目の線（粒子の並び）
  const seamLines = M.seams.map(s => ({ kind: P.edges[s.a].kind, ids: s.pairs.map(([a]) => P_(s.pa, a)) }));
  const openLines = Object.values(P.edges).filter(e => e.kind === 'open').map(e => ({ ids: M.pieces[e.piece].edgeIdx[e.id].map(i => P_(e.piece, i)) }));

  return {
    N, tris: tris.length, geo, pos, seamLines, openLines, pins,
    bindSlices, initShape, step, measure, worst, updateProxies, get selfHits() { return selfHits; },
  };
}
