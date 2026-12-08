// 付属品：靴・手袋・帽子・髪・仮面（Three.js）
// 方針：どれも「骨に固定した殻」。関節をまたぐところだけ、二つの骨のあいだで頂点を曲げる。
//   靴   … 後足部の殻＋つま先の殻。母趾球の横の軸（MTP）で折れる。かかとを上げても指は床に残る。
//   手袋 … 指の節ごとのカプセル＋手のひら＋手首のカフ（前腕＝橈骨に付く）。三つの値の手にそのまま付いてくる。
//   帽子 … 頭蓋に乗る硬い殻。帽子の輪（額・耳の上・後頭部）で支える。髪の殻があればその上に乗る。
//   仮面 … 顔の骨の稜線（眉弓・鼻根・頬骨）に当てる。頭蓋と一緒に動き、下顎とは動かない。
//          口元のマスクだけは例外で、上は頭蓋、下は下顎について伸びる。
// 品目は ITEMS に一行足せば増やせる（build が骨に殻を付け、必要なら update を返す）。
// 肉の厚み（cm）は全品目の当たり面を外へずらす。部位ごとに効き方を変える（ふくらはぎ大、頭小）。
import * as THREE from 'three';

const D = Math.PI / 180;
const V = (x, y, z) => new THREE.Vector3(x, y, z);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const sstep = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const sq = v => Math.sqrt(Math.max(0, v));
const spow = (v, e) => Math.sign(v) * Math.abs(v) ** e;
const interp = (tab, x) => {
  if (x <= tab[0][0]) return tab[0][1];
  for (let i = 1; i < tab.length; i++) if (x <= tab[i][0]) { const [a, va] = tab[i - 1], [b, vb] = tab[i]; return va + (vb - va) * (x - a) / (b - a); }
  return tab[tab.length - 1][1];
};
const smax = (a, b, k = 3) => { const m = Math.max(a, b); return m + Math.log(Math.exp(k * (a - m)) + Math.exp(k * (b - m))) / k; };

/* ---------- 汎用：格子の面 ---------- */
function gridGeo(nu, nv, fn, keep) {
  const pos = [], idx = [], P = [];
  for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) { const p = fn(i, j); P.push(p); pos.push(p.x, p.y, p.z); }
  const W = nu + 1;
  for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
    const a = j * W + i, b = a + 1, c = a + W, d = c + 1;
    if (keep && !keep(P[a], P[b], P[c], P[d], i, j)) continue;
    idx.push(a, c, b, b, c, d);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
  return g;
}
// 超楕円体（手のひら・板）
function superEllipsoid(rx, ry, rz, p = 2.8, seg = 24) {
  const g = new THREE.SphereGeometry(1, seg, Math.round(seg * .7)), a = g.attributes.position;
  for (let i = 0; i < a.count; i++) {
    const x = a.getX(i), y = a.getY(i), z = a.getZ(i), n = (Math.abs(x) ** p + Math.abs(y) ** p + Math.abs(z) ** p) ** (1 / p) || 1;
    a.setXYZ(i, x / n * rx, y / n * ry, z / n * rz);
  }
  g.computeVertexNormals(); return g;
}
// 輪のロフト（筒）：ring(a) → {c, rx, rz}（y を軸とする）
function tubeY(y0, y1, ring, n = 16, radial = 24, open = true) {
  return gridGeo(radial, n, (i, j) => {
    const y = y0 + (y1 - y0) * j / n, { cx, cz, rx, rz } = ring(y), t = i / radial * Math.PI * 2;
    return V(cx + rx * Math.cos(t), y, cz + rz * Math.sin(t));
  });
}

/* ---------- 関節をまたぐ殻：頂点ごとに 0→1 の重みで二つ目の骨へ ---------- */
// rest：親の骨の局所座標。w：0 なら親のまま、1 なら子の回転（pivot まわり）にそのまま従う。
function makeBend(g, pivot, weightFn) {
  const p = g.attributes.position, rest = Float32Array.from(p.array), w = new Float32Array(p.count);
  for (let i = 0; i < p.count; i++) w[i] = weightFn(V(rest[i * 3], rest[i * 3 + 1], rest[i * 3 + 2]));
  g.userData.bend = { rest, w, pivot: pivot.clone() };
  return g;
}
const _I = new THREE.Quaternion(), _q = new THREE.Quaternion(), _v = V(0, 0, 0);
const QSTEP = 24, _qs = Array.from({ length: QSTEP + 1 }, () => new THREE.Quaternion());
function applyBend(g, q) {
  const { rest, w, pivot } = g.userData.bend, out = g.attributes.position.array;
  for (let k = 0; k <= QSTEP; k++) _qs[k].copy(_I).slerp(q, k / QSTEP);
  for (let i = 0; i < w.length; i++) {
    const x = rest[i * 3], y = rest[i * 3 + 1], z = rest[i * 3 + 2];
    if (w[i] <= 0) { out[i * 3] = x; out[i * 3 + 1] = y; out[i * 3 + 2] = z; continue; }
    _v.set(x - pivot.x, y - pivot.y, z - pivot.z).applyQuaternion(_qs[Math.round(w[i] * QSTEP)]).add(pivot);
    out[i * 3] = _v.x; out[i * 3 + 1] = _v.y; out[i * 3 + 2] = _v.z;
  }
  g.attributes.position.needsUpdate = true; g.computeVertexNormals();
}

