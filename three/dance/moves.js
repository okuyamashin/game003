// ダンスの基本動作。拍（beat）を時計にして、全身の骨格（../fullbody/body.js）の姿勢の値を返す。
// どの動作も「拍の位置 b（0〜8）→ 姿勢」の関数。動作のつなぎは、前の動作の最後の姿勢から次の動作へ1拍かけて混ぜる。
// 体の向き：+z が前、+x が体の左。足の値（x, z, yaw, heel, lift）は床の上の位置（母趾球）。
import { B0, bodyParams } from '../shirt/wear.js';

const D = Math.PI / 180, TAU = Math.PI * 2;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
const ease = t => { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); };
const hit = (t, w = .35) => ease(t / w);                       // 拍の頭で素早く決めて、あとは止める
const bump = t => Math.sin(Math.PI * clamp(t, 0, 1));          // 0→1→0
const down = b => .5 + .5 * Math.cos(TAU * b);                 // 拍の頭でいちばん沈む

// 立ち姿（着せ替えのページの立ち姿と同じ）。各動作はここから値を上書きする。
export const REST = bodyParams(B0);
const FOOT_Z = REST.footL.z;
// 体つき（0＝男、1＝女）。女性は股関節が広く、腰で振る（骨盤の傾きと回りを大きく、胸の逆回りを小さく、足の幅を狭く）
let HIPX = 8.8, SW = 0;
export function setStyle(s) { SW = clamp(s, 0, 1); HIPX = 8.8 + SW; }

// 姿勢どうしを混ぜる（入れ子の数値をすべて線形に）
export function mix(a, b, t) {
  if (typeof a === 'number') return typeof b === 'number' ? lerp(a, b, t) : a;
  if (typeof a !== 'object' || a === null) return t < .5 ? a : b;
  const o = {}; for (const k in a) o[k] = k in b ? mix(a[k], b[k], t) : a[k]; return o;
}
const clone = P => JSON.parse(JSON.stringify(P));
const arm = (A, o) => Object.assign(A, o);

// 腰の高さ：両足が届く高さまでしか上げない（足首は母趾球の約 13.8cm 後ろ）
function fitHeight(P, want) {
  let h = want;
  const c = Math.cos(P.pyaw * D), s = Math.sin(P.pyaw * D);
  for (const [F, sd] of [[P.footL, 1], [P.footR, -1]]) {
    const hx = P.px + sd * HIPX * c, hz = P.pz - sd * HIPX * s;          // 股関節（上から見た位置）
    const ax = F.x - 13.8 * Math.sin(F.yaw * D), az = F.z - 13.8 * Math.cos(F.yaw * D);
    const d2 = (ax - hx) ** 2 + (az - hz) ** 2;
    h = Math.min(h, Math.sqrt(Math.max(0, 83.4 ** 2 - d2)) + 7.5 + (F.lift || 0) + F.heel * .6);
  }
  return h;
}
// 体の向きを変えたときに足を体と一緒に回す
function turnFeet(P, yaw, half = P.width / 2) {
  const c = Math.cos(yaw * D), s = Math.sin(yaw * D);
  for (const [F, sd] of [[P.footL, 1], [P.footR, -1]]) {
    const x = sd * half, z = FOOT_Z;
    F.x = P.px + x * c + z * s; F.z = P.pz - x * s + z * c; F.yaw = sd * 7 + yaw;
  }
}

/* ---------------- 1. ダウン／アップ ---------------- */
// 拍の頭で膝を曲げて沈み、拍のあいだで伸びる。胸・肩・頭も少し遅れて弾む。
function bounce(b) {
  const P = clone(REST), d = down(b), d2 = down(b - .08);
  P.width = 26 - 6 * SW; turnFeet(P, 0);
  const sw = Math.sin(Math.PI * b);                          // 2拍で一往復の腕の振り
  P.pobl = 2.5 * SW * sw; P.pyaw = 5 * SW * sw;              // 女性：腕の振りに合わせて腰を左右に振る
  P.py = fitHeight(P, 91.5) - 1.5 - 6 * d;
  P.flex = .05 + .08 * d2; P.shrug = 2.5 * d2; P.nod = 4 + 7 * d2; P.prot = 2 * d2;
  arm(P.L, { elev: 18 + 6 * d, plane: 40 + 22 * sw, elbow: 75 + 20 * d, pron: 40, grip: .55, index: .5, thumb: .5 });
  arm(P.R, { elev: 18 + 6 * d, plane: 40 - 22 * sw, elbow: 75 + 20 * d, pron: 40, grip: .55, index: .5, thumb: .5 });
  P.twist = (.08 - .12 * SW) * sw;                          // 胸は腰と逆へ（女性は腰の回りを打ち消して胸はほぼ正面）
  return P;
}

