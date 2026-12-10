// 服の布の計算を GPU で（WebGPU のコンピュートシェーダー）。drape.js と同じ手順・同じ数を、全部の服の点をまとめて GPU で解く。
// 服の作り方（縫う・最初に巻く・輪のピン・着た形を覚える）は CPU の drape.js のまま。毎ステップの重い所
// （体との当たり・服どうしの当たり・伸び／曲げ・綱・袖口のつかみ）を GPU に移す。
//
// 違うのは二つだけ：
//  ・伸びと曲げは、点を共有しない拘束の組（色）ごとにまとめて解く（CPU は一本ずつ順に。結果はほぼ同じ）。
//  ・布どうしの当たりは、各点が近くの点から受ける押しをまとめて足す（CPU は二点ずつ順に）。
// 点の位置は毎コマ CPU に読み戻して描く（Three.js の WebGL とは別の GPU の場所なので）。
//
// 使い方：const gc = await createGpuCloth(W, body); gc.upload(); 毎ステップ gc.step(dt); コマの終わりに gc.read()。
// gc.busy の間（前のコマの計算・読み戻しの途中）は次のステップを入れない。WebGPU がなければ null。

const WG = 64, HS = 65536, CAP = 24, NA = 48;

const WGSL = /* wgsl */`
struct U {
  np: u32, ng: u32, nb: u32, nparts: u32, ncaps: u32, npins: u32, ngrips: u32, nr: u32,
  oDM: u32, oMS: u32, oPIN: u32, oRING: u32, oPART: u32, oCAP: u32, oGAR: u32, oNBR: u32,
  oPINS: u32, oGR: u32, hs: u32, cap: u32,
  gy: f32, damp: f32, margin: f32, thick: f32, layer: f32, cell: f32, floor: f32, crossDelay: f32,
  wr: array<vec4f, 6>, // 手首 w(+1), ax(+1), 肘(+1), w(-1), ax(-1), 肘(-1)
};
struct D { off: u32, cnt: u32, fric: f32, pad: u32 };
struct PM { gi: u32, hard: i32, tpin: i32, stop: i32, inv: f32, press: f32, geoD: f32, geo0: f32,
  past: f32, bw0: f32, bw1: f32, bb0: i32, bb1: i32, nb0: u32, nbn: u32, pad: u32 };

@group(0) @binding(0) var<uniform> u: U;
@group(0) @binding(1) var<uniform> dp: D;
@group(0) @binding(2) var<storage, read_write> S: array<vec4f>;   // pos | prev | tgt | bn | rest | dpos | dprev
@group(0) @binding(3) var<storage, read> M: array<PM>;
@group(0) @binding(4) var<storage, read> F: array<vec4f>;         // 毎ステップ：骨の変化・着た形の骨・ピン・肉の輪・部品・カプセル・服
@group(0) @binding(5) var<storage, read> C: array<vec4f>;         // 拘束（色の順）| ピン | 袖口のつかみ
@group(0) @binding(6) var<storage, read> R: array<f32>;           // 輪の半径の表 | となりの点の一覧
@group(0) @binding(7) var<storage, read_write> H: array<atomic<u32>>; // 升目の数 | 升目の中身 | はぐれた点の数

fn P(i: u32) -> u32 { return i; }
fn PV(i: u32) -> u32 { return u.np + i; }
fn TG(i: u32) -> u32 { return 2u * u.np + i; }
fn BN(i: u32) -> u32 { return 3u * u.np + i; }
fn RS(i: u32) -> u32 { return 4u * u.np + i; }
fn DP(i: u32) -> u32 { return 5u * u.np + i; }
fn DV(i: u32) -> u32 { return 6u * u.np + i; }
fn mtx(o: u32) -> mat4x4f { return mat4x4f(F[o], F[o + 1u], F[o + 2u], F[o + 3u]); }
fn xf(o: u32, x: vec3f) -> vec3f { return (mtx(o) * vec4f(x, 1.0)).xyz; }
// 服 gi：a = (follow, pull, tether ks, kc), b = (e0, layer, age, flags: 1 体の向きが要る, 2 着た形あり, 4 自分どうし)
fn garA(gi: u32) -> vec4f { return F[u.oGAR + 2u * gi]; }
fn garB(gi: u32) -> vec4f { return F[u.oGAR + 2u * gi + 1u]; }
fn flag(gi: u32, b: u32) -> bool { return (u32(garB(gi).w) & b) != 0u; }

/* ---- 体：肉の部品（輪の列）＋カプセル（手のひら・足）＋床 ---- */
struct Hit { ok: bool, near: bool, d: f32, bi: i32, n: vec3f };
fn probe(pi: u32, x: vec3f) -> Hit {
  var h: Hit; h.ok = false;
  let pa = F[u.oPART + 2u * pi + 1u]; let r0 = u32(pa.x); let rn = u32(pa.y);
  var bi = 0u; var be = 1e30; var bt = 0.0;
  for (var i = 0u; i + 1u < rn; i++) {
    let c0 = F[u.oRING + 3u * (r0 + i)].xyz; let c1 = F[u.oRING + 3u * (r0 + i + 1u)].xyz;
    let a = c1 - c0; let al = dot(a, a);
    let t = dot(x - c0, a) / al;
    let e = select(select(0.0, t - 1.0, t > 1.0), -t, t < 0.0) * sqrt(al);
    if (e < be) { be = e; bi = i; bt = t; if (e == 0.0) { break; } }
  }
  if (be > 0.8) { return h; }
  h.ok = true;
  let k0 = r0 + bi; let k1 = k0 + 1u;
  let s0c = F[u.oRING + 3u * k0]; let s1c = F[u.oRING + 3u * k1];
  let s0x = F[u.oRING + 3u * k0 + 1u]; let s1x = F[u.oRING + 3u * k1 + 1u];
  let s0z = F[u.oRING + 3u * k0 + 2u].xyz; let s1z = F[u.oRING + 3u * k1 + 2u].xyz;
  let t = clamp(bt, 0.0, 1.0);
  let a = s1c.xyz - s0c.xyz; let c = s0c.xyz + a * t;
  let X = mix(s0x.xyz, s1x.xyz, t); let Z = mix(s0z, s1z, t);
  let dd = x - c; let lx = dot(dd, X); let lz = dot(dd, Z);
  let rho = sqrt(lx * lx + lz * lz); let rmax = max(s0c.w, s1c.w);
  let ir = 1.0 / select(rho, 1.0, rho == 0.0);
  h.bi = i32(select(s1x.w, s0x.w, t < 0.5));
  if (rho > rmax + 3.0) { h.near = false; h.d = rho - rmax; h.n = (X * lx + Z * lz) * ir; return h; }
  var uu = atan2(lx, lz) / 6.283185307; uu = fract(uu + 1.0) * ${NA}.0;
  let k = u32(floor(uu)) % ${NA}u; let f = uu - floor(uu); let kk = (k + 1u) % ${NA}u;
  let R0 = R[k0 * ${NA}u + k] * (1.0 - f) + R[k0 * ${NA}u + kk] * f;
  let R1 = R[k1 * ${NA}u + k] * (1.0 - f) + R[k1 * ${NA}u + kk] * f;
  let Rr = R0 * (1.0 - t) + R1 * t;
  let al2 = sqrt(dot(a, a)); let sl = (R1 - R0) / al2; let nn = 1.0 / sqrt(1.0 + sl * sl);
  h.near = true; h.d = (rho - Rr) * nn;
  h.n = ((X * lx + Z * lz) * ir - sl * a / al2) * nn;
  return h;
}
fn partNear(pi: u32, x: vec3f, slack: f32) -> bool {
  let b = F[u.oPART + 2u * pi]; let d = x - b.xyz; return dot(d, d) <= b.w + slack;
}
struct CH { d: f32, n: vec3f, bi: i32 };
fn capHit(ci: u32, x: vec3f) -> CH {
  let A = F[u.oCAP + 3u * ci]; let B = F[u.oCAP + 3u * ci + 1u]; let bi = i32(F[u.oCAP + 3u * ci + 2u].x);
  let b = B.xyz - A.xyz; let bl = dot(b, b);
  var t = select(0.0, dot(x - A.xyz, b) / bl, bl > 0.0); t = clamp(t, 0.0, 1.0);
  let dv = x - A.xyz - b * t; var dl = length(dv); if (dl == 0.0) { dl = 1e-9; }
  var o: CH; o.d = dl - (A.w + (B.w - A.w) * t); o.n = dv / dl; o.bi = bi; return o;
}
struct SF { bi: i32, d: f32, n: vec3f };
fn surface(x: vec3f) -> SF {
  var o: SF; o.bi = -1; o.d = 1e30; o.n = vec3f(0.0);
  for (var pi = 0u; pi < u.nparts; pi++) {
    if (!partNear(pi, x, 400.0)) { continue; }
    let h = probe(pi, x); if (h.ok && h.d < o.d) { o.d = h.d; o.bi = h.bi; o.n = h.n; }
  }
  for (var ci = 0u; ci < u.ncaps; ci++) { let k = capHit(ci, x); if (k.d < o.d) { o.d = k.d; o.bi = k.bi; o.n = k.n; } }
  return o;
}
fn pushOut(x0: vec3f, margin: f32) -> vec3f {
  var x = x0; let xs = x0;
  for (var pi = 0u; pi < u.nparts; pi++) {
    if (!partNear(pi, xs, 0.0)) { continue; }
    let h = probe(pi, xs);
    if (!h.ok || !h.near || h.d >= margin) { continue; }
    x += h.n * (margin - h.d);
  }
  for (var ci = 0u; ci < u.ncaps; ci++) { let k = capHit(ci, x); if (k.d < margin) { x += k.n * (margin - k.d); } }
  if (x.y < u.floor + margin) { x.y = u.floor + margin; }
  return x;
}

/* ---- 1. 予測：体の向き・骨についていく・重力・着た形へ少し・ピン ---- */
@compute @workgroup_size(${WG}) fn predict(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x; if (i >= u.np) { return; }
  let m = M[i]; let ga = garA(m.gi);
  var x = S[P(i)].xyz; var pv = S[PV(i)].xyz;
  // 着た形（骨に結んだ立ち姿の形）
  var tg = vec3f(0.0);
  if (flag(m.gi, 2u)) {
    let r = S[RS(i)].xyz; let base = u.oMS + m.gi * u.nb * 4u;
    if (m.bb0 >= 0) { tg += m.bw0 * xf(base + u32(m.bb0) * 4u, r); }
    if (m.bb1 >= 0) { tg += m.bw1 * xf(base + u32(m.bb1) * 4u, r); }
    S[TG(i)] = vec4f(tg, 0.0);
  }
  var sf: SF; sf.bi = -1;
  if (ga.x > 0.0 || flag(m.gi, 1u)) {
    sf = surface(x);
    if (sf.bi >= 0) { S[BN(i)] = vec4f(sf.n, 0.0); }
  }
  if (m.inv == 0.0) {
    if (m.hard >= 0) { S[PV(i)] = vec4f(x, 0.0); S[P(i)] = vec4f(F[u.oPIN + u32(m.hard)].xyz, 0.0); }
    return;
  }
  if (ga.x > 0.0 && sf.bi >= 0) {
    let w = min(1.0, max(ga.x, 1.0 - max(0.0, sf.d) / 8.0));
    let dl = (xf(u.oDM + u32(sf.bi) * 4u, x) - x) * w;
    x += dl; pv += dl;
  }
  let vel = (x - pv) * u.damp;
  pv = x;
  x += vel + vec3f(0.0, u.gy, 0.0) + (tg - x) * ga.y;
  S[P(i)] = vec4f(x, 0.0); S[PV(i)] = vec4f(pv, 0.0);
}

/* ---- 2. 伸び・曲げ：同じ色の拘束は点を共有しないので、同時に解ける ---- */
@compute @workgroup_size(${WG}) fn cons(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= dp.cnt) { return; }
  let c = C[dp.off + id.x]; let a = u32(c.x); let b = u32(c.y);
  let wa = M[a].inv; let wb = M[b].inv; let w = wa + wb; if (w == 0.0) { return; }
  let pa = S[P(a)].xyz; let pb = S[P(b)].xyz; let d = pb - pa;
  var L = length(d); if (L == 0.0) { L = 1e-9; }
  let f = (L - c.z) / (L * w) * c.w;
  S[P(a)] = vec4f(pa + d * f * wa, 0.0); S[P(b)] = vec4f(pb - d * f * wb, 0.0);
}

/* ---- 3. 遠くからの綱 ---- */
@compute @workgroup_size(${WG}) fn tether(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x; if (i >= u.np) { return; }
  let m = M[i]; if (m.tpin < 0 || m.inv == 0.0) { return; }
  let ga = garA(m.gi); let e0 = garB(m.gi).x;
  let q = F[u.oPIN + u32(m.tpin)].xyz; let x = S[P(i)].xyz; let d = x - q; let L = length(d);
  var e = 0.0; if (e0 > 0.0) { e = m.geo0 * e0 + m.geoD * ga.z * (1.0 - e0); }
  let Rr = max(m.geoD * ga.z + ga.w, e);
  if (L > Rr) { S[P(i)] = vec4f(q + d * (Rr / L), 0.0); }
}
@compute @workgroup_size(${WG}) fn soft(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= u.npins) { return; }
  let c = C[u.oPINS + id.x]; if (c.y == 0.0) { return; }
  let p = u32(c.x); let q = F[u.oPIN + id.x].xyz; let x = S[P(p)].xyz;
  S[P(p)] = vec4f(x + (q - x) * 0.2, 0.0);
}

/* ---- 4. 体との当たり（＋袖口の止まり） ---- */
@compute @workgroup_size(${WG}) fn body(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x; if (i >= u.np) { return; }
  let m = M[i]; var x = S[P(i)].xyz;
  if (m.inv != 0.0) {
    let y = pushOut(x, u.margin);
    if (any(y != x) && dp.fric > 0.0) { let pv = S[PV(i)].xyz; S[PV(i)] = vec4f(pv + (y - pv) * dp.fric, 0.0); }
    x = y;
  }
  if (m.stop != 0) {
    let s = select(3u, 0u, m.stop > 0); let w = u.wr[s].xyz; let ax = u.wr[s + 1u].xyz;
    let o = dot(x - w, ax) - m.past; if (o > 0.0) { x -= ax * o; }
  }
  S[P(i)] = vec4f(x, 0.0);
}

/* ---- 5. 布どうし・服どうしの当たり（全部の服の点を一つの升目に） ---- */
fn cellOf(x: vec3f) -> vec3i { return vec3i(floor(x / u.cell)); }
fn hk(c: vec3i) -> u32 { return ((bitcast<u32>(c.x) * 73856093u) ^ (bitcast<u32>(c.y) * 19349663u) ^ (bitcast<u32>(c.z) * 83492791u)) % u.hs; }
@compute @workgroup_size(${WG}) fn hclear(@builtin(global_invocation_id) id: vec3u) { if (id.x < u.hs) { atomicStore(&H[id.x], 0u); } }
@compute @workgroup_size(${WG}) fn hbuild(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x; if (i >= u.np) { return; }
  let h = hk(cellOf(S[P(i)].xyz)); let s = atomicAdd(&H[h], 1u);
  if (s < u.cap) { atomicStore(&H[u.hs + h * u.cap + s], i); }
}
fn isNbr(m: PM, q: u32) -> bool {
  for (var k = 0u; k < m.nbn; k++) { if (u32(R[u.oNBR + m.nb0 + k]) == q) { return true; } }
  return false;
}
@compute @workgroup_size(${WG}) fn cloth(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x; if (i >= u.np) { return; }
  let mA = M[i]; let pa = S[P(i)].xyz; let wa = mA.inv;
  var sum = vec3f(0.0); var sv = vec3f(0.0); var cnt = 0.0;
  if (wa == 0.0) { S[DP(i)] = vec4f(0.0); S[DV(i)] = vec4f(0.0); return; }
  let bA = garB(mA.gi); let selfA = (u32(bA.w) & 4u) != 0u;
  let c0 = cellOf(pa); let T2 = u.thick * u.thick;
  let va = pa - S[PV(i)].xyz;
  for (var dx = -1; dx <= 1; dx++) { for (var dy = -1; dy <= 1; dy++) { for (var dz = -1; dz <= 1; dz++) {
    let h = hk(c0 + vec3i(dx, dy, dz)); let n = min(atomicLoad(&H[h]), u.cap);
    for (var s = 0u; s < n; s++) {
      let q = atomicLoad(&H[u.hs + h * u.cap + s]); if (q == i) { continue; }
      let pb = S[P(q)].xyz; let d = pb - pa; let d2 = dot(d, d); if (d2 > 4.5) { continue; }
      let mB = M[q]; let wb = mB.inv; let w = wa + wb;
      let bB = garB(mB.gi);
      var nv = vec3f(0.0); var depth = 0.0; var sa = 0.0;
      if (mA.gi != mB.gi && min(bA.z, bB.z) < u.crossDelay) { continue; }
      if (mA.gi == mB.gi || bA.y == bB.y) {
        if (d2 >= T2) { continue; }
        if (mA.gi == mB.gi && (!selfA || isNbr(mA, q))) { continue; }
        var dl = sqrt(d2); if (dl == 0.0) { dl = 1e-6; }
        nv = d / dl; depth = u.thick - dl; sa = -wa / w;
      } else {
        let up = bA.y > bB.y;
        let iu = select(q, i, up); let idn = select(i, q, up);
        nv = S[BN(idn)].xyz;
        let e = S[P(iu)].xyz - S[P(idn)].xyz; let dn = dot(e, nv);
        if (dn >= u.layer || dn < -3.0) { continue; }
        let l = e - dn * nv; if (dot(l, l) > 1.6 * 1.6) { continue; }
        if (M[iu].inv == 0.0 && M[iu].press == 0.0) { continue; }
        depth = u.layer - dn; sa = select(-wa / w, wa / w, up);
      }
      sum += nv * depth * sa; cnt += 1.0;
      if (dp.fric > 0.0) { let vb = pb - S[PV(q)].xyz; let mm = (va * wa + vb * wb) / w; sv += (va - mm) * dp.fric; }
    }
  } } }
  // 一度に足すと押しすぎるので、いくつも当たっているときは平均（少し強め）
  let k = select(0.0, min(1.0, 1.5 / cnt), cnt > 0.0);
  S[DP(i)] = vec4f(sum * k, 0.0); S[DV(i)] = vec4f(sv * k, 0.0);
}
@compute @workgroup_size(${WG}) fn capply(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x; if (i >= u.np) { return; }
  let d = S[DP(i)].xyz; let x = S[P(i)].xyz + d;
  S[P(i)] = vec4f(x, 0.0); S[PV(i)] = vec4f(S[PV(i)].xyz + S[DV(i)].xyz, 0.0);
}

/* ---- 6. 袖口のつかみ：前腕の軸のまわりで、着た形との角度の差の一部だけ回す ---- */
@compute @workgroup_size(${WG}) fn grip(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= u.ngrips) { return; }
  let g = C[u.oGR + id.x]; let p = u32(g.x); let gi = u32(g.w);
  if (!flag(gi, 2u)) { return; }
  let s = select(3u, 0u, g.z > 0.0); let w = u.wr[s].xyz; let O = u.wr[s + 2u].xyz; let a = normalize(w - O);
  let x = S[P(p)].xyz; let r0 = x - O; let rr = r0 - dot(r0, a) * a;
  let t0 = S[TG(p)].xyz - O; let ss = t0 - dot(t0, a) * a;
  let cr = cross(rr, ss);
  let ang = atan2(dot(cr, a), dot(rr, ss)) * g.y;
  if (!(abs(ang) > 1e-5)) { return; }
  let c = cos(ang); let sn = sin(ang); let dd = dot(a, rr) * (1.0 - c);
  S[P(p)] = vec4f(x + rr * c + cross(a, rr) * sn + a * dd - rr, 0.0);
}

/* ---- 7. 絡みの見張り：着た形から 12cm 以上はぐれた点を数える ---- */
@compute @workgroup_size(${WG}) fn lost(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x; if (i >= u.np) { return; }
  let m = M[i]; if (!flag(m.gi, 2u)) { return; }
  let d = S[P(i)].xyz - S[TG(i)].xyz;
  if (dot(d, d) > 144.0) { atomicAdd(&H[u.hs + u.hs * u.cap + m.gi], 1u); }
}
@compute @workgroup_size(${WG}) fn lclear(@builtin(global_invocation_id) id: vec3u) { if (id.x < u.ng) { atomicStore(&H[u.hs + u.hs * u.cap + id.x], 0u); } }
`;