/* ---------- 材質 ---------- */
const mat = (color, o = {}) => new THREE.MeshStandardMaterial({ color, roughness: .75, metalness: 0, side: THREE.DoubleSide, ...o });
const RED = new THREE.MeshStandardMaterial({ color: 0xd4372c, roughness: .4, emissive: 0x5a0d08 });

/* =====================================================================
   靴：後足部の局所座標（原点＝足首の中心、+z つま先、足裏 y=-8）。左足で作って x を s 倍
   ===================================================================== */
const MTP0 = V(-2.2, -6.8, 13.6), MTP1 = V(.3, -6.95, 14.0);
const BALL = MTP0.clone().add(MTP1).multiplyScalar(.5);
const SOLE_Y = -8, Z0 = -7.6, Z1 = 20.6;
const XMED = [[-7.6, .4], [-6.9, -1.5], [-5.6, -2.5], [-3, -2.8], [3, -2.9], [9, -3.4], [13.5, -3.75], [16.5, -3.5], [18.8, -2.8], [20.0, -1.7], [20.6, -.5]];
const XLAT = [[-7.6, .4], [-6.9, 2.2], [-5.6, 3.2], [-2, 3.6], [5, 4.8], [10, 5.7], [12.8, 5.95], [15.0, 5.3], [17.0, 4.0], [19.0, 2.3], [20.0, .8], [20.6, -.5]];
const HUP = [[-7.6, 5.2], [-5, 5.5], [-2, 6.4], [1, 7.0], [3, 7.0], [6, 5.8], [10, 4.3], [13.5, 3.3], [17, 2.9], [19.5, 2.1], [20.6, .7]];
const HUP_TALL = [[-7.6, 7.5], [-5, 8.5], [-2, 9.5], [1, 9.0], [3, 7.6], [6, 5.9], [10, 4.3], [13.5, 3.3], [17, 2.9], [19.5, 2.1], [20.6, .7]];

const SHOES = {
  sneaker: { label: 'スニーカー', T: 2.8, upper: 0xeeeeea, sole: 0xf7f4ee, accent: 0x2b5fbf, open: [.3, -1.9, 3.3, 4.5], tall: false, laces: true },
  tabi: { label: '地下足袋', T: 1.0, upper: 0x26324d, sole: 0x34302c, open: [.4, -1.2, 3.0, 3.2], tall: true, split: true, shaft: 17 },
  boots: { label: 'ブーツ', T: 3.4, upper: 0x6b4428, sole: 0x2a2421, open: [.4, -1.2, 3.1, 3.4], tall: true, shaft: 27 },
};

