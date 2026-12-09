// Tシャツの布の計算（PBD）。型紙の網目を縫い目でつなぎ、肩線だけを骨に留めて垂らす。
// 単位 cm、秒。Three.js は呼ぶ側から受け取る。
// 1ステップ：重力で動かす → 肩線のピンを骨に合わせる → 伸び・曲げの拘束を数回解く（途中で当たり形状の外へ押し出す）。

export const MUSCLE0 = 3; // 筋肉の厚みの既定値（cm）
const follow = .35;         // 体から離れた布でも、骨の動きをこれだけは移す
const SEAM_BACK = 4;        // 肩線を骨の稜線より少し後ろに置く（首の付け根の輪は後ろが深い）

export function createCloth(THREE, P, M, G) {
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

  /* ---------- 骨にくっつく当たり形状 ---------- */
  const wp = o => o.getWorldPosition(v()), wq = o => o.getWorldQuaternion(new THREE.Quaternion());
  // 胴：高さごとの楕円（骨の座標に固定）。a 横半径、b 前後半径、m 筋肉の厚みで太る割合
  const SL = [[84, 16.5, 12.5, -2, 'pelvis', .1], [95, 16, 12.5, -2, 'pelvis', .1], [104, 14, 10, -3.5, 'L3', .1], [113, 14.5, 10.5, -3.5, 'L1', .15],
    [121, 15.4, 12, -3.5, 'T10', .1], [129, 15.6, 12.5, -3.5, 'T7', .1], [136, 15, 11.2, -4.6, 'T4', .2], [141, 13, 8.4, -5.8, 'T1', .6], [145.5, 6.6, 6, -5, 'C7', .5], [153, 5.2, 5.2, -3.5, 'C4', 0]];
  const bone = n => (n === 'pelvis' ? G.pelvis : G.V[n]);
  let slices, muscle = MUSCLE0;
  function bindSlices() { // 今の姿勢（立ち姿）を基準に骨の局所座標で覚える
    G.root.updateMatrixWorld(true);
    slices = SL.map(([y, a, b, cz, bn, m]) => {
      const B = bone(bn), qi = wq(B).invert();
      return { B, bi: boneIx(B), c: B.worldToLocal(new V3(0, y, cz)), ex: new V3(1, 0, 0).applyQuaternion(qi), ez: new V3(0, 0, 1).applyQuaternion(qi), a, b, m, C: v(), X: v(), Z: v() };
    });
    scapL = {};
    // 肩甲骨の板（立ち姿で測った位置）：内側縁と肩甲棘の2本のカプセル
    for (const sd of [1, -1]) { const S = G.side[sd].S, L = (x, y, z) => S.worldToLocal(new V3(sd * x, y, z));
      scapL[sd] = [[L(9, 138.5, -11.8), L(11.6, 127, -12.2)], [L(9.5, 138, -11.3), L(18, 138.5, -8.5)]]; }
    updateProxies(); saveM();
  }
  // 骨の動き：前のステップからの変化 D = M新 · M旧⁻¹
  let Mold = [], Dm = [];
  function saveM() { Mold = bones.map(b => b.matrixWorld.clone()); }
  function boneDelta() {
    const inv4 = new THREE.Matrix4();
    Dm = bones.map((b, i) => { const m = Mold[i] ? b.matrixWorld.clone().multiply(inv4.copy(Mold[i]).invert()) : new THREE.Matrix4(); return m.elements; });
    saveM();
  }
  // 点にいちばん近い当たり形状：[骨の番号, 表面からの距離]
  function nearest(x, y, z) {
    let bi = -1, bd = Infinity;
    for (let i = 0; i < slices.length - 1; i++) {
      const s0 = slices[i], s1 = slices[i + 1];
      const ax = s1.C.x - s0.C.x, ay = s1.C.y - s0.C.y, az = s1.C.z - s0.C.z, al = ax * ax + ay * ay + az * az;
      const t = ((x - s0.C.x) * ax + (y - s0.C.y) * ay + (z - s0.C.z) * az) / al;
      if (t < 0 || t > 1) continue;
      const dx = x - s0.C.x - ax * t, dy = y - s0.C.y - ay * t, dz = z - s0.C.z - az * t;
      const lx = dx * s0.X.x + dy * s0.X.y + dz * s0.X.z, lz = dx * s0.Z.x + dy * s0.Z.y + dz * s0.Z.z;
      const A = s0.A + (s1.A - s0.A) * t, B = s0.Bb + (s1.Bb - s0.Bb) * t, k = Math.sqrt((lx / A) ** 2 + (lz / B) ** 2);
      bd = (k - 1) * Math.min(A, B); bi = t < .5 ? s0.bi : s1.bi; break;
    }
    for (const [a, b, r, ci] of caps) {
      const bx = b.x - a.x, by = b.y - a.y, bz = b.z - a.z, bl = bx * bx + by * by + bz * bz;
      let t = bl ? ((x - a.x) * bx + (y - a.y) * by + (z - a.z) * bz) / bl : 0; t = t < 0 ? 0 : t > 1 ? 1 : t;
      const d = Math.hypot(x - a.x - bx * t, y - a.y - by * t, z - a.z - bz * t) - r;
      if (d < bd) { bd = d; bi = ci; }
    }
    return [bi, bd];
  }
  // 骨の一覧（布の点はいちばん近い当たり形状の骨について動く）
  const bones = [], boneIx = o => { let i = bones.indexOf(o); if (i < 0) { i = bones.length; bones.push(o); } return i; };
  const caps = []; // [p0, p1, r, 骨の番号]
  let scapL;
  function updateProxies() {
    for (const s of slices) { const q = wq(s.B); s.C.copy(s.c); s.B.localToWorld(s.C); s.X.copy(s.ex).applyQuaternion(q); s.Z.copy(s.ez).applyQuaternion(q); s.A = s.a + s.m * muscle * .25; s.Bb = s.b + s.m * muscle * .2; }
    caps.length = 0;
    for (const sd of [1, -1]) {
      const S = G.side[sd], h = wp(S.hum), e = wp(S.elbow), w = wp(S.hand);
      caps.push([h, h, 4.6 + muscle * .35, boneIx(S.hum)]);   // 肩（三角筋）
      caps.push([h, e, 3.6 + muscle * .2, boneIx(S.hum)]);    // 上腕
      caps.push([e, w, 3.2, boneIx(S.elbow)]);                // 前腕
      for (const [a, b] of scapL[sd])                          // 肩甲骨（筋肉の厚み込み）
        caps.push([S.S.localToWorld(a.clone()), S.S.localToWorld(b.clone()), 2.2 + muscle * .25, boneIx(S.S), slices[6]]); // 胴のふくらみ：外へだけ押す
    }
  }

  /* ---------- 肩線のピン ---------- */
  // 縫い目 A の点を、頸側点 → 肩先点の線に、型紙の x（前中心からの距離）で並べる。筋肉の厚みの分だけ首側を持ち上げる。
  const pins = [];
  for (const sd of ['L', 'R']) {
    const idx = M.pieces.front.edgeIdx['F.A.' + sd];
    const xs = idx.map(i => Math.abs(M.pieces.front.verts[i][0])), x0 = Math.min(...xs), x1 = Math.max(...xs);
    // 首側の6割は骨に固定、肩先側は柔らかいばね（腕を上げると三角筋の上に乗り上げられる）
    for (const i of idx) { const x = Math.abs(M.pieces.front.verts[i][0]); pins.push({ p: P_('front', i), x, s: sd, soft: (x - x0) / (x1 - x0) > .6 }); }
  }
  const pinPos = (pn, out) => {
    const snp = wp(G.pins[pn.s === 'L' ? 'SNPl' : 'SNPr']), sp = wp(G.pins[pn.s === 'L' ? 'SPl' : 'SPr']);
    const dir = sp.clone().sub(snp), L = dir.length(); dir.divideScalar(L);
    const up = new V3(0, 1, 0).applyQuaternion(wq(G.V.T1));
    const u = (pn.x - Math.abs(snp.x - wp(G.V.T1).x)) ; // 頸側点からの距離（型紙の衿ぐりは首より広い）
    const back = new V3(0, 0, -1).applyQuaternion(wq(G.V.T1));
    return out.copy(snp).addScaledVector(dir, u).addScaledVector(up, muscle * Math.max(0, 1 - u / L) + .4).addScaledVector(back, SEAM_BACK);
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
    const snp = wp(G.pins.SNPl), ytop = snp.y + muscle + 1.5, A = 18.2, B = 15, cz = -4;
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
      let x = pos[3 * p], y = pos[3 * p + 1], z = pos[3 * p + 2], hit = false;
      // 胴の楕円：隣り合う2枚の間を補間
      for (let i = 0; i < slices.length - 1; i++) {
        const s0 = slices[i], s1 = slices[i + 1];
        const ax = s1.C.x - s0.C.x, ay = s1.C.y - s0.C.y, az = s1.C.z - s0.C.z, al = ax * ax + ay * ay + az * az;
        const t = ((x - s0.C.x) * ax + (y - s0.C.y) * ay + (z - s0.C.z) * az) / al;
        if (t < 0 || t > 1) continue;
        const cx = s0.C.x + ax * t, cy = s0.C.y + ay * t, cz = s0.C.z + az * t;
        const ex = s0.X.x + (s1.X.x - s0.X.x) * t, ey = s0.X.y + (s1.X.y - s0.X.y) * t, ez = s0.X.z + (s1.X.z - s0.X.z) * t;
        const zx = s0.Z.x + (s1.Z.x - s0.Z.x) * t, zy = s0.Z.y + (s1.Z.y - s0.Z.y) * t, zz = s0.Z.z + (s1.Z.z - s0.Z.z) * t;
        const A = s0.A + (s1.A - s0.A) * t, B = s0.Bb + (s1.Bb - s0.Bb) * t;
        const dx = x - cx, dy = y - cy, dz = z - cz, lx = dx * ex + dy * ey + dz * ez, lz = dx * zx + dy * zy + dz * zz;
        const k = (lx / A) ** 2 + (lz / B) ** 2;
        if (k < 1 && k > 1e-6) { const f = 1 / Math.sqrt(k) - 1; x += (ex * lx + zx * lz) * f; y += (ey * lx + zy * lz) * f; z += (ez * lx + zz * lz) * f; hit = true; }
        break;
      }
      for (const [a, b, r, , bump] of caps) {
        const bx = b.x - a.x, by = b.y - a.y, bz = b.z - a.z, bl = bx * bx + by * by + bz * bz;
        for (let rep = 0; rep < (bump ? 3 : 1); rep++) {
          let t = bl ? ((x - a.x) * bx + (y - a.y) * by + (z - a.z) * bz) / bl : 0; t = t < 0 ? 0 : t > 1 ? 1 : t;
          const dx = x - a.x - bx * t, dy = y - a.y - by * t, dz = z - a.z - bz * t, dl = Math.sqrt(dx * dx + dy * dy + dz * dz);
          if (!(dl < r && dl > 1e-6)) break;
          hit = true;
          if (!bump) { const f = r / dl - 1; x += dx * f; y += dy * f; z += dz * f; break; }
          // 胴の上のふくらみ：胴の中心から外向きにだけ押し出す（布が板の下にもぐらない）
          const cx = x - bump.C.x, cy = y - bump.C.y, cz = z - bump.C.z;
          const lx = cx * bump.X.x + cy * bump.X.y + cz * bump.X.z, lz = cx * bump.Z.x + cy * bump.Z.y + cz * bump.Z.z, ll = Math.hypot(lx, lz) || 1;
          const ox = (bump.X.x * lx + bump.Z.x * lz) / ll, oy = (bump.X.y * lx + bump.Z.y * lz) / ll, oz = (bump.X.z * lx + bump.Z.z * lz) / ll;
          const s = r - dl + .05; x += ox * s; y += oy * s; z += oz * s;
        }
      }
      if (hit) {
        pos[3 * p] = x; pos[3 * p + 1] = y; pos[3 * p + 2] = z;
        if (fric) for (let c = 0; c < 3; c++) prev[3 * p + c] += (pos[3 * p + c] - prev[3 * p + c]) * fric; // 摩擦：接している点の速さを落とす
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

  /* ---------- 描画用 ---------- */
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setIndex(tris.flat());
  // 縫い目の線（粒子の並び）
  const seamLines = M.seams.map(s => ({ kind: P.edges[s.a].kind, ids: s.pairs.map(([a]) => P_(s.pa, a)) }));
  const openLines = Object.values(P.edges).filter(e => e.kind === 'open').map(e => ({ ids: M.pieces[e.piece].edgeIdx[e.id].map(i => P_(e.piece, i)) }));

  return {
    N, tris: tris.length, geo, pos, seamLines, openLines, pins, slices: () => slices, caps,
    bindSlices, initShape, step, measure, updateProxies, get selfHits() { return selfHits; },
    setMuscle(t) { muscle = t; }, get muscle() { return muscle; },
  };
}