/* ================================================================ */
let devP = null;
async function device() {
  if (!navigator.gpu) return null;
  if (!devP) devP = (async () => {
    const ad = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' }); if (!ad) return null;
    const dev = await ad.requestDevice({ requiredLimits: { maxStorageBufferBindingSize: Math.min(ad.limits.maxStorageBufferBindingSize, 256 << 20) } });
    dev.lost.then(() => { devP = null; });
    const i = ad.info || {};
    dev.__name = [i.vendor, i.architecture, i.device, i.description].filter(Boolean).join(' ') || 'GPU';
    return dev;
  })().catch(() => null);
  return devP;
}
export async function gpuAvailable() { return !!(await device()); }

// 拘束を、点を共有しない組（色）に分ける。[色ごとの拘束の配列, ...]
function colorize(list, np) {
  const used = new Map(), out = []; // 点 → 使った色のビット（32色ずつの配列）
  const get = p => { let a = used.get(p); if (!a) used.set(p, a = []); return a; };
  for (const c of list) {
    const A = get(c[0]), B = get(c[1]); let k = 0;
    for (;; k++) { const w = k >> 5, b = 1 << (k & 31); if (!(((A[w] | 0) | (B[w] | 0)) & b)) break; }
    const w = k >> 5, b = 1 << (k & 31); A[w] = (A[w] | 0) | b; B[w] = (B[w] | 0) | b;
    (out[k] = out[k] || []).push(c);
  }
  return out;
}