/* ---------------- 2. ステップタッチ ---------------- */
// 1：左へ一歩 2：右足をそろえてつま先でタッチ 3：右へ一歩 4：左足をそろえてタッチ。
// 一歩出すときに手を開き、タッチで手を前で合わせる。
// 足を上げすぎたり、タッチでかかとを上げすぎると膝が前へ出てズボンの膝の布が脛の裏へ回り込むので控えめに
const S = 30, CLOSE = 15, HEEL = 3, LIFT = 4, TOUCH = 3;
function stepTouch(b) {
  const P = clone(REST), u = ((b % 4) + 4) % 4, side = u < 2 ? 1 : -1, v = u % 2;
  // 足：v<1 で出す足（左なら +x）が外へ、1<v<2 でもう一方がそろえに来る
  const far = side * (S / 2 + CLOSE / 2), near = side * (S / 2 - CLOSE / 2);
  const startStep = -side * (S / 2 - CLOSE / 2), startTouch = -side * (S / 2 + CLOSE / 2);
  const p1 = ease((v) / .7), p2 = ease((v - 1) / .7);
  const stepX = v < 1 ? lerp(startStep, far, p1) : far;
  const touchX = v < 1 ? startTouch : lerp(startTouch, near, p2);
  const stepF = { x: stepX, z: FOOT_Z, yaw: side * 7, heel: v < 1 ? HEEL * bump(v / .7) : 0, lift: v < 1 ? LIFT * bump(v / .7) : 0 };
  const touchF = { x: touchX, z: FOOT_Z, yaw: -side * 7, heel: v < 1 ? (v < .3 ? TOUCH * (1 - v / .3) : 0) : TOUCH * p2, lift: v >= 1 ? LIFT * bump((v - 1) / .7) : 0 };
  if (side > 0) { P.footL = stepF; P.footR = touchF; } else { P.footR = stepF; P.footL = touchF; }
  // 体重：一歩出した足の上へ移る
  const w = ease((v - .15) / .8);
  P.px = lerp(-side * S / 2, side * S / 2, w) * .92;
  P.pobl = (1 + .6 * SW) * (-side * 4 * Math.sin(Math.PI * clamp(w, 0, 1)) + side * 3 * (v > 1 ? 1 : 0) * (1 - p2 * .5));
  P.pyaw = SW * side * 5 * Math.sin(Math.PI * clamp(w, 0, 1));   // 女性：体重を移すとき腰も回る
  P.twist = -SW * side * .08 * Math.sin(Math.PI * clamp(w, 0, 1));
  P.width = 19;
  P.py = fitHeight(P, 91.5) - 2 - 4 * down(u);
  P.bend = -side * .12 * Math.sin(Math.PI * clamp(v / 2, 0, 1));
  P.turn = side * 14 * ease(v / .5); P.nod = 3 + 4 * down(u);
  // 腕：一歩で開き、タッチで前で合わせる
  const open = v < 1 ? ease(v / .6) : 1 - ease((v - 1) / .5);
  for (const A of [P.L, P.R]) arm(A, { elev: lerp(28, 55, open), plane: lerp(88, 15, open), elbow: lerp(95, 35, open), pron: lerp(10, 70, open), grip: lerp(.2, .1, open), index: .15, thumb: .2 });
  P.flex = .04 + .05 * down(u);
  return P;
}

/* ---------------- 3. 胸のアイソレーション ---------------- */
// 腰と脚は止めて、胸だけを動かす。前半4拍は 前・後ろ・左・右 で一拍ずつ止め、後半4拍は胸で円を描く。
const ISO = [[1, 0], [-1, 0], [0, 1], [0, -1]];               // [前後, 左右]
function chest(b) {
  const P = clone(REST);
  P.width = 34; turnFeet(P, 0);
  P.py = fitHeight(P, 91.5) - 5;
  let fb, lr;
  if (b < 4) {
    const k = Math.floor(b), t = hit(b - k), a = ISO[(k + 3) % 4], c = ISO[k];
    fb = lerp(k ? a[0] : 0, c[0], t); lr = lerp(k ? a[1] : 0, c[1], t);
  } else {
    const a = TAU * (b - 4) / 2;                                 // 2拍で一周を二回
    const r = ease((b - 4) / .5) * (1 - ease((b - 7.5) / .5));
    fb = r * Math.cos(a); lr = r * Math.sin(a);
  }
  // 胸を前：胸を張り背中を反らす。胸を後ろ：肩を前へ丸める。左右：横に曲げ、骨盤は逆へ少し傾けて腰を残す。
  P.prot = fb > 0 ? -11 * fb : -16 * fb;
  P.flex = fb > 0 ? -.22 * fb : -.3 * fb;
  P.bend = .2 * lr; P.pobl = -4 * lr; P.px = -1.5 * lr;
  P.nod = fb > 0 ? 8 * fb : 4 * fb; P.turn = 0; P.shrug = 1.5 * Math.abs(lr);
  for (const [A, sd] of [[P.L, 1], [P.R, -1]]) arm(A, { elev: 24 + 8 * sd * lr, plane: 35, elbow: 95, pron: 55, grip: .5, index: .45, thumb: .4 });
  return P;
}