function buildShoe(G, s, o, f) {
  const L = G.legs[s], parts = [], bends = [], markers = [];
  const mir = p => V(s * p.x, p.y, p.z);
  const ease = .3 + .3 * f, NZ = 72, NT = 28;
  const zAt = j => Z0 + (Z1 - Z0) * j / NZ;
  const edge = z => { const k = Math.min(1, (z - Z0) / .9, (Z1 - z) / .9); return [interp(XMED, z) - ease * k, interp(XLAT, z) + ease * k]; };
  const hAt = z => interp(o.tall ? HUP_TALL : HUP, z) + .3 * f;
  const [ox, oz, orx, orz] = o.open;
  const inOpen = p => ((p.x - ox) / (orx + .2 * f)) ** 2 + ((p.z - oz) / orz) ** 2 < 1 && p.y > SOLE_Y + 2.5;
  const inSplit = p => o.split && p.z > 15.4 && Math.abs(p.x - (-1.0 - .05 * (p.z - 14))) < .3;
  const keep = (...q) => q.slice(0, 4).filter(inOpen).length < 3 && q.slice(0, 4).filter(inSplit).length < 2;
  // 甲の殻
  const upPt = (z, th, out = 0) => {
    const [a, b] = edge(z), cx = (a + b) / 2, hw = (b - a) / 2 + out, hh = hAt(z) + out;
    return V(cx + hw * spow(Math.cos(th), .75), SOLE_Y + .25 + hh * Math.abs(Math.sin(th)) ** .75, z);
  };
  const up = gridGeo(NT, NZ, (i, j) => upPt(zAt(j), Math.PI * i / NT), keep);
  // 靴底（角の丸い板）
  const T = o.T, NR = 28;
  const sole = gridGeo(NR, NZ, (i, j) => {
    const z = zAt(j), [a, b] = edge(z), cx = (a + b) / 2, hw = (b - a) / 2 + .2, t = i / NR * Math.PI * 2;
    const yc = SOLE_Y - T / 2 + .25, hh = T / 2 + .25, toe = z > 17 ? (z - 17) ** 2 * .06 * (Math.sin(t) < 0 ? 1 : .3) : 0;
    return V(cx + hw * spow(Math.cos(t), .34), yc + hh * spow(Math.sin(t), .34) + toe, z);
  }, (...q) => q.slice(0, 4).filter(inSplit).length < 2);
  // 鏡写しして、母趾球の軸で曲げる重みを付ける
  const nf = V(-L.axis.z, 0, L.axis.x).normalize(), ball = mir(BALL);
  const wFn = p => sstep(-1.4, 1.6, p.clone().sub(ball).dot(nf));
  for (const g of [up, sole]) {
    const a = g.attributes.position; for (let i = 0; i < a.count; i++) a.setX(i, s * a.getX(i));
    if (s < 0) { const ix = g.index.array; for (let i = 0; i < ix.length; i += 3) { const t = ix[i + 1]; ix[i + 1] = ix[i + 2]; ix[i + 2] = t; } }
    makeBend(g, ball, wFn); bends.push(g);
  }
  const mU = mat(o.upper, { roughness: o.tall && !o.split ? .5 : .8 }), mS = mat(o.sole, { roughness: .9 });
  parts.push(add(L.rear, new THREE.Mesh(up, mU)), add(L.rear, new THREE.Mesh(sole, mS)));
  // 靴ひも（甲の上、曲がらない範囲）
  if (o.laces) for (const z of [1.5, 3.2, 4.9, 6.6, 8.3]) {
    const [a, b] = edge(z), cx = (a + b) / 2, y = SOLE_Y + .25 + hAt(z) + .12;
    const g = new THREE.CylinderGeometry(.13, .13, 2.6, 6); g.rotateZ(Math.PI / 2); g.translate(s * cx, y, z);
    parts.push(add(L.rear, new THREE.Mesh(g, mat(o.accent))));
  }
  if (o.accent) {   // 横の線（甲の殻の上に少し浮かせる）
    const g = gridGeo(1, 30, (i, j) => { const z = -6.5 + 17.5 * j / 30, th = (.1 + .11 * i + .12 * Math.sin(j / 30 * Math.PI)) * Math.PI, p = upPt(z, th, .06); p.x *= s; return p; });
    add(L.rear, new THREE.Mesh(g, mat(o.accent)));
  }
  // 折れ線（MTP の軸、朱）と、かかとの当たり
  const crease = [V(-4.2, SOLE_Y + .5, 13.9), V(-1, SOLE_Y + .5, 14.1), V(2.5, SOLE_Y + .5, 13.0), V(6.3, SOLE_Y + .5, 12.0)].map(mir);
  markers.push(add(L.rear, new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(crease), 20, .2, 6), RED)));
  const heel = add(L.rear, new THREE.Mesh(new THREE.SphereGeometry(.6, 10, 8), RED)); heel.position.copy(mir(V(.4, SOLE_Y + 3, -7.9))); markers.push(heel);
  // 筒（脛骨に付く）
  if (o.shaft) {
    const H = o.shaft, cf = .55 * f;
    const ring = y => {
      const a = y + 40;
      return {
        cx: s * interp([[-3, .6], [6, .7], [22, .9]], a), cz: interp([[-3, -.6], [0, -.3], [6, -.2], [15, -.9], [24, -1.4]], a),
        rx: interp([[-3, 3.9], [0, 3.6], [6, 3.1], [15, 3.9], [24, 4.7], [30, 4.9]], a) + .35 + cf,
        rz: interp([[-3, 4.6], [0, 4.0], [6, 3.3], [15, 4.4], [24, 5.3], [30, 5.5]], a) + .35 + cf,
      };
    };
    const g = tubeY(-43, -40 + H, ring, 24, 28);
    parts.push(add(L.tibia, new THREE.Mesh(g, mU)));
    if (o.split) {   // 足袋のこはぜ（内側の留め具）
      for (let k = 0; k < 4; k++) { const y = -38 + k * 3.6, r = ring(y); const m = add(L.tibia, new THREE.Mesh(new THREE.BoxGeometry(.25, .9, .7), mat(0xb9a57a, { metalness: .6, roughness: .35 }))); m.position.set(r.cx - s * r.rx * .99, y, r.cz - .8); }
    }
    const rim = add(L.tibia, new THREE.Mesh(new THREE.TorusGeometry(1, .07, 6, 40), RED)); const r = ring(-40 + H);
    rim.position.set(r.cx, -40 + H, r.cz); rim.rotation.x = Math.PI / 2; rim.scale.set(r.rx, r.rz, 1); markers.push(rim);
  }
  return {
    parts, markers, lift: T,
    update() { const q = L.toes[0].quaternion; for (const g of bends) applyBend(g, q); },
  };
}

