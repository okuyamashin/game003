// 全身の骨格 — 上半身の幽霊（skel.js）に頭・骨盤・脚・足・前腕のねじれ・手を足したもの（Three.js）
// 単位 cm、+y 上、+z 前、+x 体の左。s = +1 左 / -1 右。床 y = 0。
import * as THREE from 'three';

const D = Math.PI / 180;
const V = (x, y, z) => new THREE.Vector3(x, y, z);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const sstep = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

/* ---------- 汎用：楕円断面のロフト（骨・軟骨・稜線） ---------- */
function loftGeo(n, radial) {
  const g = new THREE.BufferGeometry();
  const pos = new Float32Array((n * radial + 2) * 3);
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const idx = [];
  for (let i = 0; i < n - 1; i++) for (let j = 0; j < radial; j++) {
    const a = i * radial + j, b = i * radial + (j + 1) % radial, c = a + radial, d = b + radial;
    idx.push(a, c, b, b, c, d);
  }
  const c0 = n * radial, c1 = c0 + 1;
  for (let j = 0; j < radial; j++) {
    idx.push(c0, j, (j + 1) % radial);
    idx.push(c1, (n - 1) * radial + (j + 1) % radial, (n - 1) * radial + j);
  }
  g.setIndex(idx);
  g.userData = { n, radial };
  return g;
}
const _T = V(0, 0, 0), _N = V(0, 0, 0), _B = V(0, 0, 0);
function loftWrite(g, pts, prof, up) {
  const { n, radial } = g.userData, out = g.attributes.position.array;
  let k = 0;
  for (let i = 0; i < n; i++) {
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(n - 1, i + 1)];
    _T.subVectors(b, a).normalize();
    _N.copy(up).addScaledVector(_T, -up.dot(_T));
    if (_N.lengthSq() < 1e-6) _N.set(_T.y, -_T.x, 0);
    _N.normalize(); _B.crossVectors(_T, _N);
    const [ra, rb] = prof(i / (n - 1));
    for (let j = 0; j < radial; j++) {
      const t = j / radial * 2 * Math.PI, c = Math.cos(t) * ra, s = Math.sin(t) * rb, p = pts[i];
      out[k++] = p.x + _N.x * c + _B.x * s; out[k++] = p.y + _N.y * c + _B.y * s; out[k++] = p.z + _N.z * c + _B.z * s;
    }
  }
  for (const p of [pts[0], pts[n - 1]]) { out[k++] = p.x; out[k++] = p.y; out[k++] = p.z; }
  g.attributes.position.needsUpdate = true;
  g.computeVertexNormals();
  g.computeBoundingSphere();
  return g;
}
function loft(ctrl, prof, up = V(0, 1, 0), n = 24, radial = 10) {
  const pts = ctrl.length > 2 ? new THREE.CatmullRomCurve3(ctrl).getPoints(n - 1)
    : Array.from({ length: n }, (_, i) => ctrl[0].clone().lerp(ctrl[1], i / (n - 1)));
  return loftWrite(loftGeo(n, radial), pts, typeof prof === 'function' ? prof : () => prof, up);
}
const bez = (a, c, b, n) => Array.from({ length: n }, (_, i) => {
  const t = i / (n - 1), u = 1 - t;
  return V(u * u * a.x + 2 * u * t * c.x + t * t * b.x, u * u * a.y + 2 * u * t * c.y + t * t * b.y, u * u * a.z + 2 * u * t * c.z + t * t * b.z);
});

function gridSurf(fn, nu, nv) {
  const pos = [], idx = [];
  for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) { const p = fn(i / nu, j / nv); pos.push(p.x, p.y, p.z); }
  for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) { const a = j * (nu + 1) + i; idx.push(a, a + nu + 1, a + 1, a + 1, a + nu + 1, a + nu + 2); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals(); return g;
}

/* ---------- 背骨 ---------- */
const SPINE = [];
['L5', 'L4', 'L3', 'L2', 'L1'].forEach((n, i) => SPINE.push({ n, reg: 'L', len: 3.8, r: 2.3 - i * .05 }));
for (let i = 12; i >= 1; i--) SPINE.push({ n: 'T' + i, reg: 'T', len: 2.4, r: 1.4 + (i - 1) / 11 * .7 });
for (let i = 7; i >= 1; i--) SPINE.push({ n: 'C' + i, reg: 'C', len: i === 1 ? 1.4 : 1.75, r: 1.0 + (i - 1) * .03 });
const REST = { L: -38, T: 40, C: -20 }, BASE = 18;            // S字：腰椎前弯・胸椎後弯・頸椎前弯（度）
const FLEX = { L: [50, 25], T: [35, 20], C: [50, 60] };        // 前屈 / 後屈 の配分（設計図と同じ）
const BEND = { L: 25, T: 30, C: 35 }, TWIST = { L: 5, T: 35, C: 70 };
const COUNT = { L: 5, T: 12, C: 7 };

/* ---------- 肋骨のかご（T7 基準） ---------- */
function stackWD(y) {
  return {
    w: 14.5 * Math.sqrt(Math.max(.05, 1 - ((y + 3) / 20) ** 2)),
    d: 10.5 * Math.sqrt(Math.max(.05, 1 - ((y + 4) / 22) ** 2)),
  };
}
const RIB_DROP = [3, 5.5, 6.5, 7.5, 8.5, 9.5, 10.5, 11, 11, 10.5, 7, 4];
const RIB_END = [.80, .76, .73, .71, .70, .69, .68, .66, .63, .60, .45, .32];
const STERN_T = [.06, .24, .40, .54, .68, .82, .96];             // 肋軟骨 1–7 の胸骨上の位置

/* ---------- 肩甲骨（左、局所座標：原点＝肩鎖関節） ---------- */
const SCAP = {
  outline: [[-2.4, -2.7], [-4.4, -2.4], [-6.6, -1.6], [-9, -.8], [-10.2, -2.9], [-10.8, -5.2], [-10.4, -9], [-9.3, -13], [-7.9, -16.8], [-6.7, -16.3], [-5.3, -13], [-3.9, -9.5], [-2.9, -6.3], [-2.7, -4.6]],
  z: (x, y) => -1.4 + .03 * (x + 6.4) ** 2 - .02 * (y + 8) ** 2 * 0,
  SA: V(-9, -.8, -1.0), RS: V(-10.8, -5.2, -.9), IA: V(-7.9, -16.8, -1.0), MM: V(-10.3, -10, -1.0),
  head: V(1.0, -4.3, .2), glen: V(-1.6, -4.3, .2), SP: V(2.2, .35, .4),
};
const SCAP_PTS = ['SA', 'RS', 'MM', 'IA'];

