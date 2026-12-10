// 肉のパーツ — 骨に付ける硬い部品（胴・上腕・前腕・太もも・すね）。付け替えられる。
// 単位 cm、+y 上、+z 前、+x 体の左。Three.js は呼ぶ側から受け取る。
//
// 考え方
// - 肉は「厚み」ではなく、骨に付けた硬い部品。形は種類ごとに決まっていて、付け替えて体型を変える。
// - どの部品も「輪の積み重ね」：骨の軸に沿って輪を並べ、輪ごとに角度 θ（前 0・外 90°）ごとの半径を持つ。
//   腹筋の割れ目や胸のふくらみも、この半径の表に書き込むだけ。
// - 輪はそれぞれ骨に固定（胴は背骨の二つの椎骨の間を補間、前腕は肘から手首へ橈骨のねじれを補間）。
//   なので背骨が曲がると胴も曲がるが、輪の形そのものは変わらない。
// - つなぎ目（肩・脇・股・肘・膝）は部品どうしを少し重ねるだけ。服を上から着せる前提なので粗くてよい。
// - 同じ輪の表が、そのまま布の当たり形状になる（createCollider）。

export const NA = 48; // 輪の角度の分割数

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const ss = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const gs = (x, m, s) => Math.exp(-(((x - m) / s) ** 2));
const TH = Array.from({ length: NA }, (_, k) => 2 * Math.PI * k / NA);

// 表（行ごとに値の並び）を第1列で補間する。端の傾きは片側差分（Catmull-Rom の不等間隔版）
function curve(rows) {
  const n = rows.length, xs = rows.map(r => r[0]);
  const tan = rows.map((r, i) => r.map((_, j) => {
    if (j === 0) return 0; const a = rows[Math.max(0, i - 1)], b = rows[Math.min(n - 1, i + 1)];
    return (b[j] - a[j]) / ((b[0] - a[0]) || 1);
  }));
  return x => {
    let i = 0; while (i < n - 2 && x > xs[i + 1]) i++;
    const h = xs[i + 1] - xs[i], t = clamp((x - xs[i]) / h, 0, 1), t2 = t * t, t3 = t2 * t;
    const h00 = 2 * t3 - 3 * t2 + 1, h10 = t3 - 2 * t2 + t, h01 = -2 * t3 + 3 * t2, h11 = t3 - t2;
    return rows[i].map((_, j) => j === 0 ? x : h00 * rows[i][j] + h10 * h * tan[i][j] + h01 * rows[i + 1][j] + h11 * h * tan[i + 1][j]);
  };
}
// 前後で深さの違う超楕円：方向 (sinθ, cosθ) の半径
const superR = (a, f, b, n, th) => {
  const sx = Math.abs(Math.sin(th)), c = Math.cos(th), d = c >= 0 ? f : b;
  return 1 / (((sx / a) ** n + (Math.abs(c) / d) ** n) ** (1 / n));
};

