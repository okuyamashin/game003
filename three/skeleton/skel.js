// 上半身の幽霊 — 骨格ハンガー（Three.js）
// 単位 cm、+y 上、+z 前、+x 体の左。s = +1 左 / -1 右。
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

export function buildGhost() {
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
  };
  const mesh = (g, m, parent) => { const o = new THREE.Mesh(g, m); parent.add(o); return o; };

  /* 骨盤（目安） */
  const pelvis = new THREE.Group(); pelvis.position.set(0, 94, 0); root.add(pelvis);
  mesh(loft([V(0, 4, -3.4), V(0, -2, -6.5), V(0, -8, -7.5), V(0, -11, -5.6)], t => [2.9 - 2.2 * t, .9], V(1, 0, 0), 16, 10), M.ctx, pelvis);
  for (const s of [1, -1]) {
    mesh(loft([V(s * 3, 2, -6.8), V(s * 9, 7, -5.5), V(s * 13.5, 8, -.5), V(s * 12.5, 3.5, 6), V(s * 8, -4, 7.5), V(s * 1.6, -8.5, 8)], [.8, .8], V(0, 1, 0), 40, 8), M.ctx, pelvis);
  }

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
  // 頭（目安）
  const headN = new THREE.Group(); headN.position.set(0, 1.4, 0); V_.C1.add(headN);
  const head = mesh(new THREE.SphereGeometry(1, 28, 20), M.head, headN); head.scale.set(7.6, 10.5, 9.6); head.position.set(0, 5.5, 2.6);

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
    mesh(loft([V(s * 1.0, -.6, .2), V(s * 1.4, -12, .5), V(s * 1.6, -24.5, .6)], t => [.55 + .6 * t * t, .5 + .3 * t * t], V(1, 0, 0), 20, 10), M.arm, elbow); // 橈骨
    const hand = new THREE.Group(); hand.position.set(s * .3, -25.5, .3); elbow.add(hand);
    const palm = mesh(new THREE.BoxGeometry(1.7, 8.5, 6.8), M.arm, hand); palm.position.set(0, -4.4, 0);
    for (let f = 0; f < 4; f++) mesh(loft([V(0, -9, -2.8 + f * 1.9), V(0, -13 + Math.abs(f - 1.5) * .7, -2.9 + f * 1.95)], [.45, .45], V(1, 0, 0), 4, 6), M.arm, hand);
    mesh(loft([V(0, -2, 3.6), V(.6 * s, -6, 5.2), V(1 * s, -8.5, 5.4)], [.55, .55], V(1, 0, 0), 8, 6), M.arm, hand);
    side[s] = { S, hum, elbow, ridge, yaw: 35 * D, tilt: 8 * D, err: 0 };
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
  const hang = new THREE.Group(); hang.add(...Object.values(pins)); // 表示切替用の参照
  const ridgeMeshes = () => [...Object.values(pins), ...root.children.filter(o => lines.includes(o.geometry)), side[1].ridge, side[-1].ridge];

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
  function pose(P) {
    // 背骨
    for (const v of SPINE) {
      const n = V_[v.n], c = COUNT[v.reg];
      const f = P.flex >= 0 ? P.flex * FLEX[v.reg][0] : P.flex * FLEX[v.reg][1];
      n.rotation.set((REST[v.reg] / c + f / c + (v.n === 'L5' ? BASE : 0)) * D, P.twist * TWIST[v.reg] / c * D, -P.bend * BEND[v.reg] / c * D);
    }
    // 腕の向きは骨盤（＝世界）基準で決め、胸郭に対する挙上角 E から肩甲骨のリズムを出す
    root.updateMatrixWorld(true);
    sternum.getWorldQuaternion(qRef);
    const thDown = V(0, -1, 0).applyQuaternion(qRef), armQ = {}, Eth = {};
    for (const s of [1, -1]) {
      const A = s > 0 ? P.L : P.R, pl = A.plane * D;
      armQ[s] = new THREE.Quaternion().setFromAxisAngle(V(-Math.sin(pl), 0, s * Math.cos(pl)).normalize(), A.elev * D)
        .multiply(new THREE.Quaternion().setFromAxisAngle(V(0, 1, 0), -s * (A.plane * .35) * D));
      Eth[s] = Math.acos(clamp(V(0, -1, 0).applyQuaternion(armQ[s]).dot(thDown), -1, 1)) / D;
    }
    // 鎖骨
    for (const s of [1, -1]) {
      const A = s > 0 ? P.L : P.R, phi = rhythm(Eth[s]);
      const prot = P.prot + A.plane / 90 * 6 - .3 * phi;   // 挙上の後半で鎖骨は後ろへ
      const elev = 6 + P.shrug + .32 * phi, axial = .6 * phi;
      // YZX 順：先に水平の向き（前後）、次に挙上、最後に軸回り
      clav[s].n.rotation.set(axial * D, s * (22 - prot) * D, s * elev * D);
    }
    root.updateMatrixWorld(true);
    sternum.getWorldQuaternion(qRef);
    T7cur.copy(T7.matrixWorld).invert();
    for (const s of [1, -1]) {
      const st = side[s], phi = rhythm(Eth[s]);
      const AC = clav[s].n.localToWorld(clav[s].AC.clone());
      const qs = solveScap(s, AC, (phi + Math.max(0, P.shrug) * .4) * D);
      st.S.position.copy(AC); st.S.quaternion.copy(qs); st.S.updateMatrixWorld(true);
      // 腕：胸郭に対する挙上角 E と挙上面
      st.hum.quaternion.copy(qs.clone().invert().multiply(armQ[s]));
      st.elbow.rotation.set(-P.elbow * D, 0, 0);
      // 表示用の値
      tmp.set(s * SCAP.RS.x, SCAP.RS.y, SCAP.RS.z).applyQuaternion(qs).add(AC).applyMatrix4(T7cur);
      info[s] = { E: Eth[s], phi, gh: Eth[s] - phi, md: Math.abs(tmp.x), err: st.err, yaw: st.yaw / D, tilt: st.tilt / D };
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
    return info;
  }

  return {
    root, pose, info, plates, glide, ridgeMeshes, pins, M, V: V_, sternum, side,
    setPlate(k) { plates.female.visible = k === 'female'; plates.male.visible = k === 'male'; },
  };
}