/* =====================================================================
   手袋：指の節・親指・手のひら（手の局所）＋カフ（橈骨の局所）
   ===================================================================== */
const FING = { len: [[3.9, 2.3, 1.7], [4.3, 2.7, 1.9], [4.0, 2.6, 1.8], [3.2, 1.9, 1.6]], r: [.46, .48, .44, .38] };
const GLOVES = {
  glove: { label: '手袋', color: 0x2a2624, fingers: 3, cuff: 7 },
  open: { label: 'オープンフィンガー', color: 0x8c1f1c, fingers: .55, cuff: 5, pad: true, strap: 0x1f1d1c },
  tekko: { label: '手甲', color: 0x25324e, tekko: true },
};
function cap(parent, r, L, m, y0 = 0) {
  const g = new THREE.CapsuleGeometry(r, Math.max(.02, L), 6, 14); g.translate(0, y0 - L / 2, 0);
  return add(parent, new THREE.Mesh(g, m));
}
function buildGlove(G, s, o, f) {
  const sd = G.side[s], H = sd.H, parts = [], markers = [], m = mat(o.color, { roughness: .6 });
  const fl = .25 * f;
  const cuffRing = (k = 0) => y => { const u = clamp((y + 25) / 13, 0, 1); return { cx: -s * .8, cz: .15, rx: 2.85 + .6 * u + k + fl, rz: 2.75 + .5 * u + k + fl }; };
  if (!o.tekko) {
    // 指：節ごとのカプセル。fingers=3 なら指先まで、0.55 なら基節の途中まで
    H.fingers.forEach((F, k) => {
      const r = FING.r[k] * 1.9 + .12 + fl * .4, [l0, l1, l2] = FING.len[k];
      cap(F.mcp, r, l0 * Math.min(1, o.fingers) - .1, m, -.1);
      if (o.fingers >= 2) { cap(F.pip, r * .92, l1, m); cap(F.dip, r * .84, l2 + .2, m); }
    });
    cap(H.cmc, 1.25 + fl, 3.6, m, -.2);                       // 親指の付け根（母指球）
    cap(H.tm, .98 + fl * .5, o.fingers >= 2 ? 3.0 : 1.6, m);
    if (o.fingers >= 2) cap(H.ti, .9 + fl * .5, 2.6, m);
    // 手のひら（甲側は薄く、手のひら側は厚い）
    const palm = add(sd.hand, new THREE.Mesh(superEllipsoid(1.6 + fl, 4.6, 3.6 + fl, 2.8), m)); palm.position.set(-s * .12, -5.7, .1);
    // カフ（前腕＝橈骨に付く。手首は手のひらと重ねて隙間を隠す）
    parts.push(add(sd.rad, new THREE.Mesh(tubeY(-26.2, -26.2 + o.cuff, cuffRing(.05), 10, 28), m)));
    if (o.strap) parts.push(add(sd.rad, new THREE.Mesh(tubeY(-24.8, -21.6, cuffRing(.35), 4, 28), mat(o.strap, { roughness: .5 }))));
    if (o.pad) {   // 拳頭の当て物
      const p = add(sd.hand, new THREE.Mesh(superEllipsoid(1.1 + fl, 2.3, 4.0 + fl, 3), mat(0x1f1d1c, { roughness: .5 }))); p.position.set(s * .75, -8.6, .1);
    }
  } else {
    // 手甲：甲の板＋前腕の板（橈骨）＋中指の輪。硬い板の例
    const pm = mat(o.color, { roughness: .45, metalness: .25 });
    const p = add(sd.hand, new THREE.Mesh(superEllipsoid(.4, 4.2, 3.4 + fl, 3.2), pm)); p.position.set(s * (1.45 + fl), -5.4, .1); p.rotation.z = s * -.08;
    const fr = cuffRing(.45);
    const arc = gridGeo(14, 16, (i, j) => { const y = -25.5 + 13.5 * j / 16, r = fr(y), t = (-70 + 140 * i / 14) * D; return V(r.cx + s * r.rx * Math.cos(t), y, r.cz + r.rz * Math.sin(t)); });
    parts.push(add(sd.rad, new THREE.Mesh(arc, pm)));
    for (const y of [-23.5, -15]) parts.push(add(sd.rad, new THREE.Mesh(tubeY(y, y + .8, cuffRing(.25), 1, 28), mat(0xe9e2d0))));
    const ring = add(H.fingers[1].mcp, new THREE.Mesh(new THREE.TorusGeometry(1.05 + fl * .4, .16, 6, 20), mat(0xe9e2d0))); ring.position.y = -1.6; ring.rotation.x = Math.PI / 2;
  }
  return { parts, markers };
}

