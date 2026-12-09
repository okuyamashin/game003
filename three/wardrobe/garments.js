// 服の一覧 — どの服も「型紙のデータ」だけで書く。布の計算（drape.js）は、ここに書いたことしか知らない。
//   P, M     型紙（製図 draft と網目 mesh。three/tshirt・three/trousers・three/shirt の型紙をそのまま使う）
//   layer    重ねる順（小さいほど下・体に近い）
//   zones    この服が覆う場所（上に重ねた服のピンは、下の服が覆う場所ではその分外に出る）
//   anchors  骨への留め方。line：縫い目を目印の線に並べる（肩線）／ring：型紙一枚を骨のまわりの輪に巻く（ウエストバンド）。
//            press：留めた布が下の服を押さえる（ウエストバンドは入れたシャツを押さえる。肩線は押さえない）
//   origin   型紙の y = 0 の高さ（目印 pin から dy、または床からの y）
//   wrap     縫う前に、型紙の各片を体のどの筒に巻くか（torso・hips・arm・leg。center は片の中心の角度、前 0・左 90°）
//   stops    袖口の止まり（手首から手の向きに past cm より先へ出ない）
//   grips    袖口のつかみ（袖口から len cm の布を、前腕のひねりに合わせて回す）
//   fabric   布の性質（曲げ、綱のゆるみ、骨についていく割合、布どうしの当たりを始めるまでのステップ）
// 寸法は体（肉のパーツ）を測った値から決める：同じ服の型でも体が変われば型紙が引き直される。
import { DEFAULTS as TEE, draft as draftTop, mesh as meshTop } from 'pattern-core';
import { DEFAULTS as LONG } from '../shirt/pattern.js';
import { DEFAULTS as PANTS, draft as draftPants, mesh as meshPants } from '../trousers/pattern.js';

const PI = Math.PI;

/* ---------- 上着（Tシャツ・長袖シャツ）：同じ製図で袖丈が違うだけ ---------- */
function sizeTop(base, b, long) {
  const S = { ...base, chest: Math.round(b.chest || 92), ease: 12 };
  if (b.hip && b.hip + 4 > S.chest + S.ease) S.hemFlare = Math.min(8, Math.ceil((b.hip + 4 - S.chest - S.ease) / 4));
  for (let w = S.neckW; w <= 13; w += .25) { S.neckW = w; if (draftTop(S).lens.neckline >= (b.neck || 40) + 3) break; } // 衿ぐりは首の付け根より 3cm 長く
  if (!long) { // 半袖：袖口が上腕より 5cm 以上ゆるくなるまで袖ぐりを深く
    const need = (b.arm || 30) + 5;
    for (let a = S.armhole; a <= 30; a += .5) { S.armhole = a; if (draftTop(S).lens.sleeveOpening >= need) break; }
  } else { // 長袖：袖幅は上腕より 8cm ゆるく、袖口は手首と手のひらの間（18.5cm）のまま
    const need = (b.arm || 30) + 8;
    for (let a = S.armhole; a <= 30; a += .5) { S.armhole = a; if (draftTop(S).lens.sleeveWidth >= need) break; }
    S.taper = Math.max(0, (draftTop(S).lens.sleeveWidth - 18.5) / 2);
  }
  return S;
}
function top(id, label, base, long, b, layer) {
  const S = sizeTop(base, b, long), P = draftTop(S), M = meshTop(P);
  const line = (sd, side) => ({ type: 'line', piece: 'front', edge: 'F.A.' + sd, from: 'SNP' + side, to: 'SP' + side, frame: 'T1', back: 4, up: .4, soft: .6, zone: 'shoulder' });
  const sleeve = side => ({ tube: 'arm', side, center: 0, xc: 0, fit: [S.capH, S.sleeve] });
  return {
    id, label, P, M, size: S, layer, zones: ['shoulder', 'chest', 'waist', 'hips', 'arm'],
    anchors: [line('L', 'l'), line('R', 'r')],
    origin: { pin: 'SNPl', dy: 1.5 },
    wrap: { front: { tube: 'torso', center: 0, xc: 0 }, back: { tube: 'torso', center: PI, xc: 0 }, sleeveL: sleeve(1), sleeveR: sleeve(-1) },
    stops: long ? [{ edge: 'SL.hem', side: 1, past: 3.5 }, { edge: 'SR.hem', side: -1, past: 3.5 }] : [],
    grips: long ? [{ edge: 'SL.hem', side: 1, len: 8, k: .3 }, { edge: 'SR.hem', side: -1, len: 8, k: .3 }] : [],
    fabric: { bend: .12, tether: [1.03, 0], follow: .35, selfDelay: 0 },
    finished: { chest: S.chest + S.ease, arm: P.lens.sleeveWidth, neck: P.lens.neckline }, // 裾まわりは入れるとき寄せて畳まれるので、下の服を測る周りに入れない
    note: long ? `胸囲 ${S.chest}+${S.ease}・袖丈 ${S.sleeve}・袖口 ${(P.lens.sleeveOpening).toFixed(1)}` : `胸囲 ${S.chest}+${S.ease}・袖ぐり ${S.armhole}`,
  };
}

