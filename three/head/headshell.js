// 頭の二つの殻：仮面（顔＋耳の前＋頬骨＋下顎まるごと）と頭カバー（耳を含む頭蓋の残り）。
// 座標はすべて頭蓋の局所（body.js の skull：原点＝耳の穴、+z 顔の前、+y 上、フランクフルト平面が水平、cm）。
// 設計図：design/headshell/
//
// 作り方
//  1. 皮膚の面を陰関数 F(p)（負が内側）で決める：脳頭蓋の楕円体 ＋ 顔の塊・下顎・眉弓・頬骨・おとがい・鼻・唇の楕円体をなめらかにつなぐ。
//  2. 頭の中の点 C から方位（az：0=前、+90=+x の耳）と仰角（el）の方向へ光線を飛ばし、皮膚の面に当てる。
//     どちらの殻も (az, el) の格子で作るので、継ぎ目の線は (az, el) の折れ線一本で両方に共通になる（差し替えの規格）。
//  3. 仮面の頂点は、頭蓋と下顎の二つの骨に重み w（0〜1）で付く。口の線から下（口の幅の中）は w=1、上は 0、頬は途中。
//  4. 表情：上半分（眉・目）と下半分（口）を別々に差し替える。顔の模様は (az, el) を UV にしたキャンバスに描く。
//     口の形には下顎の角度と口の幅が付いていて、差し替えると下顎の骨もその角度へ動く。まばたきだけはモーフ（量1つ）。
import * as THREE from 'three';

const D = Math.PI / 180;
const V = (x, y, z) => new THREE.Vector3(x, y, z);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const sstep = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const sq = v => Math.sqrt(Math.max(0, v));
const interp = (tab, x) => {
  if (x <= tab[0][0]) return tab[0][1];
  for (let i = 1; i < tab.length; i++) if (x <= tab[i][0]) { const [a, va] = tab[i - 1], [b, vb] = tab[i]; return va + (vb - va) * (x - a) / (b - a); }
  return tab[tab.length - 1][1];
};
const smax = (a, b, k = 3) => { const m = Math.max(a, b); return m + Math.log(Math.exp(k * (a - m)) + Math.exp(k * (b - m))) / k; };
const smin = (a, b, k) => -smax(-a, -b, k);

/* =====================================================================
   1. 皮膚の面
   ===================================================================== */
