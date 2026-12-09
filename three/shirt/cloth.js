// 長袖シャツの布の計算（PBD）。Tシャツの cloth.js と同じ仕組みに、次を足したもの。
//  ・前腕を肘側（肘の骨）と手首側（橈骨）の2本に分ける。手首側は前腕のひねりで回るので、袖口もいっしょに回る。
//  ・手のひら（親指の付け根を含む）の当たり形状。袖口は留めていない輪だが、手のひらより狭いので手を抜けない。
//  ・着た形へ戻す力と置き直し（ズボンと同じ）：絡みが積み重ならない。
//  ・下に着た服（ズボン）の上に重ねる：シャツの点はズボンの布の外側にだけ出す。
// 単位 cm、秒。Three.js は呼ぶ側から受け取る。
// 1ステップ：骨の動きを近くの布に移す → 重力で動かす → 肩線のピンを骨に合わせる → 伸び・曲げ・綱の拘束を数回解く（途中で体・布どうし・下の服との当たり）。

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
  // 袖口の輪の点（左 1・右 −1）
  const cuffSide = new Int8Array(N);
  for (const [sd, k] of [[1, 'L'], [-1, 'R']]) for (const i of M.pieces['sleeve' + k].edgeIdx[`S${k}.hem`]) cuffSide[P_('sleeve' + k, i)] = sd;
  // 袖口のあたりの「つかみ」：袖口から GRIP cm までの点は、前腕のひねりに合わせて手首の軸のまわりに回す（袖口が手首をつかんでいる）
  const GRIP = 8, GRIP_K = .3, grip = [];
  for (const [sd, k] of [[1, 'L'], [-1, 'R']]) M.pieces['sleeve' + k].verts.forEach(([, y], i) => {
    const u = (y + P.m.sleeve) / GRIP; if (u < 1) grip.push(P_('sleeve' + k, i), sd, GRIP_K * (1 - u));
  });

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
  // 胴の楕円の筒：点の高さで隣り合う2枚を補間する。いちばん下の楕円（骨盤）は EXT cm 下まで延ばす（裾が腰から太ももの付け根に掛かる）。
  const EXT = 14, E = { cx: 0, cy: 0, cz: 0, ex: 0, ey: 0, ez: 0, zx: 0, zy: 0, zz: 0, A: 0, B: 0, bi: 0 };
  // 背骨が曲がる所では、前側の点がどちらの区間にも入らない隙間ができる。そのときは、はみ出しのいちばん小さい区間を使う。
  function sliceAt(x, y, z) {
    let bi = -1, bt = 0, bo = .6;
    for (let i = 0; i < slices.length - 1; i++) {
      const s0 = slices[i], s1 = slices[i + 1];
      const ax = s1.C.x - s0.C.x, ay = s1.C.y - s0.C.y, az = s1.C.z - s0.C.z, al = ax * ax + ay * ay + az * az;
      const t = ((x - s0.C.x) * ax + (y - s0.C.y) * ay + (z - s0.C.z) * az) / al;
      const o = t > 1 ? t - 1 : t < 0 ? (i === 0 && t * Math.sqrt(al) > -EXT ? 0 : -t) : 0;
      if (o < bo) { bo = o; bi = i; bt = t > 1 ? 1 : t < 0 && i > 0 ? 0 : t; if (!o) break; }
    }
    if (bi < 0) return null;
    {
      const i = bi, s0 = slices[i], s1 = slices[i + 1];
      const ax = s1.C.x - s0.C.x, ay = s1.C.y - s0.C.y, az = s1.C.z - s0.C.z;
      let t = bt;
      E.cx = s0.C.x + ax * t; E.cy = s0.C.y + ay * t; E.cz = s0.C.z + az * t; t = Math.max(0, t);
      E.ex = s0.X.x + (s1.X.x - s0.X.x) * t; E.ey = s0.X.y + (s1.X.y - s0.X.y) * t; E.ez = s0.X.z + (s1.X.z - s0.X.z) * t;
      E.zx = s0.Z.x + (s1.Z.x - s0.Z.x) * t; E.zy = s0.Z.y + (s1.Z.y - s0.Z.y) * t; E.zz = s0.Z.z + (s1.Z.z - s0.Z.z) * t;
      E.A = s0.A + (s1.A - s0.A) * t; E.B = s0.Bb + (s1.Bb - s0.Bb) * t; E.bi = t < .5 ? s0.bi : s1.bi;
      return E;
    }
  }
  const sliceDist = (e, x, y, z) => { const dx = x - e.cx, dy = y - e.cy, dz = z - e.cz, lx = dx * e.ex + dy * e.ey + dz * e.ez, lz = dx * e.zx + dy * e.zy + dz * e.zz;
    return (Math.sqrt((lx / e.A) ** 2 + (lz / e.B) ** 2) - 1) * Math.min(e.A, e.B); };
  const capDist = ([a, b, r], x, y, z) => {
    const bx = b.x - a.x, by = b.y - a.y, bz = b.z - a.z, bl = bx * bx + by * by + bz * bz;
    let t = bl ? ((x - a.x) * bx + (y - a.y) * by + (z - a.z) * bz) / bl : 0; t = t < 0 ? 0 : t > 1 ? 1 : t;
    return Math.hypot(x - a.x - bx * t, y - a.y - by * t, z - a.z - bz * t) - r;
  };
  // 点にいちばん近い当たり形状：[骨の番号, 表面からの距離]
  function nearest(x, y, z) {
    let bi = -1, bd = Infinity;
    const e = sliceAt(x, y, z); if (e) { bd = sliceDist(e, x, y, z); bi = e.bi; }
    for (const c of caps) { const d = capDist(c, x, y, z); if (d < bd) { bd = d; bi = c[3]; } }
    return [bi, bd];
  }
  // 骨ごとの、表面からいちばん近い距離（着た形を骨に結び付けるとき）
  function boneDist(x, y, z) {
    const d = new Float64Array(bones.length).fill(Infinity);
    const e = sliceAt(x, y, z); if (e) d[e.bi] = sliceDist(e, x, y, z);
    else { const top = slices.at(-1); if (y > top.C.y) d[top.bi] = y - top.C.y; }
    for (const c of caps) d[c[3]] = Math.min(d[c[3]], capDist(c, x, y, z));
    return d;
  }
  // 骨の一覧（布の点はいちばん近い当たり形状の骨について動く）
  const bones = [], boneIx = o => { let i = bones.indexOf(o); if (i < 0) { i = bones.length; bones.push(o); } return i; };
  const caps = []; // [p0, p1, r, 骨の番号]
  let scapL;
  const stop = {}, CUFF_STOP = 3.5;
  function updateProxies() {
    for (const s of slices) { const q = wq(s.B); s.C.copy(s.c); s.B.localToWorld(s.C); s.X.copy(s.ex).applyQuaternion(q); s.Z.copy(s.ez).applyQuaternion(q); s.A = s.a + s.m * muscle * .25; s.Bb = s.b + s.m * muscle * .2; }
    caps.length = 0;
    for (const sd of [1, -1]) {
      const S = G.side[sd], h = wp(S.hum), e = wp(S.elbow), w = wp(S.hand);
      caps.push([h, h, 4.6 + muscle * .35, boneIx(S.hum)]);   // 肩（三角筋）
      caps.push([h, e, 3.6 + muscle * .2, boneIx(S.hum)]);    // 上腕
      // 前腕：肘側の半分は肘の骨、手首側の半分は橈骨に付ける（前腕のひねりで回る）
      const mid = e.clone().lerp(w, .45);
      caps.push([e, mid, 3.4, boneIx(S.elbow)]);
      caps.push([mid, w, 2.75, boneIx(S.rad)]);              // 手首まわり 約17cm
      // 手のひら：小指側と人差し指側の2本と、親指の付け根のふくらみ。まわり 約21cm で、袖口（19cm）はここを抜けない
      const hl = (x, y, z) => S.hand.localToWorld(new V3(sd * x, y, z)), hb = boneIx(S.hand);
      caps.push([hl(.25, -2.4, 2.3), hl(.35, -8.8, 2.4), 1.8, hb]);
      caps.push([hl(.25, -2.4, .2), hl(.35, -9.2, .3), 1.8, hb]);
      caps.push([hl(.25, -2.4, -2.1), hl(.35, -8.4, -2.3), 1.7, hb]);
      caps.push([hl(-.6, -2.0, 2.4), hl(-.7, -5.2, 3.6), 1.7, hb]);
      // 袖口の止まり：手首から手の向きに CUFF_STOP cm（親指の付け根）より先へは、袖口の輪は出られない
      const ax = hl(0, -1, 0).sub(w).normalize(); stop[sd] = { w, ax };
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
  function rowRange(outline, y) { // 型紙の高さ y の横の範囲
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
      // 筒の軸は腕の線の上に置く（肩先のピンの真下）。長袖では軸が腕からずれていると、手首で腕が筒の外に出てしまう
      const O = h.clone().addScaledVector(d, end.clone().sub(h).dot(d) + 1);
      // 袖が腕より長いときは、袖口が手首に来るように袖山より下を縮めて置く（縫う前に袖口が手の先へ出ていると、手で止める試しにならない）
      const reach = wp(S.hand).sub(O).dot(d) + 1, c0 = P.m.capH, k2 = Math.min(1, (reach - c0) / (P.m.sleeve - c0));
      M.pieces[k].verts.forEach(([x, y], i) => {
        const s = -y <= c0 ? -y : c0 + (-y - c0) * k2;
        // 袖の幅は袖口へ細くなるので、高さごとの幅から筒の半径を出して一周に巻く（袖下の縫い目 D が腕の下で出会う）
        const [lo, hi] = y < -c0 ? rowRange(P.pieces[k].outline, y) : [-P.lens.sleeveWidth / 2, P.lens.sleeveWidth / 2];
        const r = (hi - lo) / (2 * Math.PI) + 1, th = (x - (lo + hi) / 2) / (hi - lo) * 2 * Math.PI;
        const q = O.clone().addScaledVector(d, s).addScaledVector(u, r * Math.cos(th)).addScaledVector(fz, -sd * r * Math.sin(th));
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
      // 胴の楕円：隣り合う2枚の間を補間（いちばん下は下へ延ばす）
      const e = sliceAt(x, y, z);
      if (e) {
        const dx = x - e.cx, dy = y - e.cy, dz = z - e.cz, lx = dx * e.ex + dy * e.ey + dz * e.ez, lz = dx * e.zx + dy * e.zy + dz * e.zz;
        const k = (lx / e.A) ** 2 + (lz / e.B) ** 2;
        if (k < 1 && k > 1e-6) { const f = 1 / Math.sqrt(k) - 1; x += (e.ex * lx + e.zx * lz) * f; y += (e.ey * lx + e.zy * lz) * f; z += (e.ez * lx + e.zz * lz) * f; hit = true; }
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
      const cs = cuffSide[p];
      if (cs) { const { w, ax } = stop[cs], o = (x - w.x) * ax.x + (y - w.y) * ax.y + (z - w.z) * ax.z - CUFF_STOP;
        if (o > 0) { x -= ax.x * o; y -= ax.y * o; z -= ax.z * o; hit = true; } }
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
    if (bound) skinTargets();
    const damp = .985, gy = -g * dt * dt, pull = bound ? PULL : 0;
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
      for (let c = 0; c < 3; c++) { const i = 3 * p + c, vel = (pos[i] - prev[i]) * damp; prev[i] = pos[i]; pos[i] += vel + (c === 1 ? gy : 0) + (tgt[i] - pos[i]) * pull; }
    }
    pins.forEach((pn, i) => { if (pn.soft) return; const j = 3 * pn.p; prev[j] = pos[j]; prev[j + 1] = pos[j + 1]; prev[j + 2] = pos[j + 2]; pos[j] = pinT[i].x; pos[j + 1] = pinT[i].y; pos[j + 2] = pinT[i].z; });
    const self = selfOn && calm <= 0;
    if (under) underPrep();
    for (let k = 0; k < it; k++) {
      solve(ST, 1); solve(BD, .12); tether(); softPins();
      if (k === (it >> 1)) { collide(0); if (self) selfCollide(0); if (under) layer(0); }
    }
    if (bound) twistGrip();
    if (self) selfCollide(.3); else selfHits = 0;
    if (under) layer(.3);
    collide(.25);
    if (calm > 0) calm--;
    // 絡みの見張り（ズボンと同じ）：着た形から 12cm 以上はぐれた点が 1% を超えた状態が 0.5 秒続いたら置き直す
    if (bound && ++stepN % 15 === 0) { lost = 0; for (let p = 0; p < N; p++) { const j = 3 * p; if ((pos[j] - tgt[j]) ** 2 + (pos[j + 1] - tgt[j + 1]) ** 2 + (pos[j + 2] - tgt[j + 2]) ** 2 > 144) lost++; }
      bad = lost > N * LOST ? bad + 1 : 0; if (bad >= 4 && cool <= 0) { redrape(); cool = 600; } }
    if (cool > 0) cool--;
  }

  /* ---------- 着た形へ戻す力（ズボンの cloth.js と同じ考え） ---------- */
  // 立ち姿で落ち着いた形を、近い2本の骨に重みで結び付けて覚える（線形ブレンドスキニング）。毎ステップ少しだけ引き戻し、
  // ひどく絡んだら着た形に置き直して布どうしの当たりを少し切る。
  const PULL = .02, rest = new Float32Array(N * 3), bw = new Float32Array(N * 2), bb = new Int32Array(N * 2).fill(-1), tgt = new Float32Array(N * 3);
  let Mrest = [], bound = false, bad = 0, resets = 0, calm = 0, stepN = 0, lost = 0, cool = 0, selfOn = true;
  const LOST = .01;
  function settle() {
    updateProxies();
    rest.set(pos); Mrest = bones.map(b => b.matrixWorld.clone().invert());
    for (let p = 0; p < N; p++) {
      const d = boneDist(pos[3 * p], pos[3 * p + 1], pos[3 * p + 2]);
      const o = [...d.keys()].filter(i => Number.isFinite(d[i])).sort((i, j) => d[i] - d[j]).slice(0, 2);
      if (!o.length) { bb[2 * p] = 0; bw[2 * p] = 1; continue; }
      const w1 = o.length > 1 ? Math.exp(-Math.max(0, d[o[1]] - d[o[0]]) / 3) : 0, sw = 1 + w1;
      bb[2 * p] = o[0]; bw[2 * p] = 1 / sw; bb[2 * p + 1] = o.length > 1 ? o[1] : -1; bw[2 * p + 1] = w1 / sw;
    }
    bound = true; bad = 0; for (const k in cuffRef) delete cuffRef[k];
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
  // 袖口のつかみ：点と着た形を、前腕の軸（肘 → 手首）のまわりの角度で比べ、その差の一部だけ回す（軸に沿った動きと半径は布に任せる）
  function twistGrip() {
    const ax = {}, o = {};
    for (const sd of [1, -1]) { const S = G.side[sd]; o[sd] = wp(S.elbow); ax[sd] = wp(S.hand).sub(o[sd]).normalize(); }
    for (let i = 0; i < grip.length; i += 3) {
      const p = grip[i], sd = grip[i + 1], k = grip[i + 2], a = ax[sd], O = o[sd], j = 3 * p;
      const px = pos[j] - O.x, py = pos[j + 1] - O.y, pz = pos[j + 2] - O.z, pa = px * a.x + py * a.y + pz * a.z;
      const rx = px - pa * a.x, ry = py - pa * a.y, rz = pz - pa * a.z;
      const tx = tgt[j] - O.x, ty = tgt[j + 1] - O.y, tz = tgt[j + 2] - O.z, ta = tx * a.x + ty * a.y + tz * a.z;
      const sx = tx - ta * a.x, sy = ty - ta * a.y, sz = tz - ta * a.z;
      const cx = ry * sz - rz * sy, cy = rz * sx - rx * sz, cz = rx * sy - ry * sx;
      const ang = Math.atan2(cx * a.x + cy * a.y + cz * a.z, rx * sx + ry * sy + rz * sz) * k;
      if (!(Math.abs(ang) > 1e-5)) continue;
      // ロドリゲスの回転（軸 a、角 ang）
      const c = Math.cos(ang), sn = Math.sin(ang), d = (a.x * rx + a.y * ry + a.z * rz) * (1 - c);
      const nx = rx * c + (a.y * rz - a.z * ry) * sn + a.x * d, ny = ry * c + (a.z * rx - a.x * rz) * sn + a.y * d, nz = rz * c + (a.x * ry - a.y * rx) * sn + a.z * d;
      pos[j] += nx - rx; pos[j + 1] += ny - ry; pos[j + 2] += nz - rz;
    }
  }
  function redrape() {
    for (let p = 0; p < N; p++) if (inv[p]) for (let c = 0; c < 3; c++) pos[3 * p + c] = prev[3 * p + c] = tgt[3 * p + c];
    calm = 120; resets++; bad = 0;
  }

  /* ---------- 下に着た服（ズボン）の上に重ねる ---------- */
  // 下の服の点の近くに来たシャツの点を、下の服の面の外向きに LAYER だけ離す。下の服は押し返さない（シャツは軽く、上に乗るだけ）。
  const LAYER = 1.2, UC = 2.4, UHS = 8192, uhead = new Int32Array(UHS);
  let under = null, unext, unrm, usign = 1;
  function setUnder(U) {
    under = U; if (!U) return;
    unext = new Int32Array(U.N); unrm = new Float32Array(U.N * 3);
    underNormals();
    // 面の向き（型紙の表裏）がそろっているかを、腰の高さで外向きと比べて決める
    let dot = 0; const c = G.pelvis.getWorldPosition(v());
    for (let q = 0; q < U.N; q++) { const j = 3 * q; if (Math.abs(U.pos[j + 1] - c.y - 5) > 6) continue; dot += unrm[j] * (U.pos[j] - c.x) + unrm[j + 2] * (U.pos[j + 2] - c.z); }
    usign = dot < 0 ? -1 : 1;
  }
  function underNormals() {
    const P = under.pos, T = under.index; unrm.fill(0);
    for (let i = 0; i < T.length; i += 3) {
      const a = 3 * T[i], b = 3 * T[i + 1], c = 3 * T[i + 2];
      const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2], wx = P[c] - P[a], wy = P[c + 1] - P[a + 1], wz = P[c + 2] - P[a + 2];
      const nx = uy * wz - uz * wy, ny = uz * wx - ux * wz, nz = ux * wy - uy * wx;
      for (const k of [a, b, c]) { unrm[k] += nx; unrm[k + 1] += ny; unrm[k + 2] += nz; }
    }
    for (let q = 0; q < under.N; q++) { const j = 3 * q, l = Math.hypot(unrm[j], unrm[j + 1], unrm[j + 2]) || 1; unrm[j] /= l; unrm[j + 1] /= l; unrm[j + 2] /= l; }
  }
  let ytop = 0;
  function underPrep() {
    underNormals(); uhead.fill(-1); ytop = -Infinity;
    const P = under.pos;
    for (let q = 0; q < under.N; q++) { const j = 3 * q, h = hk(Math.floor(P[j] / UC), Math.floor(P[j + 1] / UC), Math.floor(P[j + 2] / UC)) % UHS; unext[q] = uhead[h]; uhead[h] = q; ytop = Math.max(ytop, P[j + 1]); }
  }
  let layerHits = 0;
  function layer(fric) {
    const P = under.pos; let hits = 0;
    for (let p = 0; p < N; p++) {
      if (!inv[p]) continue;
      const j = 3 * p; if (pos[j + 1] > ytop + UC) continue;
      const ci = Math.floor(pos[j] / UC), cj = Math.floor(pos[j + 1] / UC), ck = Math.floor(pos[j + 2] / UC);
      let push = 0, px = 0, py = 0, pz = 0;
      for (let di = -1; di <= 1; di++) for (let dj = -1; dj <= 1; dj++) for (let dk = -1; dk <= 1; dk++)
        for (let q = uhead[hk(ci + di, cj + dj, ck + dk) % UHS]; q >= 0; q = unext[q]) {
          const k = 3 * q, dx = pos[j] - P[k], dy = pos[j + 1] - P[k + 1], dz = pos[j + 2] - P[k + 2];
          const nx = unrm[k] * usign, ny = unrm[k + 1] * usign, nz = unrm[k + 2] * usign, dn = dx * nx + dy * ny + dz * nz;
          if (dn >= LAYER || dn < -3) continue;
          const lx = dx - dn * nx, ly = dy - dn * ny, lz = dz - dn * nz;
          if (lx * lx + ly * ly + lz * lz > 1.6 * 1.6) continue; // 横にずれた点は別の場所の布
          const s = LAYER - dn; if (s > push) { push = s; px = nx; py = ny; pz = nz; }
        }
      if (push > 0) {
        pos[j] += px * push; pos[j + 1] += py * push; pos[j + 2] += pz * push; hits++;
        if (fric) for (let c = 0; c < 3; c++) prev[j + c] += (pos[j + c] - prev[j + c]) * fric;
      }
    }
    layerHits = hits;
  }

  /* ---------- 袖口の見張り ---------- */
  // 袖口の輪の中心が、手首（橈骨の先）から前腕の向きにどれだけ手の側へ出ているか（cm、+ は手の側）と、
  // 輪が手首の軸のまわりに回った角度（立ち姿で結び付けたときから、度）。
  const cuffIds = {}; for (const sd of ['L', 'R']) cuffIds[sd] = M.pieces['sleeve' + sd].edgeIdx[`S${sd}.hem`].map(i => P_('sleeve' + sd, i));
  const cuffRef = {};
  function cuffAxis(sd) {
    const S = G.side[sd === 'L' ? 1 : -1], w = wp(S.hand), e = wp(S.elbow), ax = w.clone().sub(e).normalize();
    const ids = cuffIds[sd], c = v(); for (const p of ids) c.add(new V3(pos[3 * p], pos[3 * p + 1], pos[3 * p + 2])); c.divideScalar(ids.length);
    return { w, ax, c, S };
  }
  function cuffInfo(sd) {
    const { w, ax, c, S } = cuffAxis(sd), q = wq(S.rad), p0 = cuffIds[sd][0];
    const r = new V3(pos[3 * p0], pos[3 * p0 + 1], pos[3 * p0 + 2]).sub(c); r.addScaledVector(ax, -r.dot(ax));
    const loc = r.clone().applyQuaternion(q.clone().invert()).normalize();   // 橈骨から見た向き
    if (!cuffRef[sd]) cuffRef[sd] = loc.clone();
    // 橈骨の座標で、結び付けたときからの回り（布が橈骨と同じだけ回れば 0）
    const lagRad = Math.atan2(cuffRef[sd].clone().cross(loc).length(), cuffRef[sd].dot(loc));
    return { out: c.clone().sub(w).dot(ax), lag: lagRad * 180 / Math.PI, ring: ids2len(cuffIds[sd]) };
  }
  const ids2len = ids => { let L = 0; for (let i = 0; i < ids.length; i++) { const a = 3 * ids[i], b = 3 * ids[(i + 1) % ids.length]; L += Math.hypot(pos[b] - pos[a], pos[b + 1] - pos[a + 1], pos[b + 2] - pos[a + 2]); } return L; };
  function measure() { // いちばん伸びている辺（%）
    let m = 0; for (let i = 0; i < ST.length; i += 3) { const a = 3 * ST[i], b = 3 * ST[i + 1]; const L = Math.hypot(pos[b] - pos[a], pos[b + 1] - pos[a + 1], pos[b + 2] - pos[a + 2]); m = Math.max(m, L / ST[i + 2]); }
    return stretch = (m - 1) * 100;
  }

  function worst(n = 8) { // 伸びている辺の上位（試験用）
    const r = []; for (let i = 0; i < ST.length; i += 3) { const a = 3 * ST[i], b = 3 * ST[i + 1]; r.push([Math.hypot(pos[b] - pos[a], pos[b + 1] - pos[a + 1], pos[b + 2] - pos[a + 2]) / ST[i + 2], ST[i], ST[i + 1]]); }
    return r.sort((x, y) => y[0] - x[0]).slice(0, n).map(([q, a, b]) => ({ r: q, a, b, A: [...pos.slice(3 * a, 3 * a + 3)].map(x => +x.toFixed(1)), pinA: !inv[a], pinB: !inv[b], from: origin(a) }));
  }
  const origin = p => { const out = []; for (const k of keys) M.pieces[k].verts.forEach((q, i) => { if (P_(k, i) === p) out.push(k + ':' + q.map(x => x.toFixed(1))); }); return out.join(' '); };
  function stretchStats() { const r = []; for (let i = 0; i < ST.length; i += 3) { const a = 3 * ST[i], b = 3 * ST[i + 1]; r.push(Math.hypot(pos[b] - pos[a], pos[b + 1] - pos[a + 1], pos[b + 2] - pos[a + 2]) / ST[i + 2]); }
    r.sort((x, y) => x - y); const q = f => (r[Math.floor(f * (r.length - 1))] - 1) * 100; return { p50: q(.5), p99: q(.99), max: q(1) }; }

  /* ---------- 描画用 ---------- */
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setIndex(tris.flat());
  // 縫い目の線（粒子の並び）
  const seamLines = M.seams.map(s => ({ kind: P.edges[s.a].kind, ids: s.pairs.map(([a]) => P_(s.pa, a)) }));
  const openLines = Object.values(P.edges).filter(e => e.kind === 'open').map(e => ({ ids: M.pieces[e.piece].edgeIdx[e.id].map(i => P_(e.piece, i)) }));

  return {
    N, tris: tris.length, geo, pos, seamLines, openLines, pins, slices: () => slices, caps,
    bindSlices, initShape, settle, step, measure, stretchStats, worst, updateProxies, setUnder, cuffInfo, cuffIds,
    get selfHits() { return selfHits; }, get layerHits() { return layerHits; }, get resets() { return resets; }, get lost() { return lost; },
    set selfOn(b) { selfOn = b; }, setMuscle(t) { muscle = t; }, get muscle() { return muscle; },
  };
}