export function buildBody() {
  const root = new THREE.Group();
  const M = {
    bone: new THREE.MeshStandardMaterial({ color: 0xeae3d3, roughness: .7, metalness: 0 }),
    spine: new THREE.MeshStandardMaterial({ color: 0xe6dcc6, roughness: .7 }),
    rib: new THREE.MeshStandardMaterial({ color: 0xd9d1c0, roughness: .7 }),
    cart: new THREE.MeshStandardMaterial({ color: 0xbcd3dd, roughness: .5, transparent: true, opacity: .85 }),
    clav: new THREE.MeshStandardMaterial({ color: 0x4f7fe0, roughness: .55 }),
    scap: new THREE.MeshStandardMaterial({ color: 0x2aa392, roughness: .55, side: THREE.DoubleSide }),
    scapE: new THREE.MeshStandardMaterial({ color: 0x0f7d70, roughness: .55 }),
    arm: new THREE.MeshStandardMaterial({ color: 0xe9e2d2, roughness: .7 }),
    ctx: new THREE.MeshStandardMaterial({ color: 0xbdb6a8, roughness: .8, transparent: true, opacity: .45, depthWrite: false }),
    head: new THREE.MeshStandardMaterial({ color: 0xbdb6a8, roughness: .8, transparent: true, opacity: .16, depthWrite: false }),
    red: new THREE.MeshStandardMaterial({ color: 0xd4372c, roughness: .4, emissive: 0x5a0d08 }),
    redT: new THREE.MeshStandardMaterial({ color: 0xd4372c, roughness: .4, transparent: true, opacity: .55, depthWrite: false }),
    glide: new THREE.MeshBasicMaterial({ color: 0x0f7d70, wireframe: true, transparent: true, opacity: .22 }),
    plate: new THREE.MeshStandardMaterial({ color: 0xb07ad8, roughness: .6, transparent: true, opacity: .42, side: THREE.DoubleSide, depthWrite: false }),
    boneD: new THREE.MeshStandardMaterial({ color: 0xe4dccb, roughness: .7, side: THREE.DoubleSide }),
    rad: new THREE.MeshStandardMaterial({ color: 0xe0b98a, roughness: .6 }),
    fib: new THREE.MeshStandardMaterial({ color: 0xd9c9a8, roughness: .7 }),
    pat: new THREE.MeshStandardMaterial({ color: 0x4f7fe0, roughness: .55 }),
    foot: new THREE.MeshStandardMaterial({ color: 0xe6ddc9, roughness: .7 }),
    toe: new THREE.MeshStandardMaterial({ color: 0x2aa392, roughness: .6 }),
    tooth: new THREE.MeshStandardMaterial({ color: 0xfaf8f2, roughness: .35 }),
    dark: new THREE.MeshBasicMaterial({ color: 0x3a3430 }),
    muscle: new THREE.MeshStandardMaterial({ color: 0xc0584a, roughness: .6, transparent: true, opacity: .55, depthWrite: false }),
  };
  const mesh = (g, m, parent) => { const o = new THREE.Mesh(g, m); parent.add(o); return o; };

  /* 骨盤（一つの剛体）。原点は床から94cm、股関節の中心は (±8.8, -2, 2.5) */
  const pelvis = new THREE.Group(); pelvis.position.set(0, 94, 0); root.add(pelvis);
  const HIP = V(8.8, -2, 2.5);
  // 骨盤の骨そのもの（男女で幅と高さを変える）。股関節の高さ（y=-2）を中心に拡大縮小する。背骨は pelvis に付いたまま
  const pelvisS = new THREE.Group(); pelvisS.position.set(0, -2, 0); pelvis.add(pelvisS);
  const pelvisB = new THREE.Group(); pelvisB.position.set(0, 2, 0); pelvisS.add(pelvisB);
  mesh(loft([V(0, 3.8, -3.9), V(0, -.5, -6.6), V(0, -5.5, -7.9), V(0, -9.2, -7.2), V(0, -11.8, -5.4)], t => [Math.max(.45, 5.3 * (1 - t) ** 1.25), 1.5 - .9 * t], V(1, 0, 0), 24, 14), M.bone, pelvisB); // 仙骨・尾骨
  const waistPts = [];
  for (const s of [1, -1]) {
    const mir = p => V(s * p.x, p.y, p.z);
    const crest = [V(4.4, 3.0, -8.0), V(8.6, 7.0, -6.6), V(12.6, 8.2, -2.6), V(13.7, 6.8, 2.4), V(12.3, 3.2, 6.3)].map(mir);
    const low = [V(4.3, -1.8, -6.2), V(6.6, -2.4, -4.4), V(8.0, -.6, -1.2), V(9.2, -.2, 2.0), V(10.6, .9, 4.9)].map(mir);
    const cc = new THREE.CatmullRomCurve3(crest), lc = new THREE.CatmullRomCurve3(low);
    mesh(gridSurf((u, v) => { const a = cc.getPoint(u), p = lc.getPoint(u).lerp(a, v); p.x -= s * 1.4 * Math.sin(Math.PI * v) * Math.sin(Math.PI * u); return p; }, 22, 8), M.boneD, pelvisB); // 腸骨翼（内側にくぼむ）
    mesh(loft(crest, [.8, .55], V(0, 1, 0), 30, 8), M.bone, pelvisB);                    // 腸骨稜
    mesh(loft([V(s * 6.8, -1.2, -4.2), V(s * 8.2, -2.4, -.6), V(s * 8.6, -2.6, 2.8)], [1.7, 1.4], V(0, 1, 0), 10, 10), M.bone, pelvisB); // 腸骨体
    const cupDir = V(s * .78, -.42, .46).normalize();
    const cup = mesh(new THREE.SphereGeometry(3.0, 20, 10, 0, Math.PI * 2, 0, Math.PI / 2), M.boneD, pelvisB);
    cup.position.copy(mir(HIP)); cup.quaternion.setFromUnitVectors(V(0, 1, 0), cupDir.clone().negate());          // 寛骨臼
    const rim = mesh(new THREE.TorusGeometry(3.0, .45, 8, 28), M.bone, pelvisB);
    rim.position.copy(mir(HIP)); rim.quaternion.setFromUnitVectors(V(0, 0, 1), cupDir);
    mesh(loft([V(7.9, -4.0, .2), V(6.6, -9.4, -.8), V(4.6, -11.0, 2.0), V(2.2, -10.4, 5.6), V(.9, -8.8, 7.2), V(2.3, -6.9, 7.7), V(5.5, -4.9, 6.4), V(8.2, -3.6, 4.8)].map(mir), t => [t > .05 && t < .3 ? 1.3 : .85, t > .05 && t < .3 ? 1.1 : .75], V(0, 1, 0), 40, 8), M.bone, pelvisB); // 坐骨・恥骨（閉鎖孔の輪）
    waistPts[s] = [V(4.9, 4.4, -9.4), V(9.4, 8.4, -7.4), V(13.6, 9.2, -2.6), V(14.6, 7.4, 2.4), V(13.0, 3.8, 7.2), V(6.8, 2.6, 10.6)].map(mir);
  }
  mesh(new THREE.BoxGeometry(1.4, 3.2, 1.5), M.cart, pelvisB).position.set(0, -8.8, 7.3); // 恥骨結合
  // 腰のハンガー：腸骨稜と仙骨に乗る閉じた輪（朱）
  const waistRing = [V(0, 3.9, -9.8), ...waistPts[-1], V(0, 2.4, 11.4), ...[...waistPts[1]].reverse()];
  const waistMesh = mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(waistRing, true, 'centripetal'), 120, .32, 6, true), M.red, pelvisB);
  const waistPins = [V(0, 3.9, -9.8), waistPts[1][2], waistPts[-1][2], waistPts[1][4], waistPts[-1][4]].map(p => { const m = mesh(new THREE.SphereGeometry(.85, 14, 10), M.red, pelvisB); m.position.copy(p); return m; });

  /* 背骨のチェーン */
  const V_ = {};
  let parent = pelvis, prevLen = 0;
  SPINE.forEach((v, i) => {
    const node = new THREE.Group();
    node.rotation.order = 'YXZ';
    if (i === 0) node.position.set(0, 4, -3.4); else node.position.set(0, prevLen, 0);
    parent.add(node); V_[v.n] = node; node.userData = v;
    const h = v.len * .74, r = v.r;
    const body = new THREE.Mesh(new THREE.CylinderGeometry(r * .95, r, h, 14), M.spine);
    body.position.y = v.len * .45; body.scale.z = .8; node.add(body);
    // 椎弓＋棘突起
    const spLen = v.reg === 'L' ? 3.2 : v.reg === 'T' ? 4.2 : (v.n === 'C7' ? 4.0 : 2.4);
    const spDrop = v.reg === 'T' ? 2.4 : v.reg === 'C' ? .6 : .3;
    const y0 = v.len * .45, zb = -r * .8 - .4;
    const tip = V(0, y0 - spDrop, zb - spLen);
    mesh(loft([V(0, y0 + .2, zb + .2), V(0, y0 - spDrop * .4, zb - spLen * .5), tip], t => [(v.reg === 'L' ? 1.1 : .7) * (1 - .45 * t), .32], V(0, 1, 0), 8, 8), M.spine, node);
    mesh(loft([V(-r * .7, y0, -r * .4), V(0, y0 + .2, zb), V(r * .7, y0, -r * .4)], [.45, .35], V(0, 1, 0), 8, 6), M.spine, node);
    node.userData.spTip = tip;
    // 横突起
    const tw = v.reg === 'L' ? 3.6 : v.reg === 'T' ? 3.0 : 2.1, tb = v.reg === 'T' ? -2.0 : -.6;
    for (const s of [1, -1]) mesh(loft([V(s * r * .5, y0, -r * .5), V(s * tw, y0 + (v.reg === 'T' ? .3 : 0), tb)], [.4, .3], V(0, 1, 0), 4, 6), M.spine, node);
    parent = node; prevLen = v.len;
  });
  // 頭：脳頭蓋と顔は一つの剛体、下顎は別の骨。headN の原点＝後頭顆（O-C1）。skull は耳の穴（ポリオン）基準、フランクフルト平面が水平
  const headN = new THREE.Group(); headN.position.set(0, 1.4, 0); V_.C1.add(headN);
  const skull = new THREE.Group(); skull.position.set(0, 4.3, -.2); headN.add(skull);
  const faceRidges = [];
  const vaultAt = (X, Y) => {      // 脳頭蓋の表面の z（前側）
    const y = (Y - 3.4) / 9.4; let z = .8;
    for (let k = 0; k < 6; k++) { const x = X / (7.5 * (1 - .1 * z ** 3)); z = Math.sqrt(Math.max(0, 1 - x * x - y * y)); }
    return -.5 + 9.7 * z;
  };
  { const g = new THREE.SphereGeometry(1, 48, 32), p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
      let X = x * 7.5 * (1 - .1 * Math.max(0, z) ** 3) * (1 + .04 * Math.max(0, -z)), Y = 3.4 + y * 9.4, Z = -.5 + z * (z > 0 ? 9.7 : 9.5);
      if (Y < -.6) { const k = (-.6 - Y) / 2.6; Y = -.6 - 2.6 * Math.tanh(k); X *= 1 - .1 * Math.tanh(k); }   // 頭蓋底はなめらかに平たく
      p.setXYZ(i, X, Y, Z);
    }
    g.computeVertexNormals(); mesh(g, M.bone, skull); }
  { const g = new THREE.SphereGeometry(1, 32, 20); g.scale(4.7, 4.0, 3.3); g.translate(0, -3.0, 5.5); mesh(g, M.bone, skull); }   // 上顎と頬（顔の下半分）
  for (const s of [1, -1]) {
    const c = mesh(new THREE.SphereGeometry(.85, 10, 8), M.bone, skull); c.position.set(s * 1.3, -3.6, .1);            // 後頭顆
    const m = mesh(new THREE.SphereGeometry(1, 10, 8), M.bone, skull); m.position.set(s * 5.0, -3.0, -1.2); m.scale.set(.8, 1.5, .9); // 乳様突起
    const ox = s * 3.3, oy = 1.5, oz = vaultAt(3.3, oy), ry = s * Math.asin(3.3 / 7.4);
    const e = mesh(new THREE.CircleGeometry(1, 24), M.dark, skull); e.position.set(ox, oy, oz + .12); e.rotation.y = ry; e.scale.set(1.85, 1.6, 1); // 眼窩
    const o = mesh(new THREE.TorusGeometry(1, .16, 6, 28), M.bone, skull); o.position.set(ox, oy, oz + .2); o.rotation.y = ry; o.scale.set(2.05, 1.85, 1.4);
    const zy = [V(s * 4.3, -.2, 7.6), V(s * 5.8, -.6, 5.9), V(s * 6.7, -.4, 3.2), V(s * 6.3, 0, 1.0)];
    mesh(loft(zy, t => [.85 - .35 * t, .7 - .25 * t], V(0, 1, 0), 14, 8), M.bone, skull);                              // 頬骨と頬骨弓
    faceRidges.push(mesh(loft(zy.slice(0, 3).map(p => p.clone().add(V(s * .55, .25, .3))), [.22, .22], V(0, 1, 0), 10, 5), M.redT, skull));
  }
  const brow = [V(-6.0, 3.4, vaultAt(6.0, 3.4) + .1), V(-3.4, 3.7, vaultAt(3.4, 3.7) + .45), V(0, 3.1, vaultAt(0, 3.1) + .55), V(3.4, 3.7, vaultAt(3.4, 3.7) + .45), V(6.0, 3.4, vaultAt(6.0, 3.4) + .1)];
  mesh(loft(brow, [.7, .5], V(0, 1, 0), 24, 8), M.bone, skull);                                                     // 眉弓
  faceRidges.push(mesh(loft(brow.map(p => p.clone().add(V(0, .4, .45))), [.22, .22], V(0, 1, 0), 20, 5), M.redT, skull));
  mesh(loft([V(0, 2.2, vaultAt(0, 2.2) + .3), V(0, .2, 9.9), V(0, -1.0, 10.1)], t => [.75 - .3 * t, .45], V(1, 0, 0), 8, 8), M.bone, skull); // 鼻骨
  { const n = mesh(new THREE.CircleGeometry(1, 16), M.dark, skull); n.position.set(0, -2.4, 9.0); n.scale.set(1.05, 1.35, 1); }        // 鼻の穴
  mesh(loft([V(-2.6, -6.3, 5.4), V(-1.7, -6.4, 7.4), V(0, -6.4, 8.1), V(1.7, -6.4, 7.4), V(2.6, -6.3, 5.4)], [.6, .45], V(0, 1, 0), 16, 8), M.tooth, skull); // 上の歯
  // 下顎骨（顎関節で回ってから前へ滑る）
  const mand = new THREE.Group(); mand.position.set(0, -.6, 1.3); skull.add(mand);
  const jawLine = [];
  for (const s of [1, -1]) {
    const c = mesh(new THREE.SphereGeometry(.7, 10, 8), M.bone, mand); c.position.set(s * 4.9, 0, 0); c.scale.set(1.4, .8, 1);
    mesh(loft([V(s * 4.9, 0, 0), V(s * 4.9, -3.6, -.3), V(s * 4.7, -6.6, -.5)], [1.4, .45], V(0, 0, 1), 10, 8), M.bone, mand); // 下顎枝
    mesh(loft([V(s * 4.8, -3.0, .9), V(s * 4.6, -1.0, 2.3)], [.5, .3], V(0, 0, 1), 4, 6), M.bone, mand);                         // 筋突起
  }
  const jawU = [V(4.6, -6.9, -.5), V(4.1, -7.5, 2.4), V(2.6, -8.0, 5.0), V(0, -8.4, 6.8), V(-2.6, -8.0, 5.0), V(-4.1, -7.5, 2.4), V(-4.6, -6.9, -.5)];
  mesh(loft(jawU, t => [1.15 + .55 * Math.sin(Math.PI * t) ** 4, .45], V(0, 1, 0), 36, 10), M.bone, mand);                                                   // 下顎体
  mesh(loft([V(-2.3, -6.4, 4.2), V(-1.5, -6.5, 6.0), V(0, -6.5, 6.6), V(1.5, -6.5, 6.0), V(2.3, -6.4, 4.2)], [.55, .42], V(0, 1, 0), 16, 8), M.tooth, mand); // 下の歯
  faceRidges.push(mesh(loft(jawU.map(p => V(p.x * 1.1, p.y - 1.55, p.z + .25)), [.22, .22], V(0, 1, 0), 30, 5), M.redT, mand)); // 顎の線
  // 胸鎖乳突筋（左右の帯）：乳様突起 → 胸骨と鎖骨の内側
  const scm = [1, -1].map(s => { const g = loftGeo(12, 8); const m = mesh(g, M.muscle, root); m.frustumCulled = false; return { s, g, m }; });

  root.updateMatrixWorld(true);
  const T7 = V_.T7, T7w = T7.matrixWorld.clone(), T7inv = T7w.clone().invert();
  const toT7 = (node, p) => node.localToWorld(p.clone()).applyMatrix4(T7inv);
  const intoLocal = (node) => node.matrixWorld.clone().invert().multiply(T7w);   // T7 安静時座標 → node 局所

  // 胸椎の中心（T7 座標）で背中の S 字に沿わせる
  const TC = []; for (let i = 1; i <= 12; i++) TC[i] = toT7(V_['T' + i], V(0, V_['T' + i].userData.len * .45, 0));
  const tAt = k => { const a = clamp(Math.floor(k), 1, 11), f = k - a; return TC[a].clone().lerp(TC[a + 1], f); };
  const spineZ = y => {   // y は T7 座標、TC は上から下へ y が減る
    if (y >= TC[1].y) return TC[1].z + (y - TC[1].y) * (TC[1].z - TC[2].z) / (TC[1].y - TC[2].y);
    if (y <= TC[12].y) return TC[12].z;
    for (let i = 1; i < 12; i++) if (y <= TC[i].y && y >= TC[i + 1].y) { const f = (TC[i].y - y) / (TC[i].y - TC[i + 1].y); return TC[i].z + f * (TC[i + 1].z - TC[i].z); }
    return 0;
  };
  const stack = (y, off = 0) => { const { w, d } = stackWD(y); return { w: w + off, d: d + off, cz: spineZ(y) + d - 4.5 }; };
  const NB = 2.8;   // 背中側は超楕円で平たく（肋骨角が作る広い背中）
  const cage = (s, th, y, off = 0) => {
    const { w, d, cz } = stack(y, off), c = Math.cos(th), sn = Math.sin(th);
    if (c <= 0) return V(s * w * sn, y, cz - d * c);
    return V(s * w * sn ** (2 / NB), y, cz - d * c ** (2 / NB));
  };
  const GLIDE_OFF = 1.3;

  /* 肋骨 1–12（各胸椎の子） */
  const ribEnd = [];
  for (let i = 1; i <= 12; i++) {
    const node = V_['T' + i], yi = TC[i].y, sz = TC[i].z, M7 = intoLocal(node);
    ribEnd[i] = {};
    for (const s of [1, -1]) {
      const pts = [V(s * 1.6, yi + .3, sz - .6), V(s * 3.0, yi + .45, sz - 2.6)];
      const te = RIB_END[i - 1] * Math.PI;
      for (let k = 0; k <= 10; k++) {
        const th = .22 + (te - .22) * k / 10, u = (th - .22) / (Math.PI - .22);
        pts.push(cage(s, th, yi - RIB_DROP[i - 1] * (u ** 1.15)));
      }
      const g = loft(pts, t => [(i === 1 ? 1.1 : .8) * (1 - .25 * t) + .05, .32], V(0, 1, 0), 36, 8);
      g.applyMatrix4(M7); mesh(g, M.rib, node);
      ribEnd[i][s] = pts[pts.length - 1].clone().applyMatrix4(M7);
    }
  }

  /* 胸骨（T5 の子） */
  const sternum = new THREE.Group(); V_.T5.add(sternum); root.updateMatrixWorld(true);
  const SM = intoLocal(sternum); sternum.userData.M = SM;
  const sY = t => { const k = 2.5 + t * (9 - 2.5); return tAt(k).y; };      // 0=頸切痕（T2–3）, 1=剣胸結合（T9）
  const sPt = (t, x = 0) => { const y = sY(t); const { cz, d } = stack(y); return V(x, y, cz + d + .7); };
  const sternC = []; for (let k = 0; k <= 12; k++) sternC.push(sPt(k / 12 * 1.22));
  { const g = loft(sternC, t => { const u = t * 1.22; return [u < .25 ? 2.7 - u * 2 : u < 1 ? 1.6 + .5 * Math.sin(u * 3) * (1 - u) : 1.4 - (u - 1) * 4.5, .55]; }, V(1, 0, 0), 30, 12);
    g.applyMatrix4(SM); mesh(g, M.bone, sternum); }
  const notchL = sPt(0).add(V(0, .4, -.2)).applyMatrix4(SM);
  const sternAttach = (k, s) => sPt(STERN_T[k - 1], s * (k === 1 ? 2.2 : 1.5)).applyMatrix4(SM);

  /* 肋軟骨（毎フレーム作り直す） */
  const carts = [];
  for (let i = 1; i <= 10; i++) for (const s of [1, -1]) {
    const g = loftGeo(14, 6); g.userData.i = i; g.userData.s = s;
    carts.push({ i, s, g, m: mesh(g, M.cart, root), pts: null });
    carts[carts.length - 1].m.frustumCulled = false;
  }

  /* 鎖骨（胸骨の子） */
  const clav = {};
  for (const s of [1, -1]) {
    const sc = sternAttach(1, s).clone(); sc.y += 1.1; sc.x = s * 2.3; sc.z -= .4;
    const n = new THREE.Group(); n.position.copy(sc); n.rotation.order = 'YZX'; sternum.add(n);
    const P = [V(0, 0, 0), V(3.2, .3, .7), V(7, .5, .4), V(10.5, .6, -1.0), V(13.4, .7, -2.4), V(15.0, .8, -2.5)].map(p => V(s * p.x * 1.07, p.y, p.z));
    mesh(loft(P, t => [t < .15 ? 1.15 - t * 2 : t < .6 ? .62 : .62 + (t - .6) * 1.4, t < .6 ? .62 : .62 - (t - .6) * .5], V(0, 0, 1), 30, 10), M.clav, n);
    clav[s] = { n, AC: P[5].clone(), SNPc: V(s * 3.6, 2.4, -.4) };
  }

  const strikeG = new THREE.SphereGeometry(.55, 10, 8), strikePts = [], sleeveCaps = [];
  /* 手：中手骨＋指の三つの蝶番、親指は CMC から。左手で作って x を s 倍 */
  const FING = { z: [2.5, .8, -.9, -2.5], bz: [1.5, .5, -.4, -1.3], hy: [-9.4, -9.9, -9.6, -8.8], len: [[3.9, 2.3, 1.7], [4.3, 2.7, 1.9], [4.0, 2.6, 1.8], [3.2, 1.9, 1.6]], r: [.46, .48, .44, .38] };
  function buildHand(s, hand) {
    const carp = mesh(new THREE.SphereGeometry(1, 14, 10), M.arm, hand); carp.position.set(0, -1.7, .2); carp.scale.set(1.3, 1.5, 2.5);
    const fingers = [];
    for (let k = 0; k < 4; k++) {
      const z = FING.z[k], y = FING.hy[k], r = FING.r[k], L = FING.len[k];
      mesh(loft([V(s * .2, -2.8, FING.bz[k]), V(s * .35, y, z)], t => [r + .12 - .1 * t, r + .06 - .06 * t], V(1, 0, 0), 6, 8), M.arm, hand);
      const hd = mesh(new THREE.SphereGeometry(r + .22, 12, 8), M.arm, hand); hd.position.set(s * .35, y, z);
      const mcp = new THREE.Group(); mcp.position.set(s * .35, y, z); hand.add(mcp);
      mesh(loft([V(0, -.2, 0), V(0, -L[0], 0)], t => [r - .05 * t, r - .1 * t], V(1, 0, 0), 4, 8), M.arm, mcp);
      const pip = new THREE.Group(); pip.position.set(0, -L[0], 0); mcp.add(pip);
      mesh(new THREE.SphereGeometry(r * .82, 10, 6), M.arm, pip);
      mesh(loft([V(0, 0, 0), V(0, -L[1], 0)], [r * .82, r * .72], V(1, 0, 0), 4, 8), M.arm, pip);
      const dip = new THREE.Group(); dip.position.set(0, -L[1], 0); pip.add(dip);
      mesh(new THREE.SphereGeometry(r * .7, 10, 6), M.arm, dip);
      mesh(loft([V(0, 0, 0), V(0, -L[2], 0)], t => [r * .68 - .15 * t, r * .58 - .1 * t], V(1, 0, 0), 4, 8), M.arm, dip);
      fingers.push({ mcp, pip, dip, tip: L[2] });
    }
    const cmc = new THREE.Group(); cmc.position.set(-s * .6, -2.3, 1.8); hand.add(cmc);
    mesh(loft([V(0, 0, 0), V(0, -4.0, 0)], t => [.62 - .1 * t, .55 - .08 * t], V(1, 0, 0), 4, 8), M.arm, cmc);
    const tm = new THREE.Group(); tm.position.set(0, -4.0, 0); cmc.add(tm);
    mesh(new THREE.SphereGeometry(.62, 10, 8), M.arm, tm);
    mesh(loft([V(0, 0, 0), V(0, -3.0, 0)], [.55, .5], V(1, 0, 0), 4, 8), M.arm, tm);
    const ti = new THREE.Group(); ti.position.set(0, -3.0, 0); tm.add(ti);
    mesh(new THREE.SphereGeometry(.52, 10, 8), M.arm, ti);
    mesh(loft([V(0, 0, 0), V(0, -2.4, 0)], t => [.5 - .12 * t, .45 - .1 * t], V(1, 0, 0), 4, 8), M.arm, ti);
    // 当てる面（名前付きの点）
    const pt = (par, p) => { const m = mesh(strikeG, M.red, par); m.position.copy(p); strikePts.push(m); return m; };
    const strike = {
      kento: pt(hand, V(s * .55, -10.6, 1.65)),                     // 拳頭
      shuto: pt(hand, V(-s * .2, -6.4, -3.3)),                      // 手刀
      shotei: pt(hand, V(-s * 1.35, -2.6, .3)),                     // 掌底
      tip: pt(fingers[0].dip, V(0, -FING.len[0][2] - .25, 0)),      // 指先
    };
    return { fingers, cmc, tm, ti, strike };
  }
  const curl = (v, order) => order === 'base'
    ? [90 * clamp(v / .6, 0, 1), 105 * clamp((v - .25) / .75, 0, 1), 70 * clamp((v - .4) / .6, 0, 1)]
    : [90 * clamp((v - .35) / .65, 0, 1), 105 * clamp(v / .65, 0, 1), 70 * clamp(v / .65, 0, 1)];
  // 親指のキー：0 開く / 0.5 人差し指にそろえる / 1 拳の上に巻く（左手、x を s 倍）
  const TH = [
    { d: V(-.3, -.68, .67), f: V(-.6, .1, -.6), a: [0, 5] },
    { d: V(-.32, -.9, .3), f: V(-.8, 0, -.4), a: [8, 12] },
    { d: V(-.78, -.6, .3), f: V(-.2, .3, -.93), a: [28, 48] },
  ];
  const _x = V(0, 0, 0), _y = V(0, 0, 0), _z = V(0, 0, 0), _m = new THREE.Matrix4();
  function poseHand(s, H, A) {
    H.fingers.forEach((f, k) => {
      const v = k === 0 ? A.index : A.grip, [m, p, d] = curl(v, A.order);
      const cup = (k === 3 ? 10 : k === 2 ? 4 : 0) * v, spread = [-7, -2, 3, 9][k] * (1 - v) * (1 - .5 * A.thumb);
      f.mcp.rotation.set(spread * D, 0, -s * (m + cup) * D); f.pip.rotation.set(0, 0, -s * p * D); f.dip.rotation.set(0, 0, -s * d * D);
    });
    const t = clamp(A.thumb, 0, 1), i = t < .5 ? 0 : 1, u = t < .5 ? t * 2 : t * 2 - 1, a = TH[i], b = TH[i + 1];
    const dv = a.d.clone().lerp(b.d, u), fv = a.f.clone().lerp(b.f, u); dv.x *= s; fv.x *= s; dv.normalize();
    _y.copy(dv).negate(); _z.copy(fv).addScaledVector(dv, -fv.dot(dv)).normalize().negate(); _x.crossVectors(_y, _z);
    H.cmc.quaternion.setFromRotationMatrix(_m.makeBasis(_x, _y, _z));
    H.tm.rotation.set((a.a[0] + (b.a[0] - a.a[0]) * u) * D, 0, 0); H.ti.rotation.set((a.a[1] + (b.a[1] - a.a[1]) * u) * D, 0, 0);
  }

  /* 肩甲骨＋腕（シーン直下：位置は鎖骨の先と肋骨の面で決める） */
  const scapGeo = (() => {
    const sh = new THREE.Shape(SCAP.outline.map(([x, y]) => new THREE.Vector2(x, y)));
    const g = new THREE.ShapeGeometry(sh, 6); const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) p.setZ(i, SCAP.z(p.getX(i), p.getY(i)));
    g.computeVertexNormals(); return g;
  })();
  const sZ = (x, y) => SCAP.z(x, y);
  const side = {};
  for (const s of [1, -1]) {
    const S = new THREE.Group(); root.add(S);
    const sg = new THREE.Group(); sg.scale.x = s; S.add(sg);            // 左用の形を鏡写し
    mesh(scapGeo, M.scap, sg);
    const ol = SCAP.outline.map(([x, y]) => V(x, y, sZ(x, y)));
    mesh(loft([...ol.slice(9), ...ol.slice(0, 1)], [.45, .35], V(0, 0, 1), 20, 8), M.scapE, sg);       // 外側縁（厚い）
    mesh(loft(ol.slice(0, 10), [.22, .18], V(0, 0, 1), 30, 6), M.scapE, sg);                          // 上縁・内側縁
    const spine = [V(-10.8, -5.2, -1.0), V(-7, -3.7, -2.6), V(-3, -2.0, -3.4), V(1.6, -.8, -3.0)];
    mesh(loft(spine, t => [.35 + .8 * t, .3], V(0, 0, -1), 16, 8), M.scapE, sg);                       // 肩甲棘
    mesh(loft([V(1.6, -.8, -3.0), V(2.6, -.3, -1.4), V(2.4, 0, .4), V(.8, .1, .9), V(0, 0, .3)], [.45, 1.2], V(0, 1, 0), 16, 10), M.scapE, sg); // 肩峰
    mesh(loft([V(-2.4, -2.6, -.6), V(-3.2, -1.6, 1.6), V(-3.0, -2.1, 3.6), V(-2.0, -2.9, 4.3)], t => [.6 - .2 * t, .5 - .15 * t], V(0, 1, 0), 14, 8), M.scapE, sg); // 烏口突起
    mesh(loft([V(-3.2, -4.4, -.8), V(-1.9, -4.3, .2)], [1.3, .9], V(0, 0, 1), 4, 12), M.scapE, sg); // 関節窩の頸
    const cup = mesh(new THREE.CylinderGeometry(1.7, 1.4, .45, 18), M.scapE, sg); cup.position.copy(SCAP.glen); cup.rotation.z = Math.PI / 2;
    const ridge = mesh(loft(spine.map(p => p.clone().add(V(0, .35, -.45))), [.3, .3], V(0, 1, 0), 16, 6), M.redT, sg);  // 朱の破線（第二の支え）

    const hum = new THREE.Group(); hum.position.set(s * SCAP.head.x, SCAP.head.y, SCAP.head.z); S.add(hum);
    mesh(new THREE.SphereGeometry(2.3, 20, 14), M.arm, hum);
    mesh(loft([V(s * .9, -.6, .5), V(s * 1.6, -2.2, .7), V(s * .6, -5, .3)], [.9, .8], V(0, 0, 1), 8, 8), M.arm, hum);  // 大結節
    mesh(loft([V(0, -1.5, 0), V(0, -8, -.2), V(0, -20, 0), V(0, -26.5, .2), V(0, -29.5, 0)], t => [t > .82 ? 1.0 + (t - .82) * 9 : 1.15 - .25 * t, t > .82 ? .9 : 1.05 - .2 * t], V(1, 0, 0), 26, 12), M.arm, hum);
    const elbow = new THREE.Group(); elbow.position.set(0, -30, 0); hum.add(elbow);
    mesh(new THREE.SphereGeometry(1.1, 12, 10), M.arm, elbow).position.set(s * 1.0, .1, 0);
    mesh(loft([V(-s * .6, 2.0, -1.5), V(-s * .7, -.5, -.6), V(-s * .9, -12, -.2), V(-s * 1.2, -24.5, 0)], t => [t < .15 ? 1.2 : .75 - .3 * t, t < .15 ? 1.1 : .65 - .25 * t], V(1, 0, 0), 22, 10), M.arm, elbow); // 尺骨
    // 橈骨：橈骨頭から尺骨頭を結ぶ軸のまわりを回る。手は橈骨の子
    const RH = V(s * 1.0, -.6, .2), UH = V(-s * 1.2, -24.5, 0);
    const rad = new THREE.Group(); rad.position.copy(RH); elbow.add(rad);
    const radAxis = UH.clone().sub(RH).normalize();
    mesh(loft([V(0, 0, 0), V(s * .4, -11.4, .3), V(s * .6, -23.9, .4)], t => [.55 + .6 * t * t, .5 + .3 * t * t], V(1, 0, 0), 20, 10), M.rad, rad);
    mesh(new THREE.CylinderGeometry(1.05, 1.0, .9, 16), M.rad, rad);                                         // 橈骨頭
    const hand = new THREE.Group(); hand.position.set(-s * .7, -24.9, .1); rad.add(hand);
    const H = buildHand(s, hand);
    side[s] = { S, hum, elbow, rad, radAxis, hand, H, ridge, yaw: 35 * D, tilt: 8 * D, err: 0 };
    // 袖山の縫い目（袖の吊り線）：肩先点から脇の下を回る輪
    const cap = [V(2.4, .9, .4), V(2.6, -2.6, 4.6), V(1.2, -7.8, 4.4), V(-.6, -10.6, .4), V(.4, -7.6, -4.6), V(2.0, -2.4, -3.8)].map(p => V(s * p.x, p.y, p.z));
    sleeveCaps.push(mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(cap, true, 'centripetal'), 60, .22, 6, true), M.redT, S));
  }

  /* 滑走面（肩甲骨が乗る面：肋骨＋筋の厚み） */
  const glide = new THREE.Group(); T7.add(glide);
  { const ys = [], N = 14, R = 24; const g = new THREE.BufferGeometry(), pos = [];
    for (let i = 0; i <= N; i++) for (let j = 0; j <= R; j++) { const y = 14 - i * 24 / N, th = -1 + j / R * 2; const p = cage(Math.sign(th) || 1, Math.abs(th) * 1.45, y, GLIDE_OFF); pos.push(p.x, p.y, p.z); }
    const idx = []; for (let i = 0; i < N; i++) for (let j = 0; j < R; j++) { const a = i * (R + 1) + j; idx.push(a, a + R + 1, a + 1, a + 1, a + R + 1, a + R + 2); }
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); mesh(g, M.glide, glide); glide.visible = false; }

  /* 胸のプレート（女性：ひとつの膨らみ／男性：防弾チョッキ） */
  const plates = {};
  const plate = (fn) => {
    const NU = 28, NV = 18, g = new THREE.BufferGeometry(), pos = [];
    for (let i = 0; i <= NV; i++) for (let j = 0; j <= NU; j++) {
      const v = i / NV, u = -1 + 2 * j / NU, y = sY(.02) + v * (sY(1.05) - sY(.02) - 1.5), s = u < 0 ? -1 : 1;
      const th = Math.PI - Math.abs(u) * .5 * Math.PI, base = cage(s, th, y), { w, d, cz } = stack(y);
      const nrm = V(base.x / (w * w), 0, (base.z - cz) / (d * d)).normalize();
      base.addScaledVector(nrm, fn(base.x, v, Math.abs(u)));
      pos.push(base.x, base.y, base.z);
    }
    const idx = []; for (let i = 0; i < NV; i++) for (let j = 0; j < NU; j++) { const a = i * (NU + 1) + j; idx.push(a, a + NU + 1, a + 1, a + 1, a + NU + 1, a + NU + 2); }
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.applyMatrix4(SM); g.computeVertexNormals();
    const m = mesh(g, M.plate, sternum); m.visible = false;
    const wf = new THREE.LineSegments(new THREE.WireframeGeometry(g), new THREE.LineBasicMaterial({ color: 0x7a3fc0, transparent: true, opacity: .35 })); m.add(wf);
    return m;
  };
  plates.female = plate((x, v, au) => {
    const lat = Math.exp(-((au / .78) ** 6));
    const bump = Math.exp(-(((v - .62) / .19) ** 2)) * (1 - .3 * Math.exp(-((x / 2.6) ** 2)));
    return .9 + .4 * v + 4.6 * bump * lat;
  });
  plates.male = plate((x, v, au) => {
    const lat = Math.exp(-((au / .85) ** 8)), low = 1 - sstep(.55, .78, v);
    return 1.4 + 2.6 * lat * (.35 + .65 * low) * (1 - .12 * Math.exp(-((x / 1.6) ** 2)));
  });

  /* 服の吊り点と稜線 */
  const pinG = new THREE.SphereGeometry(.85, 14, 10);
  const pins = {}; for (const k of ['BNP', 'FNP', 'SNPl', 'SNPr', 'SPl', 'SPr']) pins[k] = mesh(pinG, M.red, root);
  const lines = []; for (let k = 0; k < 6; k++) { const g = loftGeo(14, 6); const m = mesh(g, M.red, root); m.frustumCulled = false; lines.push(g); }
  const ridgeMeshes = () => [...Object.values(pins), ...root.children.filter(o => lines.includes(o.geometry)), side[1].ridge, side[-1].ridge, waistMesh, ...waistPins, ...faceRidges, ...sleeveCaps, ...strikePts];

  /* ---------- 脚と足（世界座標：床 y=0） ---------- */
  const world = new THREE.Group();
  const pelvisW = new THREE.Group(); world.add(pelvisW);          // 原点＝左右の股関節の中点
  const off = new THREE.Group(); off.position.set(0, -92, -HIP.z); pelvisW.add(off); off.add(root);
  const legsG = new THREE.Group(); world.add(legsG);
  const FEM = 44, TIB = 40, ANK = 8;
  // 足（後足部＝距骨〜中足骨を一つの剛体、母趾、4本の指）。原点＝足首の中心、+z つま先
  const MTP = [V(-2.2, -6.8, 13.6), V(.3, -6.95, 14.0), V(1.9, -7.0, 13.6), V(3.3, -7.05, 13.0), V(4.6, -7.1, 12.4)];
  const MTB = [V(-1.6, -4.0, 7.6), V(-.3, -3.8, 8.0), V(.9, -4.0, 7.9), V(1.9, -4.4, 7.5), V(2.9, -5.0, 7.0)];
  const TOE = [[3.2, 2.5], [2.6, 1.6], [2.3, 1.4], [2.0, 1.3], [1.7, 1.2]];
  const contactG = new THREE.CircleGeometry(1.3, 20), pivotG = new THREE.RingGeometry(1.8, 2.4, 28);
  const legs = {};
  for (const s of [1, -1]) {
    const mir = p => V(s * p.x, p.y, p.z);
    // 大腿骨（原点＝骨頭の中心、-y が膝へ）
    const femur = new THREE.Group(); legsG.add(femur);
    mesh(new THREE.SphereGeometry(2.4, 20, 14), M.bone, femur);
    mesh(loft([V(0, 0, 0), V(s * 2.4, -2.0, -.2), V(s * 4.4, -3.6, -.4)], [1.55, 1.35], V(0, 1, 0), 8, 10), M.bone, femur);                       // 頸
    const gt = mesh(new THREE.SphereGeometry(1, 12, 10), M.bone, femur); gt.position.set(s * 5.4, -3.4, -.9); gt.scale.set(1.3, 2.2, 1.7);        // 大転子
    const lt = mesh(new THREE.SphereGeometry(.8, 10, 8), M.bone, femur); lt.position.set(s * 2.4, -7.0, -1.2);                                  // 小転子
    mesh(loft([V(s * 4.6, -4.0, -.5), V(s * 3.6, -15, .5), V(s * 2.0, -30, .4), V(s * .5, -39, -.3), V(0, -41.5, -.6)], t => [t > .8 ? 1.4 + (t - .8) * 14 : 1.45 - .1 * t, t > .8 ? 1.35 + (t - .8) * 6 : 1.4], V(1, 0, 0), 28, 12), M.bone, femur);
    for (const m of [1, -1]) { const c = mesh(new THREE.SphereGeometry(1, 16, 12), M.bone, femur); c.position.set(s * m * 2.2, -42.4, -.9); c.scale.set(1.9, 2.0, 2.7); } // 顆
    const patella = new THREE.Group(); femur.add(patella);
    { const p = mesh(new THREE.SphereGeometry(1, 14, 10), M.pat, patella); p.scale.set(2.1, 2.4, .95); }
    // 脛骨（原点＝膝の中心、-y が足首へ）
    const tibia = new THREE.Group(); legsG.add(tibia);
    { const top = mesh(new THREE.CylinderGeometry(3.6, 2.6, 3.2, 20), M.bone, tibia); top.position.set(0, -1.9, -.4); top.scale.z = .72; }
    { const tu = mesh(new THREE.SphereGeometry(1, 10, 8), M.bone, tibia); tu.position.set(0, -5.4, 1.9); tu.scale.set(1.1, 1.6, .9); }        // 粗面
    mesh(loft([V(0, -3.0, .4), V(-s * .3, -20, .7), V(-s * .5, -35.5, .3), V(-s * .4, -38.6, 0)], t => [t > .85 ? 1.3 + (t - .85) * 8 : 1.5 - .3 * t, t > .85 ? 1.3 + (t - .85) * 5 : 1.7 - .45 * t], V(0, 0, 1), 24, 10), M.bone, tibia);
    { const mm = mesh(new THREE.SphereGeometry(.9, 10, 8), M.bone, tibia); mm.position.set(-s * 2.0, -40.2, .3); mm.scale.y = 1.4; }          // 内くるぶし
    mesh(loft([V(s * 3.0, -3.4, -1.4), V(s * 2.6, -20, -1.1), V(s * 2.5, -37, -.9), V(s * 2.6, -41.0, -.8)], t => [.7 - .15 * Math.sin(t * 3), .6], V(0, 0, 1), 22, 8), M.fib, tibia); // 腓骨
    { const lm = mesh(new THREE.SphereGeometry(.85, 10, 8), M.fib, tibia); lm.position.set(s * 2.6, -41.0, -.9); lm.scale.y = 1.5; }          // 外くるぶし
    // 膝蓋腱（毎フレーム）
    const lig = loftGeo(4, 8); const ligM = mesh(lig, M.cart, legsG); ligM.frustumCulled = false;
    // 足
    const rear = new THREE.Group(); legsG.add(rear);
    { const t = mesh(new THREE.SphereGeometry(1, 14, 10), M.bone, rear); t.position.set(0, -1.5, .5); t.scale.set(1.9, 1.5, 2.6); }           // 距骨
    mesh(loft([V(0, -2.4, .4), V(s * .3, -3.9, -2.6), V(s * .5, -6.2, -5.2)], t => [1.6 + .4 * t, 1.5 + .3 * t], V(0, 1, 0), 10, 12), M.foot, rear); // 踵骨
    mesh(loft([V(s * .2, -4.0, -1.0), V(s * 1.3, -4.9, 2.4), V(s * 2.4, -5.0, 5.4)], [1.3, 1.1], V(0, 1, 0), 8, 10), M.foot, rear);              // 踵骨の前〜立方骨
    { const n = mesh(new THREE.SphereGeometry(1, 12, 8), M.foot, rear); n.position.set(-s * .9, -3.2, 4.6); n.scale.set(1.7, 1.1, 1.0); }       // 舟状骨・楔状骨
    for (let k = 0; k < 5; k++) {
      const a = mir(MTB[k]), b = mir(MTP[k]);
      mesh(loft([a, b], t => [(k ? .55 : .95) - .1 * t, (k ? .55 : .85) - .1 * t], V(0, 1, 0), 6, 8), M.foot, rear);
      const hd = mesh(new THREE.SphereGeometry(k ? .95 : 1.2, 12, 8), M.foot, rear); hd.position.copy(b);
    }
    // 横の軸（1–2中足骨頭）。指はこの軸の向きで反る
    const axis = mir(MTP[1]).sub(mir(MTP[0])).multiplyScalar(s).normalize();
    const toes = [];
    for (let k = 0; k < 5; k++) {
      const g = new THREE.Group(); g.position.copy(mir(MTP[k])); rear.add(g);
      const [a, b] = TOE[k], r = k ? .5 : .85, dir = V(s * (k ? .12 * (k - 1) : -.05), -.12, 1).normalize();
      const p1 = dir.clone().multiplyScalar(a), p2 = p1.clone().add(V(0, -.2, b));
      mesh(loft([V(0, 0, 0), p1], [r, r * .85], V(0, 1, 0), 4, 8), M.toe, g);
      mesh(loft([p1, p2], t => [r * .85 - .15 * t, r * .7], V(0, 1, 0), 4, 8), M.toe, g);
      toes.push(g);
    }
    // 床との接触（かかとが着いたら三点、浮いたら母趾球の一点）
    const cMk = [0, 1, 2].map(() => { const m = mesh(contactG, M.red, legsG); m.rotation.x = -Math.PI / 2; return m; });
    const pivot = mesh(pivotG, M.red, legsG); pivot.rotation.x = -Math.PI / 2;
    legs[s] = { femur, patella, tibia, lig, rear, toes, axis, cMk, pivot, mir };
  }
  const BALL = MTP[0].clone().add(MTP[1]).multiplyScalar(.5);
  const qY = new THREE.Quaternion(), qA = new THREE.Quaternion(), mB = new THREE.Matrix4();
  const lx = V(0, 0, 0), ly = V(0, 0, 0), lz = V(0, 0, 0);
  const basisQ = (yAxis, fwd, out) => {               // y 軸と前向きから正規直交基底
    ly.copy(yAxis).normalize(); lz.copy(fwd).addScaledVector(ly, -fwd.dot(ly)).normalize(); lx.crossVectors(ly, lz);
    return out.setFromRotationMatrix(mB.makeBasis(lx, ly, lz));
  };
  function poseLegs(P, out) {
    for (const s of [1, -1]) {
      const L = legs[s], F = s > 0 ? P.footL : P.footR, mir = L.mir;
      // 足：母趾球（1–2中足骨頭の中点）を床の目標点に置き、横の軸まわりにかかとを上げる
      const alpha = Math.asin(clamp(F.heel / 19.6, 0, .95));
      qY.setFromAxisAngle(V(0, 1, 0), F.yaw * D); qA.setFromAxisAngle(L.axis, alpha);
      L.rear.quaternion.copy(qY).multiply(qA);
      const ballL = mir(BALL), ballW = ballL.clone().applyQuaternion(L.rear.quaternion);
      L.rear.position.set(F.x, ANK + ballL.y + (F.lift || 0), F.z).sub(ballW); // lift：足を床から持ち上げる（cm、省略時 0）
      L.toes.forEach(t => t.quaternion.setFromAxisAngle(L.axis, -alpha));
      L.rear.updateMatrixWorld(true);
      // 脚：股関節 → 足首を二つの骨で解く（膝はつま先の向き＋少し外）
      const Hp = pelvis.localToWorld(V(s * HIP.x, HIP.y, HIP.z)), A = L.rear.position.clone();
      const dv = A.clone().sub(Hp); let d = dv.length(); const u = dv.normalize();
      const reach = d <= FEM + TIB - .05; d = clamp(d, Math.abs(FEM - TIB) + 1, FEM + TIB - .05);
      const fwd = V(0, 0, 1).applyQuaternion(qY).addScaledVector(V(1, 0, 0).applyQuaternion(qY), s * .22);
      const w = fwd.clone().addScaledVector(u, -fwd.dot(u)).normalize();
      const b = Math.acos(clamp((FEM * FEM + d * d - TIB * TIB) / (2 * FEM * d), -1, 1));
      const K = Hp.clone().addScaledVector(u, FEM * Math.cos(b)).addScaledVector(w, FEM * Math.sin(b));
      const Aa = Hp.clone().addScaledVector(u, d);
      L.femur.position.copy(Hp); basisQ(Hp.clone().sub(K), w, L.femur.quaternion);
      const knee = Math.acos(clamp(Hp.clone().sub(K).normalize().dot(K.clone().sub(Aa).normalize()) * -1, -1, 1));
      const flex = 180 - knee / D;
      // 膝：蝶番＋伸ばし切りのねじれ（脛骨が外へ約6°）＋お皿の滑り
      const screw = 6 * (1 - sstep(0, 20, flex));
      L.tibia.position.copy(K); basisQ(K.clone().sub(Aa), w, L.tibia.quaternion);
      L.tibia.quaternion.multiply(qA.setFromAxisAngle(V(0, 1, 0), s * screw * D));
      const a = (48 - .85 * flex) * D;
      L.patella.position.set(0, -42.2 + 4.3 * Math.sin(a), -.6 + 4.3 * Math.cos(a)); L.patella.rotation.set(-a + .15, 0, 0);
      legsG.updateMatrixWorld(true);
      const p0 = L.patella.localToWorld(V(0, -2.0, -.3)), p1 = L.tibia.localToWorld(V(0, -5.2, 2.3));
      loftWrite(L.lig, [p0, p0.clone().lerp(p1, .33), p0.clone().lerp(p1, .66), p1], () => [.75, .35], V(1, 0, 0).applyQuaternion(L.tibia.quaternion));
      // 接触点
      const heelUp = F.heel > .4;
      const cp = [mir(V(.4, -8, -5.0)), mir(V(-2.2, -8, 13.6)), mir(V(4.6, -8, 12.4))];
      L.cMk.forEach((m, i) => { m.visible = showContact && !heelUp; m.position.copy(L.rear.localToWorld(cp[i].clone())); m.position.y = .06; if (F.lift > .3) m.visible = false; });
      L.pivot.visible = showContact && heelUp; L.pivot.position.set(F.x, .06, F.z);
      out[s] = { flex, reach, heel: F.heel };
    }
    return out;
  }
  let showContact = true;

  /* ---------- ポーズ ---------- */
  const qRef = new THREE.Quaternion(), q = new THREE.Quaternion(), e = new THREE.Euler();
  const tmp = V(0, 0, 0), tmp2 = V(0, 0, 0);
  const rhythm = E => Math.max(0, E - 30) * .36;              // 最初の30°は肩甲骨がほぼ動かず、その後 約2:1

  function scapQuat(s, yaw, tilt, up, out) {
    e.set(tilt, -s * yaw, s * up, 'YXZ');
    return out.copy(qRef).multiply(q.setFromEuler(e));
  }
  const qS = new THREE.Quaternion();
  function residual(s, AC, yaw, tilt, up, res) {
    scapQuat(s, yaw, tilt, up, qS);
    for (let k = 0; k < SCAP_PTS.length; k++) {
      const P = SCAP[SCAP_PTS[k]];
      tmp.set(s * P.x, P.y, P.z).applyQuaternion(qS).add(AC).applyMatrix4(T7cur);
      const { w, d, cz } = stack(tmp.y, GLIDE_OFF);
      const dz = (tmp.z - cz) / d, dx = Math.abs(tmp.x / w);
      const r = dz < 0 ? (dx ** NB + (-dz) ** NB) ** (1 / NB) : Math.hypot(dx, dz);
      res[k] = (r - 1) * (w + d) / 2;
    }
    return res;
  }
  const T7cur = new THREE.Matrix4();
  function solveScap(s, AC, up) {
    const st = side[s]; let a = st.yaw, b = st.tilt;
    const r0 = [], r1 = [], r2 = [], h = 1e-3;
    for (let it = 0; it < 12; it++) {
      residual(s, AC, a, b, up, r0); residual(s, AC, a + h, b, up, r1); residual(s, AC, a, b + h, up, r2);
      let A11 = 1e-3, A12 = 0, A22 = 1e-3, g1 = 0, g2 = 0;
      for (let k = 0; k < r0.length; k++) {
        const ja = (r1[k] - r0[k]) / h, jb = (r2[k] - r0[k]) / h;
        A11 += ja * ja; A12 += ja * jb; A22 += jb * jb; g1 += ja * r0[k]; g2 += jb * r0[k];
      }
      const det = A11 * A22 - A12 * A12;
      const da = clamp(-(A22 * g1 - A12 * g2) / det, -.2, .2), db = clamp(-(A11 * g2 - A12 * g1) / det, -.2, .2);
      a += da; b += db; if (Math.abs(da) + Math.abs(db) < 1e-6) break;
    }
    residual(s, AC, a, b, up, r0);
    st.yaw = clamp(a, -10 * D, 80 * D); st.tilt = clamp(b, -40 * D, 50 * D);
    st.err = Math.max(...r0.map(Math.abs));
    return scapQuat(s, st.yaw, st.tilt, up, new THREE.Quaternion());
  }

  const info = {};
  function poseUpper(P) {
    // 背骨（骨盤の前傾は腰椎で打ち消す）。首：O-C1 はうなずきだけ、C1-C2 は回旋だけ、残りを C2–C7 に配る
    const oc1 = clamp(P.nod, -20, 15), nr = (P.nod - oc1) / 6, tc1 = clamp(P.turn, -40, 40), tr = (P.turn - tc1) / 6;
    for (const v of SPINE) {
      const n = V_[v.n], c = COUNT[v.reg];
      const f = P.flex >= 0 ? P.flex * FLEX[v.reg][0] : P.flex * FLEX[v.reg][1];
      let rx = REST[v.reg] / c + f / c + (v.n === 'L5' ? BASE : 0) + (v.reg === 'L' ? (P.lumb - SX.tiltNow) / 5 : 0), ry = P.twist * TWIST[v.reg] / c;
      if (v.n === 'C1') ry += tc1; else if (v.reg === 'C') { rx += nr; ry += tr; }
      n.rotation.set(rx * D, ry * D, -P.bend * BEND[v.reg] / c * D);
    }
    headN.rotation.set(oc1 * D, 0, 0);
    const slide = 1.5 * sstep(8, 30, P.jaw);
    mand.rotation.set(P.jaw * D, 0, 0); mand.position.set(0, -.6 - slide * .35, 1.3 + slide);
    // 腕の向きは骨盤基準で決め、胸郭に対する挙上角 E から肩甲骨のリズムを出す
    root.updateMatrixWorld(true);
    sternum.getWorldQuaternion(qRef);
    const thDown = V(0, -1, 0).applyQuaternion(qRef), armQ = {}, Eth = {};
    for (const s of [1, -1]) {
      const A = s > 0 ? P.L : P.R, pl = A.plane * D;
      armQ[s] = new THREE.Quaternion().setFromAxisAngle(V(-Math.sin(pl), 0, s * Math.cos(pl)).normalize(), A.elev * D)
        .multiply(new THREE.Quaternion().setFromAxisAngle(V(0, 1, 0), -s * (A.plane * .35 + A.rot) * D));
      Eth[s] = Math.acos(clamp(V(0, -1, 0).applyQuaternion(armQ[s]).dot(thDown), -1, 1)) / D;
    }
    for (const s of [1, -1]) {
      const A = s > 0 ? P.L : P.R, phi = rhythm(Eth[s]);
      const prot = P.prot + clamp(A.plane, -30, 90) / 90 * 6 - .3 * phi;
      const elev = 6 + P.shrug + .32 * phi, axial = .6 * phi;
      clav[s].n.rotation.set(axial * D, s * (22 - prot) * D, s * elev * D);
    }
    root.updateMatrixWorld(true);
    sternum.getWorldQuaternion(qRef);
    T7cur.copy(T7.matrixWorld).invert();
    for (const s of [1, -1]) {
      const A = s > 0 ? P.L : P.R, st = side[s], phi = rhythm(Eth[s]);
      const AC = clav[s].n.localToWorld(clav[s].AC.clone());
      const qs = solveScap(s, AC, (phi + Math.max(0, P.shrug) * .4) * D);
      st.S.position.copy(AC); st.S.quaternion.copy(qs); st.S.updateMatrixWorld(true);
      st.hum.quaternion.copy(qs.clone().invert().multiply(armQ[s]));
      st.elbow.rotation.set(-A.elbow * D, 0, s * SX.carry * (1 - sstep(0, 90, A.elbow)) * D);   // 肘の外反（女性で大きい。曲げると消える）
      st.rad.quaternion.setFromAxisAngle(st.radAxis, s * A.pron * D);
      st.hand.quaternion.setFromAxisAngle(V(0, 0, 1), -s * A.wflex * D).multiply(new THREE.Quaternion().setFromAxisAngle(V(1, 0, 0), -A.wdev * D));
      poseHand(s, st.H, A);
      tmp.set(s * SCAP.RS.x, SCAP.RS.y, SCAP.RS.z).applyQuaternion(qs).add(AC).applyMatrix4(T7cur);
      info[s] = { E: Eth[s], phi, gh: Eth[s] - phi, md: Math.abs(tmp.x), err: st.err };
    }
    root.updateMatrixWorld(true);
    // 肋軟骨
    const W = {};
    for (const c of carts) {
      const a = V_['T' + c.i].localToWorld(ribEnd[c.i][c.s].clone());
      let b;
      if (c.i <= 7) b = sternum.localToWorld(sternAttach(c.i, c.s));
      else { const up = W[(c.i - 1) + ':' + c.s]; b = up[Math.round(up.length * (c.i === 8 ? .55 : .5))].clone(); }
      const al = sternum.worldToLocal(a.clone()), bl = sternum.worldToLocal(b.clone());
      const ctrl = V(bl.x + (al.x - bl.x) * .45, Math.min(al.y, bl.y) + (c.i > 7 ? -.6 : -.2), Math.max(al.z, bl.z) + .4);
      const pts = bez(al, ctrl, bl, 14).map(p => sternum.localToWorld(p));
      W[c.i + ':' + c.s] = pts;
      loftWrite(c.g, pts, t => [c.i <= 2 ? .75 : .55, .35], tmp2.set(0, 1, 0).applyQuaternion(qRef));
    }
    // 吊り点
    const BNP = V_.C7.localToWorld(V_.C7.userData.spTip.clone().add(V(0, .3, -.6)));
    const FNP = sternum.localToWorld(notchL.clone());
    pins.BNP.position.copy(BNP); pins.FNP.position.copy(FNP);
    const upW = V(0, 1, 0).applyQuaternion(qRef);
    let li = 0;
    for (const s of [1, -1]) {
      const neck = V_.T1.localToWorld(V(s * 5.2, 2.2, .4));
      const SNP = neck.lerp(clav[s].n.localToWorld(clav[s].SNPc.clone()), .45);
      const SP = side[s].S.localToWorld(V(s * SCAP.SP.x, SCAP.SP.y + .6, SCAP.SP.z));
      pins[s > 0 ? 'SNPl' : 'SNPr'].position.copy(SNP); pins[s > 0 ? 'SPl' : 'SPr'].position.copy(SP);
      const seg = (a, b, lift) => loftWrite(lines[li++], bez(a, a.clone().lerp(b, .5).addScaledVector(upW, lift), b, 14), () => [.32, .32], upW);
      seg(BNP, SNP, .8); seg(SNP, SP, .9); seg(SNP, FNP, .4);
    }
    // 胸鎖乳突筋
    for (const m of scm) {
      const a = skull.localToWorld(V(m.s * 4.9, -3.6, -.9));
      const b = sternum.localToWorld(notchL.clone().add(V(m.s * 1.1, -1.2, .2))).lerp(clav[m.s].n.localToWorld(V(m.s * 2.6, .4, .5)), .4);
      const mid = a.clone().lerp(b, .5).add(skull.localToWorld(V(0, 0, 1)).sub(skull.localToWorld(V(0, 0, 0))).multiplyScalar(.9));
      loftWrite(m.g, bez(a, mid, b, 12), t => [.85 - .25 * Math.sin(Math.PI * t), .45], V(m.s, 0, .4));
    }
    return info;
  }
  /* ---------- 男女（0＝男、1＝女）：部品は共通で値だけ変える（design/lowerbody の 3b と同じ値） ---------- */
  const SX = { s: 0, tilt: 0, tiltNow: 0, carry: 0, tiltOn: true };
  let lastP = null;
  function setSex(v) {
    const s = clamp(v, 0, 1); SX.s = s;
    HIP.x = 8.8 + 1.0 * s;                                   // 股関節の間 17.6 → 19.6cm
    pelvisS.scale.set(HIP.x / 8.8, 1 - .12 * s, 1);         // 骨盤を横に広く、低く浅く
    for (const k of [1, -1]) clav[k].n.scale.set(1 - .125 * s, 1, 1);  // 鎖骨を短く：肩峰の間 約4cm狭く
    SX.tilt = 6 * s; SX.carry = 6 * s;                       // 骨盤の前傾 +6°、肘の外反 +6°
    if (lastP) pose(lastP);
  }
  // 骨盤の前傾を一時的に外す（肉のパーツを「前傾していない骨」に合わせて作るため）
  function withoutSexTilt(fn) {
    const was = SX.tiltOn; SX.tiltOn = false; if (lastP) pose(lastP);
    try { return fn(); } finally { SX.tiltOn = was; if (lastP) pose(lastP); }
  }
  function pose(P) {
    lastP = P; SX.tiltNow = SX.tiltOn ? SX.tilt : 0;
    off.remove(root); root.updateMatrixWorld(true);
    poseUpper(P);
    off.add(root);
    pelvisW.position.set(P.px, P.py, P.pz);
    pelvisW.rotation.set((P.ptilt + SX.tiltNow) * D, P.pyaw * D, P.pobl * D, 'YXZ');
    world.updateMatrixWorld(true);
    info.legs = poseLegs(P, {});
    return info;
  }

  return {
    root: world, pose, info, plates, glide, ridgeMeshes, pins, M, V: V_, sternum, side, legs, skull, mand, pelvis, scm, strikePts,
    setPlate(k) { plates.female.visible = k === 'female'; plates.male.visible = k === 'male'; },
    setContact(v) { showContact = v; },
    setSex, withoutSexTilt, get sex() { return SX.s; }, get hipX() { return HIP.x; },
  };
}