// 楕円体の「距離らしき値」（負が内側）
const ell = (c, r) => (x, y, z) => (Math.hypot((x - c[0]) / r[0], (y - c[1]) / r[1], (z - c[2]) / r[2]) - 1) * Math.min(...r);
const sym = (c, r) => { const f = ell(c, r); return (x, y, z) => f(Math.abs(x), y, z); };
// 脳頭蓋（body.js と同じ楕円体）＋ 頭皮 0.6cm
function Fvault(x, y, z) { const T = .6, rz = z > -.5 ? 9.7 + T : 9.5 + T; return (Math.hypot(x / (7.5 + T), (y - 3.4) / (9.4 + T), (z + .5) / rz) - 1) * 8; }
// 顔はデッサン人形の水準：大きな塊（顔・下顎）＋ 骨の稜線（眉弓・頬骨・おとがい）＋ 鼻と唇
const FACE = ell([0, -2.5, 1.5], [6.3, 7.2, 8.6]);
const JAW = ell([0, -7.8, 3.0], [5.5, 3.6, 7.0]);
const PARTS = [
  sym([3.0, 3.5, 8.3], [2.7, .9, 1.4]),          // 眉弓
  Object.assign(sym([4.6, -.2, 6.8], [2.1, 1.3, 1.5]), { k: 1.4 }),  // 頬骨（なだらかにつなぐ）
  ell([0, -9.5, 8.4], [2.4, 1.6, 1.7]),           // おとがい
  ell([0, -1.4, 10.0], [.95, 2.7, 2.0]),          // 鼻筋
  ell([0, -3.0, 10.9], [1.55, .95, 1.15]),        // 鼻先と小鼻
  ell([0, -5.95, 8.7], [2.5, .8, 1.35]),          // 上唇
  ell([0, -7.5, 8.5], [2.3, .8, 1.3]),            // 下唇
];
const EYE = sym([3.3, 1.3, 10.4], [1.7, 1.05, 1.5]); // 目のくぼみ（削る）
export function F(x, y, z) {
  let f = smin(Fvault(x, y, z), FACE(x, y, z), 1.0);
  f = smin(f, JAW(x, y, z), 1.3);
  for (const P of PARTS) f = smin(f, P(x, y, z), P.k || 2.4);
  return smax(f, -EYE(x, y, z) - .35, 3);
}
// 顔の前面の z（模様を描く位置を決めるのに使う）
export function frontZ(x, y) { let z0 = 0, z1 = 16; for (let z = 16; z > 0; z -= .1) if (F(x, y, z) < 0) { z0 = z; z1 = z + .1; break; } for (let k = 0; k < 10; k++) { const m = (z0 + z1) / 2; if (F(x, y, m) < 0) z0 = m; else z1 = m; } return (z0 + z1) / 2; }
const C = V(0, -1, 0);
const dirAE = (az, el) => V(Math.cos(el * D) * Math.sin(az * D), Math.sin(el * D), Math.cos(el * D) * Math.cos(az * D));
export const toAE = p => { const d = p.clone().sub(C); return [Math.atan2(d.x, d.z) / D, Math.atan2(d.y, Math.hypot(d.x, d.z)) / D]; };
const CACHE = new Map();
function surf(az, el) {
  const key = az.toFixed(3) + ',' + el.toFixed(3); let s = CACHE.get(key); if (s) return s;
  const d = dirAE(az, el), at = t => F(C.x + d.x * t, C.y + d.y * t, C.z + d.z * t);
  let t1 = 24, t0 = 24;
  for (let t = 24; t > 0; t -= .3) { if (at(t) < 0) { t0 = t; t1 = t + .3; break; } }
  for (let k = 0; k < 14; k++) { const m = (t0 + t1) / 2; if (at(m) < 0) t0 = m; else t1 = m; }
  const p = C.clone().addScaledVector(d, (t0 + t1) / 2), h = .03;
  const n = V(F(p.x + h, p.y, p.z) - F(p.x - h, p.y, p.z), F(p.x, p.y + h, p.z) - F(p.x, p.y - h, p.z), F(p.x, p.y, p.z + h) - F(p.x, p.y, p.z - h)).normalize();
  s = { p, n }; CACHE.set(key, s); return s;
}

/* =====================================================================
   2. 継ぎ目の規格：(az, el) の折れ線（右側 +x。左は鏡写し）
   ===================================================================== */
// 生え際（額の中央）→ そり込み → もみあげ → 耳の前 → 耳たぶの下の三叉点
export const SEAM = [[0, 54], [14, 55.5], [28, 55], [42, 51], [54, 45], [64, 38], [71, 30], [75, 21], [77, 11], [79, 1], [82, -8], [86, -14], [88, -17]];
// 首の上の輪・前半分（仮面の下の縁）：三叉点 → 下顎の後ろ縁 → 下顎角 → 顎の下 → 中央
export const RING_F = [[88, -17], [88.5, -30], [86, -44], [77, -55], [58, -64], [32, -67], [0, -64]];
// 首の上の輪・後ろ半分（頭カバーの下の縁）：三叉点 → 耳の後ろ → うなじ
export const RING_B = [[88, -17], [96, -23], [113, -25], [141, -20], [180, -10]];
const mir = P => P.map(([a, e]) => [-a, e]);
const MASK_POLY = [...SEAM, ...RING_F.slice(1), ...mir(RING_F.slice(1, -1)).reverse(), ...mir(SEAM.slice(0)).reverse().slice(0, -1)];
// 頭カバー：継ぎ目を仮面の下へ「隠れしろ」だけずらす（生え際は下へ、もみあげは前へ）
const FLAP = SEAM.map(([a, e], i) => { const t = sstep(3, 7, i); return [a - 5 * t, e - 4.5 * (1 - t)]; });
const COVER_POLY = [...FLAP, ...RING_B.slice(1, -1), [181, -10], [181, 96], [-181, 96], [-181, -10], ...mir(RING_B.slice(1, -1)).reverse(), ...mir(FLAP).reverse().slice(0, -1)];
function polySdf(P, skip) {
  const segs = []; for (let i = 0; i < P.length; i++) { const a = P[i], b = P[(i + 1) % P.length]; segs.push([a, b, skip && skip(a, b)]); }
  const fn = (x, y, all = true) => {
    let d = 1e9, inside = false;
    for (const [a, b, sk] of segs) {
      if ((a[1] > y) !== (b[1] > y) && x < (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]) + a[0]) inside = !inside;
      if (sk && !all) continue;
      const ex = b[0] - a[0], ey = b[1] - a[1], t = clamp(((x - a[0]) * ex + (y - a[1]) * ey) / (ex * ex + ey * ey), 0, 1);
      d = Math.min(d, Math.hypot(x - a[0] - ex * t, y - a[1] - ey * t));
    }
    return inside ? -d : d;
  };
  return fn;
}
const maskSdf = polySdf(MASK_POLY);
const coverSdf = polySdf(COVER_POLY, (a, b) => Math.abs(a[0]) > 180 || Math.abs(b[0]) > 180);