/* ---------- ズボン ---------- */
function pants(b, layer) {
  const girths = { waist: b.waistLine, hip: b.hip, thigh: b.thigh, knee: b.knee, calf: b.calf, ankle: b.ankle };
  const P = draftPants({ girths }), M = meshPants(P), m = P.m, cr = P.Y.crotch;
  const piece = (hips, legSide, leg) => ({ a: { tube: 'hips', center: hips }, b: { tube: 'leg', side: legSide, center: leg }, blend: [cr - 3, cr + 6] });
  return {
    id: 'pants', label: 'ズボン', P, M, size: m, layer, zones: ['waist', 'hips', 'leg'],
    anchors: [{ type: 'ring', piece: 'band', bone: 'pelvis', y: m.waistH, front: m.frontDrop, back: m.backRise, zone: 'waist', press: true }],
    origin: { y: m.waistH },
    wrap: { frontL: piece(PI / 4, 1, 0), backL: piece(3 * PI / 4, 1, PI), backR: piece(5 * PI / 4, -1, PI), frontR: piece(-PI / 4, -1, 0) },
    fabric: { bend: .1, tether: [1.1, 1.5], follow: 0, selfDelay: 90 },
    finished: { waist: P.lens.waistFinished, waistLine: P.lens.waistFinished, hip: P.lens.hipFinished, thigh: P.lens.thighFinished, knee: P.lens.kneeFinished },
    note: `ウエスト ${P.lens.waistFinished.toFixed(0)}・ヒップ ${P.lens.hipFinished.toFixed(0)}・わたり ${P.lens.thighFinished.toFixed(0)}`,
  };
}

// 重ね着：下に着た服がその場所を覆っていれば、その枚数だけ体の周りを太く測る（布の間隔 0.8cm × 2π ≈ 5cm）
const GAP = .8; // 重ねた服の間隔（drape.js の LAYER と同じ）
const ZONE_OF = { neck: 'shoulder', chest: 'chest', arm: 'arm', waist: 'waist', waistLine: 'waist', hip: 'hips', thigh: 'leg', knee: 'leg', calf: 'leg', ankle: 'leg' };
// さらに、下の服のできあがりの周り（finished）より 0.8cm × 2π 以上大きく
export function over(b, lowers, gap = GAP) {
  const o = { ...b }, ring = 2 * PI * gap;
  for (const k in ZONE_OF) {
    if (!o[k]) continue;
    const L = lowers.filter(g => g.zones.includes(ZONE_OF[k])); if (!L.length) continue;
    o[k] = Math.max(o[k] + ring * L.length, ...L.map(g => (g.finished?.[k] || 0) + ring));
  }
  return o;
}
// 服の型の一覧。make(体の寸法, 層) → 服の仕様
export const CATALOG = {
  tee: { label: 'Tシャツ', kind: 'top', make: (b, l) => top('tee', 'Tシャツ', TEE, false, b, l) },
  shirt: { label: '長袖シャツ', kind: 'top', make: (b, l) => top('shirt', '長袖シャツ', LONG, true, b, l) },
  pants: { label: 'ズボン', kind: 'bottom', make: (b, l) => pants(b, l) },
};
export { PANTS };