/* =====================================================================
   頭：頭蓋の局所（原点＝耳の穴、+z 顔の前、フランクフルト平面が水平）
   ===================================================================== */
// 脳頭蓋の楕円体（body.js と同じ形）を o だけ膨らませた点。az：0=前、±90=耳、180=後ろ
function vault(az, el, o) {
  const c = Math.cos(el), x0 = c * Math.sin(az), y0 = Math.sin(el), z0 = c * Math.cos(az);
  let X = x0 * (7.5 + o) * (1 - .1 * Math.max(0, z0) ** 3) * (1 + .04 * Math.max(0, -z0)), Y = 3.4 + y0 * (9.4 + o);
  const Z = -.5 + z0 * ((z0 > 0 ? 9.7 : 9.5) + o);
  if (Y < -.6) { const k = (-.6 - Y) / 2.6; Y = -.6 - 2.6 * Math.tanh(k); X *= 1 - .1 * Math.tanh(k); }
  return V(X, Y, Z);
}
const elAt = (y, o) => Math.asin(clamp((y - 3.4) / (9.4 + o), -.99, .99));
// 輪の高さ（y）を前・横・後ろの三つで与える
const bandY = (f, sd, b) => az => { const a = Math.abs(az) / Math.PI; return a < .5 ? f + (sd - f) * sstep(0, .5, a) : sd + (b - sd) * sstep(.5, 1, a); };
function shell(parent, m, o, yLo, yHi, nu = 64, nv = 18, extra) {
  const g = gridGeo(nu, nv, (i, j) => {
    const az = -Math.PI + 2 * Math.PI * i / nu, oo = o, lo = elAt(yLo(az), oo), hi = yHi ? elAt(yHi(az), oo) : Math.PI / 2;
    const el = lo + (hi - lo) * j / nv;
    return vault(az, el, oo + (extra ? extra(el, az) : 0));
  });
  return add(parent, new THREE.Mesh(g, m));
}
function ringLine(parent, o, yFn, r = .22) {
  const pts = []; for (let i = 0; i < 64; i++) { const az = -Math.PI + 2 * Math.PI * i / 64; pts.push(vault(az, elAt(yFn(az), o), o)); }
  return add(parent, new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts, true), 96, r, 6, true), RED));
}
const SCALP = .6, HAIR_T = 1.1;
const HATS = {
  cap: { label: 'キャップ', color: 0x2b4f8a },
  beanie: { label: 'ニット帽', color: 0x9a3b2f },
  hachimaki: { label: 'はちまき', color: 0xf3f1ea },
};
function buildHair(G, f) {
  const o = SCALP + HAIR_T + .15 * f, m = mat(0x2b2420, { roughness: .9 });
  const line = az => { const a = Math.abs(az) / Math.PI; return interp([[0, 7.0], [.3, 5.6], [.42, 3.4], [.55, 1.3], [.75, 0], [1, -3.2]], a); };
  return { parts: [shell(G.skull, m, o, line, null, 72, 22)], markers: [] };
}
function buildHat(G, key, f, hair) {
  const base = SCALP + (hair ? HAIR_T : 0) + .2 + .15 * f, parts = [], markers = [], m = mat(HATS[key].color, { roughness: .85 });
  if (key === 'cap') {
    const band = bandY(6.3, 2.9, .2);
    parts.push(shell(G.skull, m, base, band, null, 64, 16, el => .7 * Math.max(0, Math.sin(el)) ** 2));
    // つば
    const vis = gridGeo(24, 8, (i, j) => {
      const az = (-62 + 124 * i / 24) * D, r = j / 8, p = vault(az, elAt(band(az), base), base);
      const L = 7.4 * sq(1 - (az / (64 * D)) ** 2), d = V(Math.sin(az), -.16, Math.cos(az)).normalize();
      return p.addScaledVector(d, L * r).add(V(0, -1.1 * (az / (62 * D)) ** 2 * r, 0));
    });
    parts.push(add(G.skull, new THREE.Mesh(vis, m)));
    const b = add(G.skull, new THREE.Mesh(new THREE.SphereGeometry(.7, 10, 8), m)); b.position.copy(vault(0, Math.PI / 2, base + 1.0)); parts.push(b);
    markers.push(ringLine(G.skull, base + .05, band));
  } else if (key === 'beanie') {
    const band = bandY(6.4, .8, -2.4), o = base + .5;
    parts.push(shell(G.skull, m, o, band, null, 64, 18, el => .6 * Math.max(0, Math.sin(el)) ** 3));
    parts.push(shell(G.skull, m, o + .7, band, az => band(az) + 4.2, 64, 3));          // 折り返し
    const pom = add(G.skull, new THREE.Mesh(new THREE.IcosahedronGeometry(2.3, 2), m)); pom.position.copy(vault(0, Math.PI / 2, o + 2.7)); parts.push(pom);
    markers.push(ringLine(G.skull, o + .05, band));
  } else {
    const lo = bandY(5.3, 3.0, 1.0), hi = az => lo(az) + 3.6, o = base - .05;
    parts.push(shell(G.skull, m, o, lo, hi, 72, 4));
    const knot = add(G.skull, new THREE.Mesh(superEllipsoid(1.2, 1.4, 1.0, 2.2), m)); knot.position.copy(vault(Math.PI, elAt(2.8, o), o + .7)); parts.push(knot);
    for (const k of [1, -1]) {   // 結び目から垂れる端（いまは硬い板。あとで布に）
      const g = gridGeo(2, 10, (i, j) => V(k * (.4 + .8 * j / 10) + (i - 1) * 1.5 * Math.cos(k * .3), -j * 1.4, -j * .35));
      const t = add(G.skull, new THREE.Mesh(g, m)); t.position.copy(knot.position); parts.push(t);
    }
    markers.push(ringLine(G.skull, o + .05, az => lo(az) + 1.8));
  }
  return { parts, markers };
}