/* 格子の面：sdf の内側を取り、外側で内側に隣る頂点は縁へ寄せる（縁がなめらかになる） */
function region(sdf, az0, az1, el0, el1, step) {
  const NU = Math.round((az1 - az0) / step), NV = Math.round((el1 - el0) / step), W = NU + 1, ae = [], st = [];
  for (let j = 0; j <= NV; j++) for (let i = 0; i <= NU; i++) { const a = az0 + i * step, e = el0 + j * step; ae.push([a, e]); st.push(sdf(a, e) <= 0 ? 1 : 0); }
  for (let j = 0; j <= NV; j++) for (let i = 0; i <= NU; i++) {
    const k = j * W + i; if (st[k]) continue;
    let near = false;
    for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]]) { const ii = i + di, jj = j + dj; if (ii >= 0 && ii <= NU && jj >= 0 && jj <= NV && st[jj * W + ii] === 1) near = true; }
    if (!near) continue;
    let [x, y] = ae[k];
    for (let it = 0; it < 6; it++) { const d = sdf(x, y), gx = (sdf(x + .05, y) - sdf(x - .05, y)) / .1, gy = (sdf(x, y + .05) - sdf(x, y - .05)) / .1, g2 = gx * gx + gy * gy || 1; x -= d * gx / g2; y -= d * gy / g2; }
    ae[k] = [x, y]; st[k] = 2;
  }
  const cells = [];
  for (let j = 0; j < NV; j++) for (let i = 0; i < NU; i++) {
    const a = j * W + i, b = a + 1, c = a + W, d = c + 1, q = [st[a], st[b], st[c], st[d]];
    if (q.includes(0) || !q.includes(1)) continue;
    cells.push([a, b, c, d]);
  }
  return { ae, st, cells };
}

/* ---------- 材質 ---------- */
const mat = (color, o = {}) => new THREE.MeshStandardMaterial({ color, roughness: .75, metalness: 0, side: THREE.DoubleSide, ...o });
export const SKIN = 0xe7c3a2;
const RED = new THREE.MeshStandardMaterial({ color: 0xd4372c, roughness: .4, emissive: 0x5a0d08 });
const BLUE = new THREE.MeshStandardMaterial({ color: 0x2459c4, roughness: .4, emissive: 0x0a1c44 });

/* =====================================================================
   3. 仮面
   ===================================================================== */
const AZ0 = -92, AZ1 = 92, EL0 = -70, EL1 = 58;
const YM = -6.75;                         // 口の線（上下の唇が合わさる高さ）
export const UPPER = { normal: '普通の目', smile: '笑い目', wide: '見開き＋眉上げ', closed: '閉じ目' };
export const LOWER = {
  close: { label: '閉じた口', jaw: 0, half: 2.0 },
  a: { label: 'あ', jaw: 20, half: 2.3 },
  i: { label: 'い', jaw: 5, half: 2.5 },
  u: { label: 'う', jaw: 6, half: 1.0 },
  e: { label: 'え', jaw: 11, half: 2.3 },
  o: { label: 'お', jaw: 14, half: 1.4 },
  smile: { label: '笑い口', jaw: 3, half: 2.6 },
};
// 下顎への重み。口の幅の中は口の線で 0/1 に切れ、外は高さでなめらかに（頬は途中まで）
function jawW(p, half) {
  const ax = Math.abs(p.x);
  const front = p.y > YM ? .45 * sstep(-3, YM, p.y) : .45 + .55 * sstep(YM, -8.5, p.y);
  const side = sstep(-1.5, -8.5, p.y);
  const soft = side + (front - side) * sstep(2.5, 5, p.z);
  const m = sstep(half + .8, half, ax) * sstep(3.5, 5.5, p.z);
  return m * (p.y < YM ? 1 : 0) + (1 - m) * soft;
}