/* ---------------- 4. ターン ---------------- */
// 1–2：沈んで右へひねって構える 3–5：つま先立ちで左回りに一回転（頭は正面を残して最後に振る）
// 6：着地して沈む 7–8：腕を広げて決める
function spin(b) {
  const P = clone(REST);
  const yaw = 360 * ease((b - 2) / 3), turning = b > 2 && b < 5;
  const prep = ease(b / 1.2) * (1 - ease((b - 2) / .6));
  const tight = ease((b - 1.8) / .5) * (1 - ease((b - 4.8) / .5));
  const land = bump((b - 4.8) / 1.4), pose = ease((b - 5.6) / .8);
  P.pyaw = yaw >= 360 ? 0 : yaw;
  P.width = lerp(24, 14, tight); turnFeet(P, P.pyaw);
  P.footL.heel = P.footR.heel = 6 * tight;
  P.twist = -.35 * prep + .15 * tight;
  P.py = fitHeight(P, 91.5) - 6 * prep - 5 * land - 1;
  // 頭は正面を見残し、半周を過ぎたら素早く振って先に正面へ戻る（スポッティング）
  if (turning) {
    const y = P.pyaw, keep = -clamp(y, 0, 70), lead = clamp(360 - y, 0, 70);
    P.turn = lerp(keep, lead, ease((y - 150) / 60));
  } else P.turn = 0;
  P.nod = 2 + 6 * land - 6 * pose;
  P.prot = -9 * pose + 4 * tight; P.flex = .1 * prep - .12 * pose;
  for (const [A, sd] of [[P.L, 1], [P.R, -1]]) {
    const o = { elev: 62, plane: 20, elbow: 25, pron: 60, grip: .15, index: .1, thumb: .2 };          // 構え：横に開く
    const t = { elev: 38, plane: 88, elbow: 118, pron: 20, grip: .3, index: .3, thumb: .3 };          // 回転：前で抱える
    const f = { elev: 125, plane: 28, elbow: 12, pron: 80, grip: .05, index: .05, thumb: .1 };        // 決め：斜め上へ
    const base = { elev: 20, plane: 30, elbow: 40, pron: 30, grip: .3, index: .3, thumb: .3 };
    let s = mix(base, o, ease(b / 1.2)); s = mix(s, t, tight); s = mix(s, f, pose);
    arm(A, s);
  }
  return P;
}

export const MOVES = {
  bounce: { label: 'ダウン／アップ', beats: 8, at: bounce, note: '膝の曲げ伸ばしで拍に乗る' },
  step: { label: 'ステップタッチ', beats: 8, at: stepTouch, note: '左右に一歩、足をそろえてタッチ' },
  chest: { label: '胸のアイソレーション', beats: 8, at: chest, note: '腰を止めて胸だけ前後左右、後半は円' },
  turn: { label: 'ターン', beats: 8, at: spin, note: 'つま先立ちで一回転して決める' },
};
export const ORDER = ['bounce', 'step', 'chest', 'turn'];

// 振り付け：通し（4つを順に）か、一つをくり返す。b は曲の頭からの拍。返り値は姿勢と、今の動作・拍。
export function choreo(b, list) {
  const total = list.reduce((s, k) => s + MOVES[k].beats, 0);
  let u = ((b % total) + total) % total, i = 0;
  while (u >= MOVES[list[i]].beats) { u -= MOVES[list[i]].beats; i++; }
  const cur = MOVES[list[i]], prev = MOVES[list[(i + list.length - 1) % list.length]];
  let P = cur.at(u);
  if (u < 1) P = mix(prev.at(prev.beats), P, ease(u));      // 前の動作の終わりから1拍かけて入る
  return { P, key: list[i], beat: u };
}
