// 着せて動かす：体の姿勢、動きの見本、縫って垂らす手順。シャツだけでも、ズボンと重ね着でも同じ手順。
// ページ（app.js）と試験用の node の両方から使う。Three.js と骨格と布のモジュールは呼ぶ側から受け取る。

export const B0 = { muscle: 3, elev: 20, plane: 0, elbow: 12, pron: 0, guard: 0, punch: 0, prot: 0, flex: 0, twist: 0, squat: 0, stride: 0, width: 19 };
export const BSPEC = [
  ['muscle', '筋肉の厚み（首の付け根から肩）', 0, 6, .5, 'cm'], ['elev', '腕を上げる', 0, 170, 1, '°'], ['plane', '腕の向き（横 0 / 前 90）', -30, 110, 1, '°'],
  ['elbow', '肘を曲げる', 0, 145, 1, '°'], ['pron', '前腕をひねる（手のひらを下へ +）', -60, 150, 1, '°'],
  ['prot', '胸を張る ⇄ 肩を前へ', -12, 20, 1, '°'], ['flex', '後屈 ⇄ 前屈', -40, 80, 1, '%'], ['twist', '右へひねる ⇄ 左へひねる', -100, 100, 1, '%'],
  ['squat', 'しゃがむ', 0, 40, 1, 'cm'], ['stride', '足を前後に開く（左足が前 +）', -80, 80, 1, 'cm'],
];

const lerp = (a, b, t) => a + (b - a) * t;
// 構え（guard）と突き（punch：+1 で左、−1 で右が伸びきる）
const GUARD = { elev: 28, plane: 75, elbow: 120, pron: 20 }, EXT = { elev: 84, plane: 88, elbow: 4, pron: 95 };
function arm(st, s) {
  const g = st.guard, e = Math.max(0, s * st.punch);
  const A = { elev: st.elev, plane: st.plane, elbow: st.elbow, pron: st.pron };
  for (const k in A) A[k] = lerp(lerp(A[k], GUARD[k], g), EXT[k], e);
  return { ...A, rot: 0, wflex: 0, wdev: 0, grip: lerp(.25, .95, g), index: lerp(.2, .95, g), thumb: lerp(.3, .8, g), order: 'tip' };
}
export function bodyParams(st) {
  const dx = Math.max(0, st.width / 2 - 8.8), dz = Math.abs(st.stride) / 2, reach = Math.sqrt(Math.max(0, 83.4 ** 2 - dx * dx - dz * dz)) + 8 - .5;
  const back = Math.max(0, Math.abs(st.stride) - 35) * .35;
  return { px: 0, py: Math.min(91.5, reach) - st.squat, pz: 0, pyaw: 0, ptilt: 0, pobl: 0, lumb: 0, stance: 0, width: st.width, heelL: 0, heelR: 0, yawL: 7, yawR: -7,
    flex: st.flex / 100 + st.squat / 160, bend: 0, twist: st.twist / 100, nod: 0, turn: 0, jaw: 0, shrug: 0, prot: st.prot, L: arm(st, 1), R: arm(st, -1),
    footL: { x: st.width / 2, z: 13.8 + st.stride / 2, yaw: 7, heel: st.stride < 0 ? back : 0 }, footR: { x: -st.width / 2, z: 13.8 - st.stride / 2, yaw: -7, heel: st.stride > 0 ? back : 0 } };
}

const TAU = Math.PI * 2, cyc = (t, T) => .5 - .5 * Math.cos(t * TAU / T);
export const ANIM = {
  arms: t => ({ elev: 20 + 130 * cyc(t, 5) }),
  elbow: t => ({ elev: 25, plane: 70, elbow: 12 + 128 * cyc(t, 3) }),
  pron: t => ({ elev: 22, plane: 85, elbow: 90, pron: 45 + 95 * Math.sin(t * TAU / 2.5) }),
  punch: t => { const s = Math.sin(t * TAU / 1.8); return { guard: 1, punch: Math.sign(s) * Math.pow(Math.abs(s), 2.5), twist: -18 * s }; },
  twist: t => ({ twist: 85 * Math.sin(t * TAU / 4) }),
  bow: t => ({ flex: 70 * cyc(t, 5) }),
  walk: t => ({ stride: 55 * Math.sin(t * TAU / 1.6), squat: 1.5 }),
  squat: t => ({ squat: 28 * cyc(t, 4), width: 30, elev: 20 + 50 * cyc(t, 4), plane: 90 }),
  rest: () => ({}),
};

// 縫って垂らす。シャツは腕を75°上げ肘を伸ばした姿で縫い、腕を下ろしながら落ち着かせる。ズボンは立ち姿で縫う。
export const PRE = 300, SEW = { elev: 75, elbow: 0, pron: 0 }, SUB = 2;
export function createWear(THREE, G, mods, opt) {
  const { shirt: SH, trousers: TR } = mods, st0 = { ...B0, ...opt.rest };
  const pose = st => { G.pose(bodyParams(st)); G.root.updateMatrixWorld(true); };
  pose({ ...B0, muscle: st0.muscle });
  const shirt = SH.createCloth(THREE, SH.P, SH.M, G); shirt.setMuscle(st0.muscle); shirt.bindSlices();
  let trousers = null;
  if (TR) { trousers = TR.createCloth(THREE, TR.P, TR.M, G); trousers.bind(); trousers.initShape(); trousers.selfOn = false; }
  pose({ ...B0, ...SEW }); shirt.updateProxies(); shirt.initShape();
  if (trousers) shirt.setUnder({ pos: trousers.pos, N: trousers.N, index: trousers.geo.index.array });
  let i = 0;
  const W = {
    shirt, trousers, get done() { return i >= PRE; }, get progress() { return i / PRE; },
    preroll(n) { // 縫って垂らす手順を n ステップ進める
      for (let k = 0; k < n && i < PRE; k++, i++) {
        const u = Math.min(1, Math.max(0, (i - 120) / 140)), s = u * u * (3 - 2 * u), st = { ...st0 };
        for (const key in SEW) st[key] = SEW[key] + (st0[key] - SEW[key]) * s;
        pose(st);
        if (trousers) trousers.selfOn = i >= 90;
        for (let q = 0; q < SUB; q++) { if (trousers) trousers.step(1 / 60 / SUB); shirt.step(1 / 60 / SUB); }
      }
      if (i >= PRE) { shirt.settle(); if (trousers) trousers.settle(); } // 落ち着いた形を「着た形」として骨に結び付ける
    },
    step(B1, B2) { // 1コマ。姿勢は前のコマから補間して2回に分ける
      for (let k = 1; k <= SUB; k++) {
        const st = {}; for (const key in B2) st[key] = B1[key] + (B2[key] - B1[key]) * k / SUB;
        pose(st); shirt.setMuscle(B2.muscle);
        if (trousers) trousers.step(1 / 60 / SUB); // 下の服を先に動かし、シャツはその上に乗せる
        shirt.step(1 / 60 / SUB);
      }
    },
  };
  return W;
}