function buildMask(parent) {
  const R = region(maskSdf, AZ0, AZ1, EL0, EL1, 1.25);
  const n = R.ae.length, pos = new Float32Array(n * 3), uv = new Float32Array(n * 2), rest = new Float32Array(n * 3), w = new Float32Array(n);
  const used = new Uint8Array(n); for (const c of R.cells) for (const k of c) used[k] = 1;
  for (let k = 0; k < n; k++) {
    const [a, e] = R.ae[k]; uv[k * 2] = (a - AZ0) / (AZ1 - AZ0); uv[k * 2 + 1] = (e - EL0) / (EL1 - EL0);
    if (!used[k]) continue;
    const s = surf(a, e), p = s.p.clone().addScaledVector(s.n, .04);
    rest[k * 3] = pos[k * 3] = p.x; rest[k * 3 + 1] = pos[k * 3 + 1] = p.y; rest[k * 3 + 2] = pos[k * 3 + 2] = p.z;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  const P = k => V(rest[k * 3], rest[k * 3 + 1], rest[k * 3 + 2]);
  // 口の幅が変わると重みと切れ目（三角形を抜く所）を作り直す
  let curHalf = -1;
  function setHalf(half) {
    if (half === curHalf) return; curHalf = half;
    for (let k = 0; k < n; k++) if (used[k]) w[k] = jawW(P(k), half);
    const idx = [], cut = (...ks) => {
      let up = 0, lo = 0;
      for (const k of ks) { const x = Math.abs(rest[k * 3]), y = rest[k * 3 + 1], z = rest[k * 3 + 2]; if (x > half || z < 4) return false; if (y < YM) lo++; else up++; }
      return up && lo;
    };
    for (const [a, b, c, d] of R.cells) {
      if (!cut(a, c, b)) idx.push(a, b, c);          // 外から見て表になる向き
      if (!cut(b, c, d)) idx.push(b, d, c);
    }
    g.setIndex(idx);
  }
  setHalf(2.0);
  // 模様のキャンバス
  const cv = document.createElement('canvas'); cv.width = cv.height = 1024;
  const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
  const m = mat(0xffffff, { map: tex, roughness: .62, side: THREE.FrontSide });
  const mesh = new THREE.Mesh(g, m); parent.add(mesh);
  g.computeVertexNormals();
  // 口の中（下顎に付く暗い袋。唇の切れ目から見える）
  return { mesh, g, rest, w, n, used, setHalf, cv, tex, mat: m, R };
}

/* 模様：顔の 3D の点 → (az, el) → キャンバスの画素 */
const ZC = new Map(), fz = (x, y) => { const k = Math.round(x * 20) + ',' + Math.round(y * 20); let z = ZC.get(k); if (z === undefined) { z = frontZ(Math.round(x * 20) / 20, Math.round(y * 20) / 20); ZC.set(k, z); } return z; };
const PX = (x, y) => { const [a, e] = toAE(V(x, y, fz(x, y))); return [(a - AZ0) / (AZ1 - AZ0) * 1024, (EL1 - e) / (EL1 - EL0) * 1024]; };
const SPLIT_Y = -.4;                                                 // 上下の分け目（目の下）
const splitPx = () => PX(0, SPLIT_Y)[1];
function pathPts(ctx, pts, close) { ctx.beginPath(); pts.forEach(([x, y], i) => { const [u, v] = PX(x, y); i ? ctx.lineTo(u, v) : ctx.moveTo(u, v); }); if (close) ctx.closePath(); }
function curve(x0, x1, yf, n = 16) { const o = []; for (let i = 0; i <= n; i++) { const x = x0 + (x1 - x0) * i / n; o.push([x, yf(x, i / n)]); } return o; }
const SKIN_CSS = '#e7c3a2', INK = '#3a2a22', LIP = '#c07a6c', LIP2 = '#a85f55';
function paintUpper(ctx, key, blink, showSplit) {
  const sy = splitPx();
  ctx.save(); ctx.beginPath(); ctx.rect(0, 0, 1024, sy); ctx.clip();
  ctx.fillStyle = SKIN_CSS; ctx.fillRect(0, 0, 1024, 1024);
  for (const s of [1, -1]) {
    const ex = 3.3 * s, ey = 1.35, hw = 1.35;
    // 眉
    const lift = key === 'wide' ? .55 : key === 'smile' ? .12 : 0;
    ctx.lineCap = 'round'; ctx.strokeStyle = '#4a3428'; ctx.lineWidth = key === 'wide' ? 9 : 10;
    pathPts(ctx, curve(1.5 * s, 5.3 * s, (x, t) => 3.55 + lift + .5 * Math.sin(Math.PI * Math.min(1, t * 1.25)) - .2 * t + (key === 'wide' ? .35 * Math.sin(Math.PI * t) : 0))); ctx.stroke();
    // 目
    let open = key === 'closed' ? 0 : key === 'wide' ? 1.35 : 1;
    open *= 1 - blink;
    ctx.lineWidth = 5; ctx.strokeStyle = INK;
    if (key === 'smile' && blink < .5) {
      pathPts(ctx, curve(ex - hw, ex + hw, (x, t) => ey - .15 + .55 * Math.sin(Math.PI * t))); ctx.lineWidth = 7; ctx.stroke();
      continue;
    }
    if (open < .08) { pathPts(ctx, curve(ex - hw, ex + hw, (x, t) => ey - .1 - .2 * Math.sin(Math.PI * t))); ctx.lineWidth = 6; ctx.stroke(); continue; }
    const up = (x, t) => ey + .62 * open * Math.sin(Math.PI * t) ** .8, lo = (x, t) => ey - .38 * Math.min(1, open * 1.1) * Math.sin(Math.PI * t) ** .9;
    const outline = [...curve(ex - hw, ex + hw, up), ...curve(ex + hw, ex - hw, (x, t) => lo(x, 1 - t))];
    pathPts(ctx, outline, true); ctx.fillStyle = '#f7f3ec'; ctx.fill();
    ctx.save(); pathPts(ctx, outline, true); ctx.clip();
    const [cu, cv] = PX(ex + .12 * s, ey + .08), r = (key === 'wide' ? .52 : .6) / (2.6 / 1024 * 180 / 1.25) * 1.25;
    const rr = Math.abs(PX(ex + .6, ey)[0] - PX(ex, ey)[0]) * (key === 'wide' ? .8 : 1);
    ctx.fillStyle = '#4b3324'; ctx.beginPath(); ctx.arc(cu, cv, rr, 0, 7); ctx.fill();
    ctx.fillStyle = '#120c09'; ctx.beginPath(); ctx.arc(cu, cv, rr * .45, 0, 7); ctx.fill();
    ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(cu - rr * .3, cv - rr * .35, rr * .18, 0, 7); ctx.fill();
    void r; ctx.restore();
    ctx.lineWidth = 6; ctx.strokeStyle = INK; pathPts(ctx, curve(ex - hw - .1, ex + hw + .05, up)); ctx.stroke();
    ctx.lineWidth = 2.5; ctx.strokeStyle = '#8a6a58'; pathPts(ctx, curve(ex - hw, ex + hw, lo)); ctx.stroke();
  }
  ctx.restore();
  if (showSplit) { ctx.save(); ctx.strokeStyle = '#0f7d70'; ctx.lineWidth = 4; ctx.setLineDash([14, 10]); ctx.beginPath(); ctx.moveTo(0, sy); ctx.lineTo(1024, sy); ctx.stroke(); ctx.restore(); }
}
function paintLower(ctx, key, showSplit) {
  const sy = splitPx(), L = LOWER[key], hw = L.half + .25;
  ctx.save(); ctx.beginPath(); ctx.rect(0, sy, 1024, 1024 - sy); ctx.clip();
  ctx.fillStyle = SKIN_CSS; ctx.fillRect(0, 0, 1024, 1024);
  if (key === 'smile') { for (const s of [1, -1]) { const [u, v] = PX(4.2 * s, -4.2); const g = ctx.createRadialGradient(u, v, 0, u, v, 60); g.addColorStop(0, 'rgba(220,120,110,.35)'); g.addColorStop(1, 'rgba(220,120,110,0)'); ctx.fillStyle = g; ctx.fillRect(u - 60, v - 60, 120, 120); } }
  const lift = key === 'smile' ? .55 : key === 'i' ? .15 : 0;
  const yU = (x, t) => YM + .02 + (.75 - .35 * Math.abs(2 * t - 1) ** 2) * Math.sin(Math.PI * t) ** .6 - .12 * Math.exp(-((x / .45) ** 2)) + lift * Math.abs(2 * t - 1) ** 3;
  const yL = (x, t) => YM - .02 - .85 * Math.sin(Math.PI * t) ** .7 + lift * Math.abs(2 * t - 1) ** 3;
  // 上唇・下唇（口の線で分かれ、下唇は下顎と一緒に動く）
  pathPts(ctx, [...curve(-hw, hw, yU), ...curve(hw, -hw, (x, t) => YM + lift * Math.abs(1 - 2 * t) ** 3 + .01)], true); ctx.fillStyle = LIP2; ctx.fill();
  pathPts(ctx, [...curve(-hw, hw, (x, t) => YM - .01 + lift * Math.abs(2 * t - 1) ** 3), ...curve(hw, -hw, (x, t) => yL(x, 1 - t))], true); ctx.fillStyle = LIP; ctx.fill();
  ctx.lineWidth = 3.5; ctx.strokeStyle = '#6e3a33'; pathPts(ctx, curve(-hw, hw, (x, t) => YM + lift * Math.abs(2 * t - 1) ** 3)); ctx.stroke();
  if (key === 'smile') { ctx.lineWidth = 3; ctx.strokeStyle = '#a87866'; for (const s of [1, -1]) { pathPts(ctx, curve(s * (hw + .3), s * (hw + .9), (x, t) => YM + .9 - 1.9 * t)); ctx.stroke(); } }
  ctx.restore();
  if (showSplit) { ctx.save(); ctx.strokeStyle = '#0f7d70'; ctx.lineWidth = 4; ctx.setLineDash([14, 10]); ctx.beginPath(); ctx.moveTo(0, sy); ctx.lineTo(1024, sy); ctx.stroke(); ctx.restore(); }
}

/* =====================================================================
   4. 頭カバー（地肌・短髪・帽子＋短髪）。耳はどれにも付く
   ===================================================================== */
export const COVERS = { skin: '地肌', short: '短髪', cap: '帽子＋短髪', beanie: 'ニット帽＋短髪' };
function coverGeo(offset, sdf = coverSdf, el0 = -32) {
  const R = region(sdf, -180, 180, el0, 90, 1.5);
  const pos = [], idx = [], map = new Map();
  const vid = k => { if (map.has(k)) return map.get(k); const [a, e] = R.ae[k], s = surf(a, e), p = s.p.clone().addScaledVector(s.n, offset(a, e, s)); map.set(k, pos.length / 3); pos.push(p.x, p.y, p.z); return map.get(k); };
  for (const [a, b, c, d] of R.cells) { const A = vid(a), B = vid(b), Cc = vid(c), Dd = vid(d); idx.push(A, Cc, B, B, Cc, Dd); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
  return g;
}
const edgeDist = (a, e) => { const dm = maskSdf(a, e), dc = -coverSdf(a, e, false); return dm <= 0 ? 0 : Math.min(dm, dc); };
// 皮膚：隠れしろ（仮面の下）は少し沈める
const skinOff = (a, e) => -.12 * sstep(1, -1.5, maskSdf(a, e));
// 髪の厚み：頭頂 1.2、横 .8、うなじ .5。継ぎ目と下の縁で 0 へ
const hairOff = (a, e) => skinOff(a, e) + (.45 + .8 * sstep(-15, 50, e)) * sstep(0, 7, edgeDist(a, e)) + .04;
function buildEars(parent, m) {
  const out = [];
  for (const s of [1, -1]) {
    const g = new THREE.SphereGeometry(1, 28, 20), p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {   // 耳の形：上が広く下（耳たぶ）が細い、外側の面は少しくぼむ
      let x = p.getX(i), y = p.getY(i), z = p.getZ(i);
      const wz = 1.75 * (y > 0 ? 1 : .72 + .28 * (1 + y)), dent = x > 0 ? .55 * sq(1 - (y * 1.15) ** 2 - (z * 1.2) ** 2) : 0;
      p.setXYZ(i, (x * .55 - dent * .9) , y * 3.2, z * wz);
    }
    g.computeVertexNormals();
    const e = new THREE.Mesh(g, m); e.position.set(s * 7.95, 1.1, -1.05); e.rotation.set(-.2, s * .38, 0); if (s < 0) e.scale.x = -1;
    parent.add(e); out.push(e);
  }
  return out;
}
function buildCover(parent, key) {
  const grp = new THREE.Group(); parent.add(grp);
  const skinM = mat(SKIN, { roughness: .62 }), hairM = mat(0x2d221c, { roughness: .95 });
  grp.add(new THREE.Mesh(coverGeo(skinOff), skinM));
  buildEars(grp, skinM);
  if (key !== 'skin') grp.add(new THREE.Mesh(coverGeo(hairOff), hairM));
  if (key === 'cap' || key === 'beanie') {
    const cm = mat(key === 'cap' ? 0x2b4f8a : 0x9a3b2f, { roughness: .85 });
    // 帽子の縁：前は眉の上、横は耳の上、後ろは後頭の下。この線から上を髪の外側にかぶせる
    const band = key === 'cap' ? (a => interp([[0, 34], [60, 33], [90, 34], [125, 16], [180, 2]], Math.abs(a))) : (a => interp([[0, 31], [60, 31], [90, 33], [125, 12], [180, -4]], Math.abs(a)));   // 横は耳の上を通る
    const sdf = (a, e) => band(a) - e;
    const top = key === 'cap' ? .5 : 1.0;
    const capOff = (a, e) => 1.25 + .25 + top * Math.max(0, Math.sin(e * D)) ** 2;
    grp.add(new THREE.Mesh(coverGeo(capOff, sdf, -10), cm));
    if (key === 'cap') {   // つば：縁の前半分から水平に張り出す
      const N = 24, M = 8, pos = [], idx = [];
      for (let j = 0; j <= M; j++) for (let i = 0; i <= N; i++) {
        const a = -62 + 124 * i / N, e = band(a), s = surf(a, e), p = s.p.clone().addScaledVector(s.n, 1.55);
        const L = 7.2 * sq(1 - (a / 64) ** 2), d = V(Math.sin(a * D), -.12, Math.cos(a * D)).normalize(), r = j / M;
        p.addScaledVector(d, L * r).add(V(0, -1.0 * (a / 62) ** 2 * r, 0)); pos.push(p.x, p.y, p.z);
      }
      for (let j = 0; j < M; j++) for (let i = 0; i < N; i++) { const a = j * (N + 1) + i; idx.push(a, a + N + 1, a + 1, a + 1, a + N + 1, a + N + 2); }
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
      grp.add(new THREE.Mesh(g, cm));
    } else {
      const s = surf(0, 90), pom = new THREE.Mesh(new THREE.IcosahedronGeometry(2.2, 2), cm); pom.position.copy(s.p).addScaledVector(s.n, 4.2); grp.add(pom);
      const sdf2 = (a, e) => Math.max(band(a) - e, e - band(a) - 9);
      grp.add(new THREE.Mesh(coverGeo((a, e) => capOff(a, e) + .55, sdf2, -10), cm));   // 折り返し
    }
  }
  return grp;
}

/* 継ぎ目と首の上の輪の線 */
function lineOn(parent, P, m, r, off = .12) {
  const pts = P.map(([a, e]) => { const s = surf(a, e); return s.p.clone().addScaledVector(s.n, off); });
  const mesh = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), P.length * 6, r, 6), m); parent.add(mesh); return { mesh, pts };
}