/* =====================================================================
   仮面：顔の面（頭蓋の局所、下顎を閉じた状態）を骨の稜線から作る
   ===================================================================== */
const vaultAt = (X, Y) => {
  const y = (Y - 3.4) / 9.4; let z = .8;
  for (let k = 0; k < 6; k++) { const x = X / (7.5 * (1 - .1 * z ** 3)); z = Math.sqrt(Math.max(0, 1 - x * x - y * y)); }
  return -.5 + 9.7 * z;
};
// 皮膚の面の z（前向き）。骨の面（脳頭蓋・眉弓・鼻骨・頬骨・上顎・下顎）＋ 軟部の厚み（額は薄く口まわりは厚い）
function skinZ(x, y, f, nose) {
  const ax = Math.abs(x);
  let z = vaultAt(ax, y) + .55 * Math.exp(-(((y - 3.55) / .8) ** 2)) * sstep(6.8, 5.2, ax);          // 眉弓
  z = smax(z, 5.5 + 3.3 * sq(1 - (x / 4.7) ** 2 - ((y + 3) / 4) ** 2));                               // 上顎
  z = smax(z, 2.5 + 6.2 * sq(1 - (x / 5.3) ** 2 - ((y + 7.5) / 3.2) ** 2));                           // 下顎（閉じた口）
  if (ax > 3.2 && ax < 7.2) z = smax(z, interp([[3.2, 8.2], [4.3, 7.7], [5.8, 6.0], [6.7, 3.3], [7.2, 2.2]], ax) + .9 * sq(1 - ((y + .4) / 1.6) ** 2)); // 頬骨
  z = smax(z, interp([[-1.2, 10.3], [.2, 10.0], [2.4, 9.3]], y) + .5 * Math.exp(-((x / .9) ** 2)) * sstep(-1.8, -1.0, y) * sstep(3.0, 2.2, y)); // 鼻骨
  z += interp([[-11, 1.5], [-4, 1.35], [0, .9], [2, .65], [4, .5], [9, .5]], y) + .3 * f;
  if (nose) {
    const zt = interp([[1.2, 10.4], [-1, 11.3], [-2.6, 12.6], [-3.3, 12.4], [-3.9, 11.0]], y) + .1 * f, sg = interp([[1.2, .7], [-2, 1.1], [-3.4, 1.7]], y);
    z = smax(z, z + (zt - z) * Math.exp(-((x / sg) ** 2)) * sstep(-4.3, -3.7, y) * sstep(1.8, 1.1, y), 4);
  }
  return z;
}
const MASKS = {
  domino: { label: '目元の仮面', color: 0x1d1b22 },
  full: { label: '面（顔全体）', color: 0xf1ebdd },
  mouth: { label: '口元のマスク', color: 0xe9edf0 },
};
function buildMask(G, key, f) {
  const parts = [], markers = [], o = MASKS[key];
  const clear = key === 'mouth' ? .15 : .3;
  // 輪郭は陰関数 d(x,y)（負が内側）。格子の端の頂点を d=0 へ寄せて縁をなめらかにする
  const ell = (x, y, cx, cy, rx, ry) => Math.sqrt(((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2) - 1;
  const eye = (x, y, rx, ry) => ell(Math.abs(x), y, 3.3, 1.5, rx, ry) * Math.min(rx, ry);
  const sdf = {
    domino: (x, y) => { const ax = Math.abs(x); return Math.max(ax - 6.7, y - (4.7 - .03 * x * x + 1.3 * sstep(4.6, 6.7, ax)), -.9 + .035 * x * x - y, -eye(x, y, 1.5, .95)); },
    full: (x, y) => Math.max(ell(x, y, 0, -1.4, 6.5, 9.7) * 6.5, -eye(x, y, 1.3, .55), -ell(x, y, 0, -6.8, 2.0, .32) * .32),
    mouth: (x, y) => { const ax = Math.abs(x); return Math.max(ax - 6.7, y - (1.4 - .1 * x * x), -10.8 + .1 * x * x - y); },
  }[key];
  const surf = (x, y) => {
    let z = skinZ(x, y, f, key !== 'domino');
    if (key === 'mouth') z = smax(z + .2, interp([[-11, 9.6], [-6, 11.7], [-3.2, 12.9], [2, 10.9]], y) - .085 * x * x, 2);
    return z;
  };
  const NU = 96, NV = 132, X0 = -7.3, X1 = 7.3, Y0 = -12, Y1 = 9, h = .06, W = NU + 1;
  const xy = [], st = [];
  for (let j = 0; j <= NV; j++) for (let i = 0; i <= NU; i++) { const x = X0 + (X1 - X0) * i / NU, y = Y0 + (Y1 - Y0) * j / NV; xy.push([x, y]); st.push(sdf(x, y) <= 0 ? 1 : 0); }
  for (let j = 0; j <= NV; j++) for (let i = 0; i <= NU; i++) {          // 内側の隣にある外の頂点を輪郭へ
    const k = j * W + i; if (st[k]) continue;
    let near = false; for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]]) { const ii = i + di, jj = j + dj; if (ii >= 0 && ii <= NU && jj >= 0 && jj <= NV && st[jj * W + ii] === 1) near = true; }
    if (!near) continue;
    let [x, y] = xy[k];
    for (let it = 0; it < 8; it++) { const d = sdf(x, y), gx = (sdf(x + .01, y) - sdf(x - .01, y)) / .02, gy = (sdf(x, y + .01) - sdf(x, y - .01)) / .02, g2 = gx * gx + gy * gy || 1; x -= d * gx / g2; y -= d * gy / g2; }
    xy[k] = [x, y]; st[k] = 2;
  }
  const pos = [], idx = [];
  for (const [x, y] of xy) {
    const z = surf(x, y), n = V(-(surf(x + h, y) - surf(x - h, y)) / (2 * h), -(surf(x, y + h) - surf(x, y - h)) / (2 * h), 1).normalize();
    const p = V(x, y, z).addScaledVector(n, clear); pos.push(p.x, p.y, p.z);
  }
  for (let j = 0; j < NV; j++) for (let i = 0; i < NU; i++) {
    const a = j * W + i, b = a + 1, c = a + W, d = c + 1, q = [st[a], st[b], st[c], st[d]];
    if (q.includes(0)) continue;
    if (!q.includes(1)) continue;
    idx.push(a, c, b, b, c, d);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
  const mm = mat(o.color, key === 'full' ? { roughness: .35 } : key === 'domino' ? { roughness: .3, metalness: .15 } : { roughness: .95 });
  const mesh = add(G.skull, new THREE.Mesh(g, mm)); parts.push(mesh);
  // 当たり（朱）：眉弓・鼻根・頬骨。口元のマスクは鼻根と耳
  const touch = key === 'mouth' ? [[0, 1.0]] : [[3.3, 3.9], [-3.3, 3.9], [0, 1.0], [5.4, -.4], [-5.4, -.4]];
  for (const [x, y] of touch) { const t = add(G.skull, new THREE.Mesh(new THREE.SphereGeometry(.45, 10, 8), RED)); t.position.set(x, y, surf(x, y) + clear + .1); markers.push(t); }
  let update;
  if (key === 'mouth') {
    // 上は頭蓋、下は下顎に従う（重みは高さで決める）
    const rest = new THREE.Matrix4().makeTranslation(0, -.6, 1.3).invert();
    makeBend(g, V(0, 0, 0), p => sstep(-4.6, -7.8, p.y));
    const ears = [1, -1].map(s => { const t = add(G.skull, new THREE.Mesh(new THREE.BufferGeometry(), mat(0xe9edf0))); parts.push(t); return { s, t }; });
    const Mrel = new THREE.Matrix4(), pp = V(0, 0, 0);
    update = () => {
      Mrel.multiplyMatrices(G.mand.matrix, rest);
      const { rest: R, w } = g.userData.bend, out = g.attributes.position.array;
      for (let i = 0; i < w.length; i++) {
        const x = R[i * 3], y = R[i * 3 + 1], z = R[i * 3 + 2];
        pp.set(x, y, z).applyMatrix4(Mrel);
        out[i * 3] = x + (pp.x - x) * w[i]; out[i * 3 + 1] = y + (pp.y - y) * w[i]; out[i * 3 + 2] = z + (pp.z - z) * w[i];
      }
      g.attributes.position.needsUpdate = true; g.computeVertexNormals();
      for (const { s, t } of ears) {   // 耳ひも：上の角→耳の上→耳の後ろ→下の角（下の角は下顎と動く）
        const top = V(s * 6.55, -2.6, 0); top.z = surf(top.x, top.y) + clear;
        const lo = V(s * 6.45, -6.5, 0); lo.z = surf(lo.x, lo.y) + clear; lo.lerp(lo.clone().applyMatrix4(Mrel), sstep(-4.6, -7.8, lo.y));
        const pts = [top, V(s * 7.6, 1.6, 1.0), V(s * 7.9, 2.6, -1.2), V(s * 7.4, .2, -2.6), V(s * 7.0, -3.2, -1.4), lo];
        t.geometry.dispose(); t.geometry = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 40, .12, 5);
      }
    };
  }
  return { parts, markers, update };
}