/* ---------------- 胴（首まで） ---------------- */
// 行：[高さ y, 横半径 a, 前の深さ f, 後ろの深さ b, 輪の中心 z]。全身骨格を立たせた姿（腕 20°）で測った位置に合わせた。
const TORSO = {
  male: {
    name: '男性・ふつう',
    rows: [[77.5, 6, 4, 5, -1.5], [80, 12.5, 7.5, 10, -1.5], [84, 15.8, 9, 12, -2], [90, 16.8, 9, 12.4, -2], [96, 16, 9.2, 10.6, -2.5],
      [102, 14.8, 10, 9, -3], [110, 14.6, 10.4, 9.2, -3.5], [117, 15.1, 11, 10.2, -4], [124, 15.7, 12, 11.4, -4], [130, 15.9, 12.5, 12.3, -4],
      [136, 16.1, 11.6, 11.8, -4.5], [139.5, 16.6, 9.4, 11, -5], [142, 14, 7.6, 9.4, -5.3], [144, 9.4, 6, 7.2, -5.3],
      [146, 5.9, 5, 6.2, -5], [151, 5.3, 4.7, 5.3, -4.4], [156.5, 5.1, 4.6, 5.1, -4], [158.5, 3, 2.6, 3, -4]],
    n: 2.3, feat: (x, y) => ({
      f: 1.1 * pec(x, y) - .25 * gs(x, 0, .8) * ss(100, 104, y) * (1 - ss(121, 124, y)), // 胸板うすく・正中線のすじ
      b: .5 * erector(x, y) + 1.2 * scapPad(x, y),
    }),
  },
  muscle: {
    name: '男性・筋肉質（防弾チョッキ）',
    rows: [[77.5, 6, 4, 5, -1.5], [80, 12.5, 7.5, 10, -1.5], [84, 16, 9, 12.2, -2], [90, 17, 9, 12.6, -2], [96, 16.2, 9, 10.8, -2.5],
      [102, 15, 9.6, 9.4, -3], [110, 15, 10, 9.8, -3.5], [117, 16.2, 10.6, 11.4, -4], [124, 16.3, 11.8, 12.9, -4], [130, 16.3, 12.4, 13.1, -4],
      [136, 16.5, 11.6, 12.4, -4.5], [139.5, 16.8, 9.4, 11, -5], [142, 14.4, 7.8, 9.6, -5.3], [144, 10, 6.2, 7.2, -5.3],
      [146, 6.2, 5.2, 6.4, -5], [151, 5.8, 5, 5.6, -4.4], [156.5, 5.6, 4.8, 5.4, -4], [158.5, 3.2, 2.8, 3.2, -4]],
    n: 2.6, feat: (x, y) => ({ f: 2.6 * pec(x, y) + abs6(x, y), b: 1.1 * erector(x, y) + 1.1 * scapPad(x, y) }),
  },
  female: {
    name: '女性',
    rows: [[77.5, 6, 4, 5, -1.5], [80, 13, 7.5, 10.8, -1.5], [84, 16.8, 8.6, 13, -2], [90, 17.3, 8.8, 13, -2], [96, 15.8, 8.8, 10.6, -2.5],
      [102, 13.6, 8.8, 8.4, -3], [108, 12.8, 9, 8.2, -3.3], [115, 13.9, 10.6, 10.4, -3.8], [122, 15.1, 11.4, 11.8, -4], [129, 15.6, 11.6, 12.4, -4],
      [135, 15.8, 11.2, 12.2, -4.5], [139, 15.6, 9.4, 11.4, -5], [141.8, 13, 7.6, 9.6, -5.2], [143.8, 8.8, 5.8, 7, -5.2],
      [146, 5.4, 4.6, 5.8, -4.8], [151, 4.9, 4.3, 5.2, -4.4], [156.5, 4.8, 4.2, 5, -4], [158.5, 2.8, 2.4, 2.8, -4]],
    n: 2.4, feat: (x, y) => ({ f: bust(x, y) + .3 * pec(x, y), b: .35 * erector(x, y) + 1.0 * scapPad(x, y) }),
  },
};
// 胸板（大胸筋）：下の縁は外ほど高く、そこでくっきり切れる
function pec(x, y) {
  const ax = Math.abs(x), yl = 125.8 + .028 * x * x;
  return ss(.5, 2.2, ax) * (1 - ss(11, 15.5, ax)) * ss(yl - .4, yl + 2.2, y) * (1 - ss(135.5, 140.5, y)) * (.85 + .15 * ss(4, 9, ax));
}
// 六つに割れた腹筋：盛り上がった枕を、白線（縦）と腱画（横3本）で区切る
function abs6(x, y) {
  const ax = Math.abs(x), hx = ss(.4, 1.6, ax) * (1 - ss(6.2, 8.2, ax)), hy = ss(98.5, 102.5, y) * (1 - ss(120.5, 123.5, y));
  const groove = .75 * (gs(y, 106.8, .75) + gs(y, 112.6, .75) + gs(y, 118.2, .7));
  const lateral = .5 * gs(ax, 8.4, 1.1) * ss(100, 106, y) * (1 - ss(118, 124, y)); // 腹斜筋の縁のすじ
  return hx * hy * (1.5 - groove) - lateral;
}
// 背中：脊柱起立筋の二本の盛り上がり（真ん中がくぼむ）
function erector(x, y) { const ax = Math.abs(x); return gs(ax, 3.6, 1.8) * ss(93, 100, y) * (1 - ss(122, 130, y)); }
// 肩甲骨の上の筋肉（棘下筋など）の当て物
function scapPad(x, y) { const ax = Math.abs(x); return gs(ax, 9, 3.5) * gs(y, 132, 5); }
// 胸：一つにつながったふくらみ。真ん中だけ浅い谷（左右に分かれた二つの形にはしない）
function bust(x, y) {
  const ax = Math.abs(x), lat = ax < 7.5 ? 1 : gs(ax, 7.5, 5.2), valley = 1 - .26 * gs(x, 0, 2.3);
  const v = y < 128 ? gs(y, 128, 3.3) : gs(y, 128, 6.8);
  return 3.9 * lat * valley * v;
}