/* =====================================================================
   窓口
   ===================================================================== */
export function createHead(G) {
  const sk = G.skull, mand = G.mand;
  const maskG = new THREE.Group(), coverG = new THREE.Group(); sk.add(maskG); sk.add(coverG);
  const MK = buildMask(maskG);
  const mouth = new THREE.Mesh(new THREE.SphereGeometry(1, 20, 14), new THREE.MeshBasicMaterial({ color: 0x2a1512 }));
  mouth.scale.set(2.6, 2.4, 2.6); mouth.position.set(0, -6.3, 5.9); mand.add(mouth);        // 口の中（下顎の局所。頭蓋では (0,-6.9,7.2)。骨より前、唇より後ろ）
  const seamL = new THREE.Group(); coverG.add(seamL);
  const seamParts = [lineOn(seamL, SEAM, RED, .13), lineOn(seamL, mir(SEAM), RED, .13), lineOn(seamL, RING_B, BLUE, .1, .05), lineOn(seamL, mir(RING_B), BLUE, .1, .05)];
  // 前半分の輪は下顎と一緒に動くので毎フレーム作り直す
  const ringF = [RING_F, mir(RING_F)].map(P => { const pts = P.map(([a, e]) => { const s = surf(a, e); return s.p.clone().addScaledVector(s.n, .1); }); const m = new THREE.Mesh(new THREE.BufferGeometry(), BLUE); maskG.add(m); return { pts, m }; });
  const off = { mask: 0, cover: 0 };
  let cover = null, coverKey = '', upper = 'normal', lower = 'close', blink = 0, showSplit = true, jaw = 0, explode = 0;
  const ctx = MK.cv.getContext('2d');
  function repaint() { paintUpper(ctx, upper, blink, showSplit); paintLower(ctx, lower, showSplit); MK.tex.needsUpdate = true; }
  const restInv = new THREE.Matrix4().makeTranslation(0, -.6, 1.3).invert(), Mrel = new THREE.Matrix4(), pp = V(0, 0, 0);
  let lastKey = '';
  const api = {
    UPPER, LOWER, COVERS, seamParts,
    get state() { return { upper, lower, blink, cover: coverKey, jaw }; },
    setCover(k) { if (cover) { coverG.remove(cover); cover.traverse(o => { o.geometry?.dispose(); if (o.material && o.material !== RED && o.material !== BLUE) o.material.dispose(); }); } cover = buildCover(coverG, k); coverKey = k; },
    setUpper(k) { upper = k; repaint(); },
    setLower(k) { lower = k; MK.setHalf(LOWER[k].half); repaint(); lastKey = ''; },
    setBlink(v) { if (v !== blink) { blink = v; repaint(); } },
    setSplit(v) { showSplit = v; repaint(); },
    setSeam(v) { seamL.visible = v; ringF.forEach(r => r.m.visible = v); },
    setExplode(v) { explode = v; },
    // 二つの殻を付ける・外す（それぞれ別に）。off は外す途中の動き（0＝付いている、1＝頭から離れた位置）
    setPart(k, on) { (k === 'mask' ? [maskG, mouth] : [coverG]).forEach(o => o.visible = on); },
    hasPart: k => (k === 'mask' ? maskG : coverG).visible,
    setPartOffset(k, v) { off[k] = v; },
    jawTarget: () => LOWER[lower].jaw,
    // 毎フレーム：下顎の骨の今の位置で仮面の頂点を混ぜる
    update() {
      mand.updateMatrix(); Mrel.multiplyMatrices(mand.matrix, restInv);
      const em = explode + off.mask, ec = explode + off.cover;
      maskG.position.set(0, 0, 4.5 * em); coverG.position.set(0, 7 * ec, -2 * ec);
      const key = Mrel.elements.map(v => v.toFixed(4)).join() + lower;
      if (key === lastKey) return; lastKey = key;
      const { rest: R, w, n, used } = MK, out = MK.g.attributes.position.array;
      for (let i = 0; i < n; i++) {
        if (!used[i]) continue;
        const x = R[i * 3], y = R[i * 3 + 1], z = R[i * 3 + 2];
        pp.set(x, y, z).applyMatrix4(Mrel);
        out[i * 3] = x + (pp.x - x) * w[i]; out[i * 3 + 1] = y + (pp.y - y) * w[i]; out[i * 3 + 2] = z + (pp.z - z) * w[i];
      }
      MK.g.attributes.position.needsUpdate = true; MK.g.computeVertexNormals();
      for (const r of ringF) {
        const pts = r.pts.map(p => { const ww = jawW(p, 2); return p.clone().lerp(p.clone().applyMatrix4(Mrel), ww); });
        r.m.geometry.dispose(); r.m.geometry = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 40, .1, 6);
      }
      // 継ぎ目の上の仮面の点がどれだけ動いたか（隠れしろ 1cm に収まるか）
      let sm = 0; for (const [a, e] of SEAM) { const p = surf(a, e).p, ww = jawW(p, 2); sm = Math.max(sm, p.distanceTo(p.clone().applyMatrix4(Mrel)) * ww); }
      api.seamShift = sm;
      api.ringShift = (() => { const p = r0; return p.distanceTo(p.clone().applyMatrix4(Mrel)) * jawW(p, 2); })();
    },
    seamShift: 0, ringShift: 0,
  };
  const r0 = surf(0, -64).p.clone();
  api.setCover('short'); repaint();
  return api;
}