export async function createGpuCloth(W, body) {
  const dev = await device(); if (!dev) return null;
  const list = W.list, hk = W.gpu, K = hk.K, NG = list.length, NB = hk.NB;
  const off = []; let NP = 0; for (const g of list) { off.push(NP); NP += g.N; }
  const pinBase = []; let NPIN = 0; for (const g of list) { pinBase.push(NPIN); NPIN += g.pins.length; }
  const F = body.flesh, parts = Object.values(F.parts).flat(), caps = body.caps;
  const rings = parts.flatMap(p => p.rings), NR = rings.length;

  /* ---- 拘束（全部の服をまとめて色分け） ---- */
  const st = [], bd = [];
  list.forEach((g, gi) => {
    const o = off[gi];
    for (let i = 0; i < g.ST.length; i += 3) st.push([o + g.ST[i], o + g.ST[i + 1], g.ST[i + 2], 1]);
    for (let i = 0; i < g.BD.length; i += 3) bd.push([o + g.BD[i], o + g.BD[i + 1], g.BD[i + 2], g.fab.bend]);
  });
  const colors = [...colorize(st, NP), ...colorize(bd, NP)];
  const NC = st.length + bd.length;
  const grips = []; list.forEach((g, gi) => g.grips.forEach(gr => gr.ids.forEach((p, i) => grips.push([off[gi] + p, gr.k[i], gr.side, gi]))));
  const oPINS = NC, oGR = NC + NPIN;
  const Cbuf = new Float32Array(4 * (NC + NPIN + grips.length + 1));
  const ranges = []; let ci = 0;
  for (const cs of colors) { ranges.push([ci, cs.length]); for (const c of cs) { Cbuf.set(c, 4 * ci); ci++; } }
  list.forEach((g, gi) => g.pins.forEach((pn, i) => Cbuf.set([off[gi] + pn.p, pn.soft ? 1 : 0, 0, 0], 4 * (oPINS + pinBase[gi] + i))));
  grips.forEach((gr, i) => Cbuf.set(gr, 4 * (oGR + i)));

  /* ---- 輪の半径の表＋となりの点の一覧（同じ服で当たりを見ない組） ---- */
  const nbrs = []; let oNBR = NR * NA, nbrLen = 0;
  const nbrStart = new Uint32Array(NP), nbrCnt = new Uint32Array(NP);
  list.forEach((g, gi) => {
    const L = Array.from({ length: g.N }, () => []);
    for (const key of g.nbr) { const a = Math.floor(key / g.N), b = key - a * g.N; L[a].push(off[gi] + b); L[b].push(off[gi] + a); }
    for (let p = 0; p < g.N; p++) { nbrStart[off[gi] + p] = nbrLen; nbrCnt[off[gi] + p] = L[p].length; nbrs.push(...L[p]); nbrLen += L[p].length; }
  });
  const Rbuf = new Float32Array(oNBR + nbrLen + 1);
  rings.forEach((r, i) => Rbuf.set(r.R, i * NA));
  Rbuf.set(nbrs, oNBR);

  /* ---- 点ごとの値 ---- */
  const Mbuf = new ArrayBuffer(64 * NP), Mi = new Int32Array(Mbuf), Mf = new Float32Array(Mbuf), Mu = new Uint32Array(Mbuf);
  function writeMeta() {
    list.forEach((g, gi) => {
      const hard = new Int32Array(g.N).fill(-1); g.pins.forEach((pn, i) => { if (!pn.soft) hard[pn.p] = pinBase[gi] + i; });
      const stop = new Int8Array(g.N), past = new Float32Array(g.N); for (const s of g.stops) for (const p of s.ids) { stop[p] = s.side; past[p] = s.past; }
      for (let p = 0; p < g.N; p++) {
        const q = off[gi] + p, b = 16 * q;
        Mu[b] = gi; Mi[b + 1] = hard[p]; Mi[b + 2] = g.geo_p && g.geo_p[p] >= 0 ? pinBase[gi] + g.geo_p[p] : -1; Mi[b + 3] = stop[p];
        Mf[b + 4] = g.inv[p]; Mf[b + 5] = g.press[p]; Mf[b + 6] = g.geo_d ? g.geo_d[p] : 0; Mf[b + 7] = g.geo_0 ? g.geo_0[p] : 0;
        Mf[b + 8] = past[p]; Mf[b + 9] = g.bw[2 * p]; Mf[b + 10] = g.bw[2 * p + 1]; Mi[b + 11] = g.bound ? g.bb[2 * p] : -1; Mi[b + 12] = g.bound ? g.bb[2 * p + 1] : -1;
        Mu[b + 13] = nbrStart[q]; Mu[b + 14] = nbrCnt[q]; Mu[b + 15] = 0;
      }
    });
    dev.queue.writeBuffer(bufM, 0, Mbuf);
  }

  /* ---- 毎ステップの値（骨の変化・着た形の骨・ピン・肉の輪・部品・カプセル・服） ---- */
  const oDM = 0, oMS = oDM + NB * 4, oPIN = oMS + NG * NB * 4, oRING = oPIN + NPIN, oPART = oRING + NR * 3, oCAP = oPART + parts.length * 2, oGAR = oCAP + caps.length * 3, NF = oGAR + NG * 2;
  const Fbuf = new Float32Array(4 * NF);
  const msTmp = new Float32Array(16);

  const bufU = dev.createBuffer({ size: 256, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const NDP = ranges.length + 4, bufD = dev.createBuffer({ size: 256 * NDP, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const bufS = dev.createBuffer({ size: 16 * 7 * NP, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC });
  const bufM = dev.createBuffer({ size: 64 * NP, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
  const bufF = dev.createBuffer({ size: 16 * NF, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
  const bufC = dev.createBuffer({ size: Cbuf.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
  const bufR = dev.createBuffer({ size: Rbuf.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
  const HN = HS + HS * CAP + NG, bufH = dev.createBuffer({ size: 4 * HN, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST });
  dev.queue.writeBuffer(bufC, 0, Cbuf); dev.queue.writeBuffer(bufR, 0, Rbuf); writeMeta();

  // 呼び分け用（色ごとの範囲、摩擦の違い）：256 バイトおき
  const Dd = new ArrayBuffer(256 * NDP), Du = new Uint32Array(Dd), Df = new Float32Array(Dd);
  ranges.forEach(([o, n], i) => { Du[64 * i] = o; Du[64 * i + 1] = n; });
  const FRIC = { b0: ranges.length, c0: ranges.length + 1, c3: ranges.length + 2, b25: ranges.length + 3 };
  Df[64 * FRIC.b0 + 2] = 0; Df[64 * FRIC.c0 + 2] = 0; Df[64 * FRIC.c3 + 2] = .3; Df[64 * FRIC.b25 + 2] = .25;
  dev.queue.writeBuffer(bufD, 0, Dd);

  const Ub = new ArrayBuffer(256), Uu = new Uint32Array(Ub), Uf = new Float32Array(Ub);
  Uu.set([NP, NG, NB, parts.length, caps.length, NPIN, grips.length, NR, oDM, oMS, oPIN, oRING, oPART, oCAP, oGAR, oNBR, oPINS, oGR, HS, CAP]);
  Uf.set([0, .985, K.MARGIN, K.THICK, K.LAYER, K.CELL, body.FLOOR, K.CROSS_DELAY], 20);

  const mod = dev.createShaderModule({ code: WGSL });
  const info = await mod.getCompilationInfo?.(); if (info) for (const m of info.messages) if (m.type === 'error') throw new Error('WGSL: ' + m.message + ' @' + m.lineNum);
  const ST = (b, ro) => ({ binding: b, visibility: GPUShaderStage.COMPUTE, buffer: { type: ro ? 'read-only-storage' : 'storage' } });
  const bgl = dev.createBindGroupLayout({ entries: [
    { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform' } },
    { binding: 1, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform', hasDynamicOffset: true } },
    ST(2), ST(3, 1), ST(4, 1), ST(5, 1), ST(6, 1), ST(7)] });
  const layout = dev.createPipelineLayout({ bindGroupLayouts: [bgl] });
  const pipe = {};
  await Promise.all(['predict', 'cons', 'tether', 'soft', 'body', 'hclear', 'hbuild', 'cloth', 'capply', 'grip', 'lost', 'lclear'].map(async e => {
    pipe[e] = await dev.createComputePipelineAsync({ layout, compute: { module: mod, entryPoint: e } });
  }));
  const bg = dev.createBindGroup({ layout: bgl, entries: [
    { binding: 0, resource: { buffer: bufU } }, { binding: 1, resource: { buffer: bufD, size: 16 } },
    { binding: 2, resource: { buffer: bufS } }, { binding: 3, resource: { buffer: bufM } }, { binding: 4, resource: { buffer: bufF } },
    { binding: 5, resource: { buffer: bufC } }, { binding: 6, resource: { buffer: bufR } }, { binding: 7, resource: { buffer: bufH } }] });
  const nWG = n => Math.ceil(n / WG);
  const run = (pass, e, n, d = 0) => { if (!n) return; pass.setPipeline(pipe[e]); pass.setBindGroup(0, bg, [256 * d]); pass.dispatchWorkgroups(nWG(n)); };

  /* ---- CPU ⇄ GPU ---- */
  const tmp4 = new Float32Array(4 * NP);
  function put(sec, getArr, only) { // sec: 0 pos, 1 prev, 4 rest。only: その服だけ
    list.forEach((g, gi) => {
      if (only && only !== g) return;
      const a = getArr(g), t = new Float32Array(4 * g.N);
      for (let p = 0; p < g.N; p++) { t[4 * p] = a[3 * p]; t[4 * p + 1] = a[3 * p + 1]; t[4 * p + 2] = a[3 * p + 2]; }
      dev.queue.writeBuffer(bufS, 16 * (sec * NP + off[gi]), t);
    });
  }
  const STG = 16 * NP * 2 + 4 * NG;
  const staging = [0, 1].map(() => ({ buf: dev.createBuffer({ size: STG, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST }), busy: false }));

  let pending = null, t0 = 0, steps = 0, stepsAtRead = 0, encoder = null, pass = null;
  const st8 = { ms: 0, busy: false, name: dev.__name, colors: colors.length, np: NP };
  const it = 7;

  function step(dt) {
    const { Dm, W: Wr } = hk.prep();
    if (!encoder) { t0 = performance.now(); encoder = dev.createCommandEncoder(); }
    // 骨の変化・着た形の骨
    for (let b = 0; b < NB; b++) Fbuf.set(Dm[b], 4 * (oDM + 4 * b));
    list.forEach((g, gi) => {
      if (!g.bound) return;
      for (let b = 0; b < NB; b++) { const e = hk.bones[b].matrixWorld.elements, r = g.Mrest[b].elements;
        // M = bone · Mrest（列優先）
        for (let c = 0; c < 4; c++) for (let rr = 0; rr < 4; rr++) msTmp[4 * c + rr] = e[rr] * r[4 * c] + e[4 + rr] * r[4 * c + 1] + e[8 + rr] * r[4 * c + 2] + e[12 + rr] * r[4 * c + 3];
        Fbuf.set(msTmp, 4 * (oMS + (gi * NB + b) * 4)); }
    });
    list.forEach((g, gi) => g.pinT.forEach((q, i) => { const j = 4 * (oPIN + pinBase[gi] + i); Fbuf[j] = q.x; Fbuf[j + 1] = q.y; Fbuf[j + 2] = q.z; }));
    rings.forEach((r, i) => { const j = 4 * (oRING + 3 * i);
      Fbuf[j] = r.C.x; Fbuf[j + 1] = r.C.y; Fbuf[j + 2] = r.C.z; Fbuf[j + 3] = r.Rmax;
      Fbuf[j + 4] = r.X.x; Fbuf[j + 5] = r.X.y; Fbuf[j + 6] = r.X.z; Fbuf[j + 7] = r.bi;
      Fbuf[j + 8] = r.Z.x; Fbuf[j + 9] = r.Z.y; Fbuf[j + 10] = r.Z.z; });
    let r0 = 0; parts.forEach((p, i) => { const j = 4 * (oPART + 2 * i); Fbuf[j] = p.bc.x; Fbuf[j + 1] = p.bc.y; Fbuf[j + 2] = p.bc.z; Fbuf[j + 3] = p.br2; Fbuf[j + 4] = r0; Fbuf[j + 5] = p.rings.length; r0 += p.rings.length; });
    caps.forEach((c, i) => { const j = 4 * (oCAP + 3 * i); Fbuf[j] = c.A.x; Fbuf[j + 1] = c.A.y; Fbuf[j + 2] = c.A.z; Fbuf[j + 3] = c.ra; Fbuf[j + 4] = c.Bw.x; Fbuf[j + 5] = c.Bw.y; Fbuf[j + 6] = c.Bw.z; Fbuf[j + 7] = c.rb; Fbuf[j + 8] = c.bi; });
    list.forEach((g, gi) => { const j = 4 * (oGAR + 2 * gi), needN = list.some(o => o.layer > g.layer), e0 = Math.max(0, 1 - g.age / K.TETHER_EASE);
      const selfA = g.age >= g.fab.selfDelay && g.calm <= 0;
      Fbuf.set([g.fab.follow, g.bound ? K.PULL : 0, g.fab.tether[0], g.fab.tether[1], e0, g.layer, g.age, (needN ? 1 : 0) | (g.bound ? 2 : 0) | (selfA ? 4 : 0)], j); });
    Uf[20] = -981 * dt * dt;
    for (const s of [1, -1]) { const o = 28 + (s > 0 ? 0 : 12), w = Wr[s]; Uf.set([w.w.x, w.w.y, w.w.z, 0, w.ax.x, w.ax.y, w.ax.z, 0, w.elbow.x, w.elbow.y, w.elbow.z, 0], o); }
    // 値の書き込みは、それまでに積んだ計算の後に効くよう、ここで一度送る
    if (pass) { pass.end(); dev.queue.submit([encoder.finish()]); encoder = dev.createCommandEncoder(); }
    dev.queue.writeBuffer(bufF, 0, Fbuf); dev.queue.writeBuffer(bufU, 0, Ub);
    pass = encoder.beginComputePass();
    run(pass, 'predict', NP);
    for (let k = 0; k < it; k++) {
      ranges.forEach((r, i) => run(pass, 'cons', r[1], i));
      run(pass, 'tether', NP); run(pass, 'soft', NPIN);
      if (k === (it >> 1)) { run(pass, 'body', NP, FRIC.b0); run(pass, 'hclear', HS); run(pass, 'hbuild', NP); run(pass, 'cloth', NP, FRIC.c0); run(pass, 'capply', NP); }
    }
    if (list.some(g => g.bound && g.grips.length)) run(pass, 'grip', grips.length);
    // 最後の当たりは2回（各点の押しを平均するので、CPU の順に解くのと同じくらい効かせる）
    for (let r = 0; r < 2; r++) { run(pass, 'hclear', HS); run(pass, 'hbuild', NP); run(pass, 'cloth', NP, FRIC.c3); run(pass, 'capply', NP); }
    run(pass, 'body', NP, FRIC.b25);
    for (const g of list) { g.age++; if (g.calm > 0) g.calm--; if (g.cool > 0) g.cool--; g.stepN++; }
    steps++;
  }
  function flush() { if (!encoder) return; if (pass) pass.end(); dev.queue.submit([encoder.finish()]); encoder = null; pass = null; }

  // 位置を読み戻す（withPrev：前の位置も）。終わると g.pos（描画の網目）に入る
  function read(withPrev = false) {
    const sb = staging.find(s => !s.busy);
    if (!sb) { flush(); return pending; }
    if (!encoder) { t0 = performance.now(); encoder = dev.createCommandEncoder(); }
    if (pass) { pass.end(); pass = null; }
    { const p2 = encoder.beginComputePass(); run(p2, 'lclear', NG); run(p2, 'lost', NP); p2.end(); }
    encoder.copyBufferToBuffer(bufS, 0, sb.buf, 0, 16 * NP);
    if (withPrev) encoder.copyBufferToBuffer(bufS, 16 * NP, sb.buf, 16 * NP, 16 * NP);
    encoder.copyBufferToBuffer(bufH, 4 * (HS + HS * CAP), sb.buf, 32 * NP, 4 * NG);
    const start = t0; flush(); sb.busy = true; st8.busy = true;
    const stepsNow = steps;
    pending = sb.buf.mapAsync(GPUMapMode.READ).then(() => {
      const all = sb.buf.getMappedRange(), a = new Float32Array(all);
      list.forEach((g, gi) => {
        const o = 4 * off[gi];
        for (let p = 0; p < g.N; p++) { g.pos[3 * p] = a[o + 4 * p]; g.pos[3 * p + 1] = a[o + 4 * p + 1]; g.pos[3 * p + 2] = a[o + 4 * p + 2]; }
        if (withPrev) { const o2 = o + 4 * NP; for (let p = 0; p < g.N; p++) { g.prev[3 * p] = a[o2 + 4 * p]; g.prev[3 * p + 1] = a[o2 + 4 * p + 1]; g.prev[3 * p + 2] = a[o2 + 4 * p + 2]; } }
      });
      const lostN = new Uint32Array(all, 32 * NP, NG);
      const ds = stepsNow - stepsAtRead; stepsAtRead = stepsNow;
      list.forEach((g, gi) => { // 絡みの見張り（CPU と同じ目安：はぐれた点が 1% を超えた状態が 0.5 秒（60 ステップ）続いたら置き直す）
        if (!g.bound) return; g.lost = lostN[gi];
        g.badSteps = g.lost > g.N * K.LOST ? (g.badSteps || 0) + ds : 0;
        if (g.badSteps >= 60 && g.cool <= 0) { hk.skinTargets(g); W.redrape(g); g.cool = 600; g.badSteps = 0; put(0, x => x.pos, g); put(1, x => x.prev, g); }
      });
      sb.buf.unmap(); sb.busy = false; st8.busy = staging.some(s => s.busy);
      st8.ms = performance.now() - start;
    });
    return pending;
  }

  return Object.assign(st8, {
    step, read, flush,
    // CPU の位置を GPU へ（最初・CPU から切り替えたとき）
    upload() { put(0, g => g.pos); put(1, g => g.prev); },
    // GPU の位置と前の位置を CPU へ（着た形を覚える前・CPU に切り替えるとき）
    async sync() { if (pending) await pending; await read(true); },
    // 着た形を覚えた後（W.settle() の後）：骨への重みと立ち姿の形を送る
    afterSettle() { writeMeta(); put(4, g => g.rest); },
    destroy() { for (const b of [bufU, bufD, bufS, bufM, bufF, bufC, bufR, bufH, ...staging.map(s => s.buf)]) b.destroy(); },
  });
}