/* ---------------- 手足（骨の軸に沿った輪） ---------------- */
// 行：[t（関節A=0 → 関節B=1）, 半径]。前後左右のふくらみは bulge(t, θ) で足す。θ は 前 0・外 90°・後ろ 180°・内 270°
const side = th => Math.sin(th), front = th => Math.cos(th);
const lobe = (th, c, w) => { let d = Math.abs(((th - c) % (2 * Math.PI) + 3 * Math.PI) % (2 * Math.PI) - Math.PI); return gs(d, 0, w); };
const LIMB = {
  upperArm: {
    label: '上腕', t: [-.2, 1.08],
    normal: { rows: [[-.2, .3], [-.16, 3.2], [-.09, 4.6], [0, 5.2], [.14, 5.3], [.34, 4.5], [.55, 4.3], [.78, 4.1], [.92, 3.8], [1.02, 3.4], [1.08, .3]], bul: [.9, .6], k: 1 },
    muscle: { rows: [[-.2, .3], [-.16, 3.6], [-.09, 5.2], [0, 6.0], [.14, 6.1], [.34, 5.1], [.55, 4.9], [.78, 4.6], [.92, 4.1], [1.02, 3.6], [1.08, .3]], bul: [1.9, 1.3], k: 1 },
    female: { rows: [[-.2, .3], [-.16, 2.9], [-.09, 4.1], [0, 4.6], [.14, 4.6], [.34, 4.1], [.55, 4.0], [.78, 3.7], [.92, 3.4], [1.02, 3.1], [1.08, .3]], bul: [.3, .5], k: 1 },
    shape: (t, th, v) => { // 三角筋は内側（脇）が薄い、上腕二頭筋は前、三頭筋は後ろ
      const del = (1 - ss(.15, .4, t)) * ss(-.2, -.05, t);
      return -1.4 * del * lobe(th, 1.5 * Math.PI, .9) - .8 * (1 - ss(.45, .7, t)) * lobe(th, 1.5 * Math.PI, .7) + v.bul[0] * gs(t, .62, .2) * lobe(th, 0, .8) + v.bul[1] * gs(t, .42, .22) * lobe(th, Math.PI, .9)
        + .5 * del * lobe(th, .5 * Math.PI, 1.2);
    },
  },
  forearm: {
    label: '前腕', t: [-.12, 1.05],
    normal: { rows: [[-.12, .3], [-.07, 3.4], [0, 3.9], [.18, 4.1], [.42, 3.6], [.68, 3.0], [.88, 2.6], [1.0, 2.5], [1.05, .3]], bul: [.9], k: 1 },
    muscle: { rows: [[-.12, .3], [-.07, 3.8], [0, 4.4], [.18, 4.8], [.42, 4.1], [.68, 3.3], [.88, 2.8], [1.0, 2.7], [1.05, .3]], bul: [1.5], k: 1 },
    female: { rows: [[-.12, .3], [-.07, 3.0], [0, 3.4], [.18, 3.6], [.42, 3.2], [.68, 2.7], [.88, 2.3], [1.0, 2.2], [1.05, .3]], bul: [.5], k: 1 },
    shape: (t, th, v) => { // 腕橈骨筋のふくらみ（肘の外前）。手首は横に平たい
      const flat = ss(.5, .95, t);
      return v.bul[0] * gs(t, .2, .17) * lobe(th, .3 * Math.PI, .9) - .7 * flat * (1 - Math.abs(side(th)));
    },
  },
  thigh: {
    label: '太もも', t: [-.08, 1.06],
    normal: { rows: [[-.08, 6.5], [0, 8.2], [.14, 8.8], [.3, 8.3], [.5, 7.3], [.7, 6.2], [.85, 5.4], [.96, 5.0], [1.03, 4.4], [1.06, .4]], bul: [1, .8], k: 1 },
    muscle: { rows: [[-.08, 7], [0, 8.8], [.14, 9.6], [.3, 9.2], [.5, 8.2], [.7, 7.0], [.85, 5.9], [.96, 5.3], [1.03, 4.6], [1.06, .4]], bul: [1.8, 1.4], k: 1 },
    female: { rows: [[-.08, 7], [0, 8.8], [.14, 9.2], [.3, 8.6], [.5, 7.3], [.7, 6.0], [.85, 5.2], [.96, 4.8], [1.03, 4.3], [1.06, .4]], bul: [.4, .3], k: 1 },
    shape: (t, th, v) => // 大腿四頭筋は前、内側広筋は膝の上の内前、ハムストリングは後ろ
      v.bul[0] * gs(t, .45, .25) * lobe(th, 0, .8) + .8 * v.bul[0] * gs(t, .8, .1) * lobe(th, 1.75 * Math.PI, .5) + v.bul[1] * gs(t, .4, .25) * lobe(th, Math.PI, .9),
  },
  shin: {
    label: 'すね', t: [-.07, 1.05],
    normal: { rows: [[-.07, .4], [-.03, 4.0], [.04, 4.6], [.15, 4.6], [.3, 4.3], [.5, 3.8], [.7, 3.1], [.88, 2.7], [1.0, 2.6], [1.05, .4]], bul: [1.5], k: 1 },
    muscle: { rows: [[-.07, .4], [-.03, 4.3], [.04, 5.0], [.15, 5.0], [.3, 4.7], [.5, 4.1], [.7, 3.3], [.88, 2.8], [1.0, 2.7], [1.05, .4]], bul: [2.2], k: 1 },
    female: { rows: [[-.07, .4], [-.03, 3.8], [.04, 4.3], [.15, 4.3], [.3, 4.0], [.5, 3.5], [.7, 2.9], [.88, 2.5], [1.0, 2.4], [1.05, .4]], bul: [1.1], k: 1 },
    shape: (t, th, v) => // ふくらはぎ（後ろ、内側がやや低い位置まで）。前は脛骨がすぐ下にあるので平ら
      v.bul[0] * gs(t, .28, .17) * lobe(th, Math.PI, 1.0) + .4 * v.bul[0] * gs(t, .38, .15) * lobe(th, 1.3 * Math.PI, .6) - .3 * ss(.1, .3, t) * (1 - ss(.7, .9, t)) * lobe(th, -.15 * Math.PI, .5),
  },
};
const LIMB_CENTER = { // 輪の中心を骨の軸からずらす（前 +, 外 +）
  upperArm: t => [0, .2], forearm: t => [0, .2], thigh: t => [.4 * (1 - t), .8 * Math.sin(Math.PI * clamp(t, 0, 1))], shin: t => [0, -.6 * Math.sin(Math.PI * clamp(t, 0, 1))],
};