/* ---------- 共通 ---------- */
// 作った殻はすべて袋に入れておき、付け替えのときにまとめて外す
let BAG = null;
function add(parent, obj) { parent.add(obj); if (BAG) BAG.push(obj); return obj; }
const bagged = fn => (...a) => { const bag = []; BAG = bag; try { const it = fn(...a); it.parts = bag; return it; } finally { BAG = null; } };
function dispose(item) {
  if (!item) return;
  for (const o of new Set([...item.parts, ...item.markers])) { o.removeFromParent(); if (o.geometry) o.geometry.dispose(); if (o.material && o.material !== RED) o.material.dispose(); }
}

export const ITEMS = {
  shoes: { none: '裸足', ...Object.fromEntries(Object.entries(SHOES).map(([k, v]) => [k, v.label])) },
  gloves: { none: '素手', ...Object.fromEntries(Object.entries(GLOVES).map(([k, v]) => [k, v.label])) },
  hat: { none: 'なし', ...Object.fromEntries(Object.entries(HATS).map(([k, v]) => [k, v.label])) },
  mask: { none: 'なし', ...Object.fromEntries(Object.entries(MASKS).map(([k, v]) => [k, v.label])) },
};

// 着せ替えの窓口。set(slot, key) で付け替え、setFlesh(cm) で肉の厚みを変え、毎フレーム update()
export function createGear(G) {
  const cur = { shoes: 'none', gloves: 'none', hat: 'none', mask: 'none', hair: false }, built = {};
  let flesh = 0, showMarks = true;
  const build = {
    shoes: k => k === 'none' ? [] : [1, -1].map(s => bagged(buildShoe)(G, s, SHOES[k], flesh)),
    gloves: k => k === 'none' ? [] : [1, -1].map(s => bagged(buildGlove)(G, s, GLOVES[k], flesh)),
    hat: k => k === 'none' ? [] : [bagged(buildHat)(G, k, flesh, cur.hair)],
    hair: k => k ? [bagged(buildHair)(G, flesh)] : [],
    mask: k => k === 'none' ? [] : [bagged(buildMask)(G, k, flesh)],
  };
  function rebuild(slot) {
    (built[slot] || []).forEach(dispose);
    built[slot] = build[slot](cur[slot]);
    for (const it of built[slot]) it.markers.forEach(m => m.visible = showMarks);
  }
  const api = {
    get state() { return { ...cur, flesh }; },
    set(slot, key) { cur[slot] = key; rebuild(slot); if (slot === 'hair') rebuild('hat'); },
    setFlesh(v) { flesh = v; for (const k in build) rebuild(k); },
    setMarkers(v) { showMarks = v; for (const k in built) for (const it of built[k]) it.markers.forEach(m => m.visible = v); },
    lift: 0,
    update() {
      let lift = 0;
      for (const k in built) for (const it of built[k]) { if (it.update) it.update(); if (it.lift) lift = Math.max(lift, it.lift); }
      api.lift = lift; G.root.position.y = lift;    // 靴底のぶん体が上がる
      return lift;
    },
  };
  for (const k in build) rebuild(k);
  return api;
}