export const SLOTS = {
  torso: { label: '胴', kinds: { male: '男性・ふつう', muscle: '男性・筋肉質（防弾チョッキ）', female: '女性', none: 'なし（骨だけ）' } },
  upperArm: { label: '上腕', kinds: { normal: 'ふつう', muscle: '筋肉質', female: '女性', none: 'なし' } },
  forearm: { label: '前腕', kinds: { normal: 'ふつう', muscle: '筋肉質', female: '女性', none: 'なし' } },
  thigh: { label: '太もも', kinds: { normal: 'ふつう', muscle: '筋肉質', female: '女性', none: 'なし' } },
  shin: { label: 'すね', kinds: { normal: 'ふつう', muscle: '筋肉質', female: '女性', none: 'なし' } },
};
export const PRESETS = {
  male: { label: '男性・ふつう', torso: 'male', upperArm: 'normal', forearm: 'normal', thigh: 'normal', shin: 'normal' },
  muscle: { label: '男性・筋肉質', torso: 'muscle', upperArm: 'muscle', forearm: 'muscle', thigh: 'muscle', shin: 'muscle' },
  female: { label: '女性', torso: 'female', upperArm: 'female', forearm: 'female', thigh: 'female', shin: 'female' },
  none: { label: '骨だけ', torso: 'none', upperArm: 'none', forearm: 'none', thigh: 'none', shin: 'none' },
};

/* ================================================================ */
// G は buildBody() の戻り値。呼ぶ前に立ち姿（基準の姿勢）にしておくこと。
export function createFlesh(THREE, G) {
  const V3 = THREE.Vector3;
  const wp = o => o.getWorldPosition(new V3());
  // 基準の姿勢での骨の行列を覚える（付け替えはいつでもこの姿勢で行う）。
  // 女性の骨格では骨盤が前傾するが、肉は「前傾していない骨」に合わせて作り、骨と一緒に傾ける（お尻が後ろへ出る）。
  const restInv = new Map();
  const rest = o => { if (!restInv.has(o)) restInv.set(o, o.matrixWorld.clone().invert()); return restInv.get(o); };
  let spine, J;
  function bindRest() {
    const go = () => {
      G.root.updateMatrixWorld(true); restInv.clear();
      spine = [['pelvis', G.pelvis], ...['L5', 'L4', 'L3', 'L2', 'L1', 'T12', 'T11', 'T10', 'T9', 'T8', 'T7', 'T6', 'T5', 'T4', 'T3', 'T2', 'T1', 'C7', 'C6', 'C5', 'C4', 'C3', 'C2', 'C1'].map(n => [n, G.V[n]])]
        .map(([n, b]) => ({ n, b, y: wp(b).y }));
      spine.forEach(s => rest(s.b));
      J = {};
      for (const s of [1, -1]) {
        const A = G.side[s], L = G.legs[s];
        J[s] = { sh: wp(A.hum), el: wp(A.elbow), wr: wp(A.hand), hip: wp(L.femur), knee: wp(L.tibia), ank: wp(L.rear) };
        for (const o of [A.hum, A.elbow, A.rad, L.femur, L.tibia]) rest(o);
      }
    };
    G.withoutSexTilt ? G.withoutSexTilt(go) : go();
  }
  bindRest();

  const group = new THREE.Group();
  const mats = {};
  const bones = [], boneIx = o => { let i = bones.indexOf(o); if (i < 0) { i = bones.length; bones.push(o); } return i; };

  // 輪：骨 b0 と b1 の間を w で補間。c, ex, ez は骨の局所座標
  function makeRing(C, X, Z, R, b0, b1, w) {
    const r = { R: Float32Array.from(R), Rmax: Math.max(...R), b0, b1, w, bi: boneIx(w < .5 ? b0 : b1), C: new V3(), X: new V3(), Z: new V3() };
    for (const [k, b] of [[0, b0], [1, b1]]) {
      const m = rest(b), q = new THREE.Quaternion().setFromRotationMatrix(m);
      r['c' + k] = C.clone().applyMatrix4(m); r['x' + k] = X.clone().applyQuaternion(q); r['z' + k] = Z.clone().applyQuaternion(q);
    }
    return r;
  }
  const t0 = new V3(), t1 = new V3(), q0 = new THREE.Quaternion(), q1 = new THREE.Quaternion(), sc = new V3();
  function placeRing(r) {
    r.b0.matrixWorld.decompose(t0, q0, sc); r.b1.matrixWorld.decompose(t1, q1, sc);
    const w = r.w;
    r.C.copy(r.c0).applyMatrix4(r.b0.matrixWorld).multiplyScalar(1 - w).add(t1.copy(r.c1).applyMatrix4(r.b1.matrixWorld).multiplyScalar(w));
    r.X.copy(r.x0).applyQuaternion(q0).multiplyScalar(1 - w).add(t0.copy(r.x1).applyQuaternion(q1).multiplyScalar(w)).normalize();
    r.Z.copy(r.z0).applyQuaternion(q0).multiplyScalar(1 - w).add(t0.copy(r.z1).applyQuaternion(q1).multiplyScalar(w));
    r.Z.addScaledVector(r.X, -r.Z.dot(r.X)).normalize();
  }

  // 部品＝輪の列 → 描画用の網目
  function makePart(slot, side, rings, mat) {
    const n = rings.length, nv = n * NA + 2, geo = new THREE.BufferGeometry();
    const pos = new Float32Array(nv * 3); geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const idx = [];
    for (let i = 0; i < n - 1; i++) for (let k = 0; k < NA; k++) { const a = i * NA + k, b = i * NA + (k + 1) % NA, c = a + NA, d = b + NA; idx.push(a, b, c, b, d, c); }
    for (let k = 0; k < NA; k++) { idx.push(n * NA, (k + 1) % NA, k); idx.push(n * NA + 1, (n - 1) * NA + k, (n - 1) * NA + (k + 1) % NA); }
    const P = { slot, side, rings, geo, pos, mesh: null };
    rings.forEach(placeRing); writePart(P); box(P);
    // 外向きかどうかを確かめ、内向きなら三角形の向きを裏返す
    const i0 = Math.floor(n / 2) * NA, a = new V3().fromArray(pos, 3 * idx[i0 * 6]), b = new V3().fromArray(pos, 3 * idx[i0 * 6 + 1]), c = new V3().fromArray(pos, 3 * idx[i0 * 6 + 2]);
    const nrm = b.clone().sub(a).cross(c.clone().sub(a)), out = a.clone().sub(rings[Math.floor(n / 2)].C);
    if (nrm.dot(out) < 0) for (let i = 0; i < idx.length; i += 3) { const t = idx[i + 1]; idx[i + 1] = idx[i + 2]; idx[i + 2] = t; }
    geo.setIndex(idx); geo.computeVertexNormals();
    P.mesh = new THREE.Mesh(geo, mat); P.mesh.frustumCulled = false; group.add(P.mesh);
    return P;
  }
  function writePart(P) {
    const { rings, pos } = P, n = rings.length; let o = 0;
    for (const r of rings) for (let k = 0; k < NA; k++) {
      const c = Math.cos(TH[k]) * r.R[k], s = Math.sin(TH[k]) * r.R[k];
      pos[o++] = r.C.x + r.Z.x * c + r.X.x * s; pos[o++] = r.C.y + r.Z.y * c + r.X.y * s; pos[o++] = r.C.z + r.Z.z * c + r.X.z * s;
    }
    for (const r of [rings[0], rings[n - 1]]) { pos[o++] = r.C.x; pos[o++] = r.C.y; pos[o++] = r.C.z; }
  }

  /* ---- 胴 ---- */
  function buildTorso(kind) {
    const T = TORSO[kind], cv = curve(T.rows), y0 = T.rows[0][0], y1 = T.rows.at(-1)[0], rings = [];
    const ys = []; for (let y = y0; y < y1; y += 1.25) ys.push(y); ys.push(y1);
    for (const y of ys) {
      const [, a, f, b, cz] = cv(y), R = [];
      for (const th of TH) {
        const r0 = superR(a, f, b, T.n, th), x = r0 * Math.sin(th), F = T.feat(x, y), ax = Math.abs(x);
        // どの体型にも：腰骨（上前腸骨棘）と、肩の上の後ろ（肩甲棘の上の棘上筋・僧帽筋）が骨を覆うように
        const fc = .8 * gs(ax, 12.5, 2.6) * gs(y, 98, 3), bc = 2.2 * gs(ax, 14.5, 3.4) * gs(y, 140.5, 2.8);
        R.push(r0 + ss(0, .35, Math.cos(th)) * (F.f + fc) + ss(-.2, .3, -Math.cos(th)) * (F.b + bc));
      }
      let j = 0; while (j < spine.length - 2 && y > spine[j + 1].y) j++;
      const w = clamp((y - spine[j].y) / (spine[j + 1].y - spine[j].y), 0, 1);
      rings.push(makeRing(new V3(0, y, cz), new V3(1, 0, 0), new V3(0, 0, 1), R, spine[j].b, spine[j + 1].b, w));
    }
    return rings;
  }
  /* ---- 手足 ---- */
  function buildLimb(slot, kind, s) {
    const D = LIMB[slot], v = D[kind], cv = curve(v.rows), j = J[s];
    const [A, B] = { upperArm: [j.sh, j.el], forearm: [j.el, j.wr], thigh: [j.hip, j.knee], shin: [j.knee, j.ank] }[slot];
    const S = G.side[s], Lg = G.legs[s];
    const [b0, b1] = { upperArm: [S.hum, S.hum], forearm: [S.elbow, S.rad], thigh: [Lg.femur, Lg.femur], shin: [Lg.tibia, Lg.tibia] }[slot];
    const d = B.clone().sub(A), L = d.length(); d.divideScalar(L);
    const Z = new V3(0, 0, 1).addScaledVector(d, -d.z).normalize(), X = new V3().crossVectors(Z, d).multiplyScalar(s).normalize();
    const rings = [], [ta, tb] = D.t, n = Math.round((tb - ta) * L / 1.3) + 1;
    for (let i = 0; i < n; i++) {
      // 端（丸い蓋）の近くは輪を細かく
      const u = i / (n - 1), tt = ta + (tb - ta) * (.35 * (.5 - .5 * Math.cos(Math.PI * u)) + .65 * u);
      const [, r] = cv(tt), R = TH.map(th => Math.max(.2, r + (r > 1 ? D.shape(tt, th, v) : 0)));
      const [ox, oz] = LIMB_CENTER[slot](tt);
      const C = A.clone().addScaledVector(d, tt * L).addScaledVector(X, ox).addScaledVector(Z, oz);
      rings.push(makeRing(C, X, Z, R, b0, b1, slot === 'forearm' ? clamp(tt, 0, 1) : 0));
    }
    return rings;
  }

  const cur = { torso: 'none', upperArm: 'none', forearm: 'none', thigh: 'none', shin: 'none' };
  const parts = {}; // slot → [part, ...]
  let material = () => new THREE.MeshStandardMaterial({ color: 0xd9b89a, roughness: .62, metalness: 0 });
  function set(slot, kind) {
    for (const P of parts[slot] || []) { group.remove(P.mesh); P.geo.dispose(); }
    parts[slot] = []; cur[slot] = kind; allP = null;
    if (kind === 'none') return;
    if (!mats[slot]) mats[slot] = material(slot);
    if (slot === 'torso') parts.torso = [makePart('torso', 0, buildTorso(kind), mats.torso)];
    else parts[slot] = [1, -1].map(s => makePart(slot, s, buildLimb(slot, kind, s), mats[slot]));
  }
  let allP = null; const all = () => allP || (allP = Object.values(parts).flat()); // 部品の一覧（付け替えるまで同じ）
  function update() {
    for (const P of all()) { P.rings.forEach(placeRing); writePart(P); P.geo.attributes.position.needsUpdate = true; P.geo.computeVertexNormals(); P.geo.computeBoundingSphere(); }
  }

  /* ---- 寸法（服の型紙を合わせるため） ---- */
  function girth(r) { let L = 0; for (let k = 0; k < NA; k++) { const a = TH[k], b = TH[(k + 1) % NA]; L += Math.hypot(r.R[k] * Math.sin(a) - r.R[(k + 1) % NA] * Math.sin(b), r.R[k] * Math.cos(a) - r.R[(k + 1) % NA] * Math.cos(b)); } return L; }
  function measure() {
    const out = {};
    const T = parts.torso?.[0];
    if (T) {
      const yOf = r => r.c0.clone().applyMatrix4(rest(r.b0).clone().invert()).y; // 立ち姿での高さ
      const gy = T.rings.map(r => [yOf(r), girth(r)]);
      const max = (a, b) => Math.max(...gy.filter(([y]) => y >= a && y <= b).map(([, g]) => g));
      const min = (a, b) => Math.min(...gy.filter(([y]) => y >= a && y <= b).map(([, g]) => g));
      out.chest = max(122, 136); out.waist = min(100, 116); out.hip = max(82, 96); out.neck = max(145, 146);
    }
    const ua = parts.upperArm?.[0]; if (ua) out.arm = Math.max(...ua.rings.map(girth));
    const th = parts.thigh?.[0]; if (th) out.thigh = Math.max(...th.rings.map(girth));
    return out;
  }

  /* ---- 当たり形状：布の点を部品の外へ押し出す ---- */
  // 輪 i と i+1 の間に点が入っていれば、その角度の半径と比べる。
  function probe(P, x, y, z, out) {
    const rs = P.rings; out.rho = undefined;
    // 点の入る区間を探す。輪の面が傾いていると区間の間にすき間ができるので、はみ出しが一番小さい区間を使う
    let bi = -1, be = Infinity, bt = 0;
    for (let i = 0; i < rs.length - 1; i++) {
      const s0 = rs[i], s1 = rs[i + 1];
      const ax = s1.C.x - s0.C.x, ay = s1.C.y - s0.C.y, az = s1.C.z - s0.C.z, al = ax * ax + ay * ay + az * az;
      const t = ((x - s0.C.x) * ax + (y - s0.C.y) * ay + (z - s0.C.z) * az) / al;
      const e = (t < 0 ? -t : t > 1 ? t - 1 : 0) * Math.sqrt(al);
      if (e < be) { be = e; bi = i; bt = t; if (e === 0) break; }
    }
    if (be > .8) return false;
    {
      const s0 = rs[bi], s1 = rs[bi + 1], t = clamp(bt, 0, 1);
      const ax = s1.C.x - s0.C.x, ay = s1.C.y - s0.C.y, az = s1.C.z - s0.C.z;
      const cx = s0.C.x + ax * t, cy = s0.C.y + ay * t, cz = s0.C.z + az * t;
      const Xx = s0.X.x + (s1.X.x - s0.X.x) * t, Xy = s0.X.y + (s1.X.y - s0.X.y) * t, Xz = s0.X.z + (s1.X.z - s0.X.z) * t;
      const Zx = s0.Z.x + (s1.Z.x - s0.Z.x) * t, Zy = s0.Z.y + (s1.Z.y - s0.Z.y) * t, Zz = s0.Z.z + (s1.Z.z - s0.Z.z) * t;
      const dx = x - cx, dy = y - cy, dz = z - cz, lx = dx * Xx + dy * Xy + dz * Xz, lz = dx * Zx + dy * Zy + dz * Zz;
      const rho = Math.sqrt(lx * lx + lz * lz);
      if (rho > Math.max(s0.Rmax, s1.Rmax) + 3) { // 遠い点：向きは輪の中心からの放射
        const ir = 1 / (rho || 1); out.d = rho - Math.max(s0.Rmax, s1.Rmax); out.bi = t < .5 ? s0.bi : s1.bi;
        out.ox = (Xx * lx + Zx * lz) * ir; out.oy = (Xy * lx + Zy * lz) * ir; out.oz = (Xz * lx + Zz * lz) * ir; return true; }
      let u = Math.atan2(lx, lz) / (2 * Math.PI); u = (u + 1) % 1 * NA;
      const k = Math.floor(u) % NA, f = u - Math.floor(u), k1 = (k + 1) % NA;
      const R0 = s0.R[k] * (1 - f) + s0.R[k1] * f, R1 = s1.R[k] * (1 - f) + s1.R[k1] * f, R = R0 * (1 - t) + R1 * t;
      // 面の向き：半径が軸に沿って変わる分だけ傾ける（肩の上や丸い蓋では、横ではなく上へ押す）
      const al = Math.sqrt(ax * ax + ay * ay + az * az), sl = (R1 - R0) / al, nn = 1 / Math.sqrt(1 + sl * sl), ir = 1 / (rho || 1);
      out.d = (rho - R) * nn; out.bi = t < .5 ? s0.bi : s1.bi; out.R = R; out.rho = rho;
      out.ox = ((Xx * lx + Zx * lz) * ir - sl * ax / al) * nn; out.oy = ((Xy * lx + Zy * lz) * ir - sl * ay / al) * nn; out.oz = ((Xz * lx + Zz * lz) * ir - sl * az / al) * nn;
      return true;
    }
  }
  const box = P => { // 部品を囲む球（速く外すため）
    const rs = P.rings, a = rs[0].C, b = rs.at(-1).C;
    P.bc = (P.bc || new V3()).copy(a).add(b).multiplyScalar(.5);
    let m = 0; for (const r of rs) m = Math.max(m, r.C.distanceTo(P.bc) + r.Rmax); P.br2 = (m + 2) ** 2;
  };
  const hit = {};
  const collider = {
    bones,
    update() { for (const P of all()) { P.rings.forEach(placeRing); box(P); } },
    // [骨の番号, 表面からの距離]（いちばん近い部品）
    nearest(x, y, z) {
      let bi = -1, bd = Infinity;
      for (const P of all()) {
        if ((x - P.bc.x) ** 2 + (y - P.bc.y) ** 2 + (z - P.bc.z) ** 2 > P.br2 + 400) continue;
        if (probe(P, x, y, z, hit) && hit.d < bd) { bd = hit.d; bi = hit.bi; }
      }
      return [bi, bd];
    },
    // いちばん近い部品の表面：out に骨の番号 bi・距離 d・外向き nx, ny, nz（重ねた服の内外を決めるのに使う）
    surface(x, y, z, out) {
      out.bi = -1; out.d = Infinity;
      for (const P of all()) {
        if ((x - P.bc.x) ** 2 + (y - P.bc.y) ** 2 + (z - P.bc.z) ** 2 > P.br2 + 400) continue;
        if (probe(P, x, y, z, hit) && hit.d < out.d) { out.d = hit.d; out.bi = hit.bi; out.nx = hit.ox; out.ny = hit.oy; out.nz = hit.oz; }
      }
      return out;
    },
    // 内側への深さ（正＝中に入っている）
    depth(x, y, z) {
      let m = -Infinity;
      for (const P of all()) { if ((x - P.bc.x) ** 2 + (y - P.bc.y) ** 2 + (z - P.bc.z) ** 2 > P.br2) continue; if (probe(P, x, y, z, hit)) m = Math.max(m, -hit.d); }
      return m;
    },
    // pos[j..j+2] を、どの部品からも margin より外へ押し出す。押したら true
    push(pos, j, margin) {
      let x = pos[j], y = pos[j + 1], z = pos[j + 2], moved = false;
      for (const P of all()) {
        if ((x - P.bc.x) ** 2 + (y - P.bc.y) ** 2 + (z - P.bc.z) ** 2 > P.br2) continue;
        if (!probe(P, x, y, z, hit) || hit.d >= margin || hit.rho === undefined) continue;
        const s = margin - hit.d; x += hit.ox * s; y += hit.oy * s; z += hit.oz * s; moved = true;
      }
      if (moved) { pos[j] = x; pos[j + 1] = y; pos[j + 2] = z; }
      return moved;
    },
  };
  return {
    group, set, update, collider, measure, rebind() { bindRest(); for (const k in cur) set(k, cur[k]); update(); }, get state() { return { ...cur }; }, parts, mats, bones,
    setMaterial(fn) { material = fn; for (const k in mats) delete mats[k]; for (const s in cur) set(s, cur[s]); },
  };
}
