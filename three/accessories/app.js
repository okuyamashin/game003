// 付属品：靴・手袋・帽子・仮面を全身の骨格に付ける。操作盤とデモ動作は全身の骨格ページと同じ
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { CSS2DRenderer, CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { buildBody } from 'body';
import { createGear, ITEMS } from './gear.js';

const $ = id => document.getElementById(id);
const stage = $('stage');
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
const ease = t => { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); };

/* ---------- 状態 ---------- */
const ARM0 = { elev: 4, plane: 0, rot: 0, elbow: 12, pron: 0, wflex: 0, wdev: 0, grip: 25, index: 20, thumb: 30, order: 'tip' };
const DEF = {
  px: 0, py: 91.5, pz: 0, pyaw: 0, ptilt: 0, pobl: 0,
  stance: 0, width: 19, heelL: 0, heelR: 0, yawL: 7, yawR: -7,
  flex: 0, bend: 0, twist: 0, nod: 0, turn: 0, jaw: 0, shrug: 0, prot: 0,
  R: { ...ARM0 }, L: { ...ARM0 },
};
const clone = o => JSON.parse(JSON.stringify(o));
let S = clone(DEF), arm = 'R';
const PRE = { fist: [100, 100, 100, 0, 0], open: [0, 0, 0, 0, 0], shuto: [0, 0, 50, 0, -10], shotei: [30, 30, 50, -65, 0], ippon: [100, 0, 100, 0, 0] };
const ORD = { fist: 'tip', open: 'base', shuto: 'tip', shotei: 'base', ippon: 'tip' };
const hand = (k, extra = {}) => { const [grip, index, thumb, wflex, wdev] = PRE[k]; return { grip, index, thumb, wflex, wdev, order: ORD[k], ...extra }; };

/* ---------- スライダー ---------- */
const SPEC = {
  'g-legs': [
    ['py', '骨盤の高さ（股関節）', 66, 92, .5, 'cm'], ['pz', '骨盤を前後へ', -25, 25, .5, 'cm'], ['px', '骨盤を左右へ', -15, 15, .5, 'cm'],
    ['pyaw', '骨盤の向き（右 ⇄ 左）', -60, 60, 1, '°'], ['ptilt', '骨盤の前傾', -15, 15, 1, '°'], ['pobl', '骨盤の左右の傾き', -10, 10, 1, '°'],
    ['stance', '歩幅（左足が前）', -20, 80, 1, 'cm'], ['width', '足幅', 6, 50, 1, 'cm'],
    ['heelL', '左かかとを上げる', 0, 14, .5, 'cm'], ['heelR', '右かかとを上げる', 0, 14, .5, 'cm'],
    ['yawL', '左足の向き（内 ⇄ 外）', -45, 45, 1, '°', 1], ['yawR', '右足の向き（内 ⇄ 外）', -45, 45, 1, '°', -1],
  ],
  'g-spine': [
    ['flex', '後屈 ⇄ 前屈', -100, 100, 1, '%'], ['bend', '左へ倒す ⇄ 右へ倒す', -100, 100, 1, '%'], ['twist', '右へひねる ⇄ 左へひねる', -100, 100, 1, '%'],
    ['nod', '上を向く ⇄ うなずく', -45, 35, 1, '°'], ['turn', '右を向く ⇄ 左を向く', -80, 80, 1, '°'], ['jaw', '口を開く', 0, 30, 1, '°'],
  ],
  'g-arm': [
    ['A.elev', '腕を上げる', -40, 180, 1, '°'], ['A.plane', '腕の向き（後ろ −90 / 横 0 / 前 90）', -90, 120, 1, '°'], ['A.rot', '上腕のひねり（外 ⇄ 内）', -60, 80, 1, '°'],
    ['A.elbow', '肘を曲げる', 0, 145, 1, '°'], ['A.pron', '前腕を返す（手のひら上 ⇄ 下）', -90, 85, 1, '°'],
  ],
  'g-hand': [
    ['A.grip', '握り（中指・薬指・小指）', 0, 100, 1, '%'], ['A.index', '人差し指', 0, 100, 1, '%'], ['A.thumb', '親指（開く ⇄ そろえる ⇄ 巻く）', 0, 100, 1, '%'],
    ['A.wflex', '手首（反らす ⇄ 曲げる）', -70, 80, 1, '°'], ['A.wdev', '手首（小指側 ⇄ 親指側）', -35, 20, 1, '°'],
  ],
  'g-shoulder': [['shrug', '下げる ⇄ すくめる', -8, 22, 1, '°'], ['prot', '胸を張る ⇄ 肩を前へ', -12, 20, 1, '°']],
};
const sliders = [];
const getK = k => k.startsWith('A.') ? S[arm][k.slice(2)] : S[k];
const setK = (k, v) => { if (k.startsWith('A.')) S[arm][k.slice(2)] = v; else S[k] = v; };
for (const g in SPEC) for (const [k, label, min, max, step, unit, sgn] of SPEC[g]) {
  const id = 's_' + k.replace('.', '_'), d = document.createElement('div'); d.className = 'ctl';
  d.innerHTML = `<label for="${id}">${label}</label><output id="${id}O"></output><input type="range" id="${id}" min="${min}" max="${max}" step="${step}">`;
  $(g).appendChild(d);
  const inp = d.querySelector('input'), out = d.querySelector('output'), f = sgn || 1;
  inp.addEventListener('input', () => { stop(); setK(k, +inp.value * f); dirty = true; });
  sliders.push({ k, inp, out, unit, f });
}
const syncUI = () => {
  for (const s of sliders) { const v = getK(s.k) * s.f; s.inp.value = v; s.out.textContent = (Math.round(v * 10) / 10) + s.unit; }
  document.querySelector(`input[name=ord][value=${S[arm].order}]`).checked = true;
};
document.querySelectorAll('input[name=arm]').forEach(r => r.onchange = () => { arm = r.value; syncUI(); });
document.querySelectorAll('input[name=ord]').forEach(r => r.onchange = () => { S[arm].order = r.value; dirty = true; });
document.querySelectorAll('#presets button').forEach(b => b.onclick = () => { stop(); Object.assign(S[arm], hand(b.dataset.p)); dirty = true; });

/* ---------- Three.js ---------- */
let G, cam, ctl, renderer, labR, scene, gear, dirty = true;
try {
  renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  stage.prepend(renderer.domElement);
  labR = new CSS2DRenderer(); labR.domElement.style.cssText = 'position:absolute;inset:0;pointer-events:none';
  stage.appendChild(labR.domElement);
  scene = new THREE.Scene();
  cam = new THREE.PerspectiveCamera(32, 1, 1, 3000);
  ctl = new OrbitControls(cam, renderer.domElement); ctl.enableDamping = true;
  scene.add(new THREE.HemisphereLight(0xffffff, 0x8c8577, 1.6));
  const sun = new THREE.DirectionalLight(0xffffff, 1.7); sun.position.set(80, 260, 160); scene.add(sun);
  const back = new THREE.DirectionalLight(0xffffff, .9); back.position.set(-100, 180, -200); scene.add(back);
  G = buildBody(); scene.add(G.root);
  gear = createGear(G);
} catch (e) { $('load').textContent = '3Dを表示できませんでした：' + e.message; throw e; }

let grid;
function theme() {
  scene.background = new THREE.Color(getComputedStyle(document.body).backgroundColor);
  if (grid) scene.remove(grid);
  const gc = new THREE.Color(getComputedStyle($('load')).color);
  grid = new THREE.GridHelper(200, 40, gc, gc); grid.material.transparent = true; grid.material.opacity = .35; scene.add(grid);
}
theme();
new MutationObserver(theme).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', theme);
$('load').style.opacity = 0;

/* ---------- 付属品 ---------- */
const OUTFIT0 = { shoes: 'tabi', gloves: 'open', hat: 'hachimaki', mask: 'domino', hair: true };
const SLOT_NAME = { shoes: '靴', gloves: '手袋', hat: '帽子', mask: '仮面' };
for (const slot in ITEMS) {
  const box = document.createElement('div'); box.className = 'slot';
  box.innerHTML = `<div class="slotname">${SLOT_NAME[slot]}</div><div class="seg" role="radiogroup" aria-label="${SLOT_NAME[slot]}">` +
    Object.entries(ITEMS[slot]).map(([k, l]) => `<label><input type="radio" name="g_${slot}" value="${k}">${l}</label>`).join('') + '</div>';
  $('g-gear').appendChild(box);
  box.querySelectorAll('input').forEach(r => r.onchange = () => { gear.set(slot, r.value); dirty = true; });
}
$('hair').onchange = e => { gear.set('hair', e.target.checked); dirty = true; };
function outfit(o) {
  gear.set('hair', o.hair); $('hair').checked = o.hair;
  for (const slot in ITEMS) { gear.set(slot, o[slot]); document.querySelector(`input[name=g_${slot}][value=${o[slot]}]`).checked = true; }
  dirty = true;
}
document.querySelectorAll('#outfits button').forEach(b => b.onclick = () => outfit(JSON.parse(b.dataset.o)));
{ const inp = $('flesh'), out = $('fleshO'); let tm = 0;
  const show = () => out.textContent = (+inp.value).toFixed(1) + 'cm';
  inp.oninput = () => { show(); clearTimeout(tm); tm = setTimeout(() => { gear.setFlesh(+inp.value); dirty = true; }, 60); }; show(); }
outfit(OUTFIT0);

/* 名前 */
const labels = [], v3 = (x, y, z) => new THREE.Vector3(x, y, z);
const tag = (text, cls, obj, pos) => { const d = document.createElement('div'); d.className = 'lab ' + (cls || ''); d.textContent = text; const o = new CSS2DObject(d); o.position.copy(pos); obj.add(o); labels.push(o); return o; };
tag('頭蓋', '', G.skull, v3(-9, 12, -6));
tag('下顎骨', '', G.mand, v3(5, -9, 4));
tag('胸鎖乳突筋', '', G.V.C4, v3(-7, 0, 5));
tag('鎖骨', 'c', G.sternum, v3(-9, 9, 10));
tag('肩甲骨', 's', G.side[1].S, v3(8.5, -12, -3));
tag('上腕骨', '', G.side[-1].hum, v3(-3, -16, 0));
tag('尺骨', '', G.side[-1].elbow, v3(3, -12, -1));
tag('橈骨', '', G.side[-1].rad, v3(-2.5, -12, 1));
tag('骨盤', '', G.pelvis, v3(-13, 1, 4));
tag('大腿骨', '', G.legs[-1].femur, v3(-4, -22, 0));
tag('膝蓋骨', 'c', G.legs[1].patella, v3(3, 0, 1));
tag('脛骨', '', G.legs[1].tibia, v3(-1, -18, 2));
tag('腓骨', '', G.legs[-1].tibia, v3(-4, -26, -1));
tag('母趾球', 's', G.legs[1].rear, v3(-2.6, -8.5, 14));
const ridgeTags = [
  tag('後頸点', 'r', G.pins.BNP, v3(0, 2.4, -1)), tag('頸側点', 'r', G.pins.SNPl, v3(2, 2.4, 0)), tag('前頸点', 'r', G.pins.FNP, v3(0, -2.6, 1)),
  tag('肩先点', 'r', G.pins.SPl, v3(3, 2.4, 0)), tag('腰の輪（腸骨稜）', 'r', G.pelvis, v3(16, 9, -1)), tag('袖山', 'r', G.side[-1].S, v3(-4, -10, 5)),
  tag('拳頭', 'r', G.side[-1].H.strike.kento, v3(0, -1.5, 0)),
];

/* 視点 */
const VIEWS = { face: null, frontq: [[170, 140, 290], [0, 92, 0]], front: [[0, 110, 380], [0, 90, 0]], side: [[380, 110, 0], [0, 90, 0]], back: [[0, 120, -380], [0, 90, 0]], top: [[0, 420, 40], [0, 80, 0]], hand: null, feet: [[90, 60, 110], [0, 8, 5]] };
let fly = null, curView = 'frontq';
function view(k, snap) {
  curView = k;
  let [p, t] = VIEWS[k] || [];
  if (k === 'face') { const w = G.skull.localToWorld(v3(0, 0, 4)), f = G.skull.localToWorld(v3(22, 8, 70)); t = [w.x, w.y, w.z]; p = [f.x, f.y, f.z]; }
  if (k === 'hand') { const w = G.side[-1].hand.localToWorld(v3(0, -6, 0)); t = [w.x, w.y, w.z]; p = [w.x - 30, w.y + 14, w.z + 40]; }
  const P = v3(...p), T = v3(...t);
  if (snap) { cam.position.copy(P); ctl.target.copy(T); } else fly = { p0: cam.position.clone(), t0: ctl.target.clone(), p1: P, t1: T, u: 0 };
  document.querySelectorAll('.views button').forEach(b => b.setAttribute('aria-pressed', b.dataset.v === k));
}
document.querySelectorAll('.views button').forEach(b => b.onclick = () => view(b.dataset.v));
view('frontq', true);

/* 表示切替 */
const showRidge = () => { const on = $('showRidge').checked; G.ridgeMeshes().forEach(m => m.visible = on); ridgeTags.forEach(t => t.visible = on && $('showLab').checked); gear.setMarkers(on); };
$('showRidge').onchange = showRidge;
$('showContact').onchange = e => { G.setContact(e.target.checked); dirty = true; };
$('showScm').onchange = e => G.scm.forEach(m => m.m.visible = e.target.checked);
$('showLab').onchange = e => labels.forEach(l => l.visible = e.target.checked && (!ridgeTags.includes(l) || $('showRidge').checked));
document.querySelectorAll('input[name=plate]').forEach(r => r.onchange = () => G.setPlate(r.value));
$('reset').onclick = () => { stop(); S = clone(DEF); dirty = true; };

/* ---------- 動き ---------- */
const TAU = Math.PI * 2, sin = Math.sin;
// 頭がまっすぐ前を向くように首の回旋で打ち消す
const faceFwd = s => { s.turn = clamp(-s.pyaw - s.twist / 100 * 110, -80, 80); return s; };
const mixArm = (a, b, t) => { const o = { ...a }; for (const k in b) if (typeof b[k] === 'number') o[k] = lerp(a[k], b[k], t); o.order = t < .5 ? a.order : b.order; return o; };
const KAMAE = () => ({
  ...clone(DEF), py: 83, pz: -1, pyaw: -26, stance: 56, width: 24, heelL: 2.5, heelR: 8, yawL: -4, yawR: -38, flex: 14, twist: 34, nod: 6, shrug: 6, prot: 4,
  L: { ...ARM0, elev: 62, plane: 104, rot: 0, elbow: 82, pron: 25, ...hand('fist') },
  R: { ...ARM0, elev: 38, plane: 118, rot: 5, elbow: 126, pron: 20, ...hand('fist') },
});
const ANIM = {
  stand: t => { const s = clone(DEF); s.py += .3 * sin(t * TAU / 4); s.flex = 2 * sin(t * TAU / 4); return s; },
  kamae: t => { const s = faceFwd(KAMAE()); const b = sin(t * TAU / .9); s.py += 1.4 * b; s.heelR += .8 * b; s.heelL += .6 * b; s.R.elbow += 3 * b; return s; },
  tsuki: t => {
    const s = KAMAE(), c = (t % 2.4) / 2.4;
    const u = c < .15 ? 0 : c < .38 ? ease((c - .15) / .23) : c < .6 ? 1 : c < .92 ? 1 - ease((c - .6) / .32) : 0;   // 突き 0→1→0
    const tw = clamp((u - .6) / .4, 0, 1);                                                                          // 最後の 40% で前腕を返す
    s.pyaw = lerp(-26, 6, u); s.twist = lerp(34, 4, u); s.pz = lerp(-1, 5, u); s.py = lerp(83, 82, u);
    s.heelR = lerp(8, 11, u); s.yawR = lerp(-38, -8, u); s.flex = lerp(14, 10, u); s.prot = lerp(4, 10, u);
    s.R = { ...s.R, elev: lerp(38, 86, u), plane: lerp(118, 112, u), rot: lerp(5, 0, u), elbow: lerp(126, 0, ease(u * 1.1)), pron: lerp(20, 80, tw) };
    s.L = { ...s.L, elev: lerp(62, -18, u), plane: lerp(104, 92, u), elbow: lerp(82, 118, u), pron: lerp(25, -85, u) };
    return faceFwd(s);
  },
  ippon: t => {
    const s = KAMAE(), c = (t % 2) / 2, u = c < .2 ? 0 : c < .4 ? ease((c - .2) / .2) : c < .6 ? 1 : c < .9 ? 1 - ease((c - .6) / .3) : 0;
    s.L = { ...s.L, ...hand('ippon'), elev: lerp(62, 88, u), plane: lerp(104, 98, u), elbow: lerp(82, 0, u), pron: lerp(25, 75, clamp((u - .6) / .4, 0, 1)) };
    s.pyaw = lerp(-26, -36, u); s.pz = lerp(-1, 4, u); s.heelL = lerp(2.5, 1, u); s.twist = lerp(34, 40, u);
    return faceFwd(s);
  },
  duck: t => {
    const s = faceFwd(KAMAE()), c = t * TAU / 2.6, d = Math.max(0, sin(c * 2)) ** 1.5, w = sin(c);
    s.py = 83 - 13 * d; s.flex = 14 + 26 * d; s.bend = 35 * w * d; s.px = 6 * w * d; s.pobl = -4 * w * d; s.nod = 6 - 12 * d;
    s.heelL += 2 * d; s.heelR += 1 * d;
    return s;
  },
  head: t => { const s = clone(DEF); s.turn = 75 * sin(t * TAU / 5); s.nod = 28 * sin(t * TAU / 3.3 + 1); s.jaw = 15 + 15 * sin(t * TAU / 1.7); return s; },
  hands: t => {
    const s = clone(DEF), order = ['fist', 'open', 'shuto', 'shotei', 'ippon'], T = 1.8, i = Math.floor(t / T) % 5, u = ease(((t / T) % 1) / .45);
    const a = hand(order[i]), b = hand(order[(i + 1) % 5]), h = mixArm(a, b, u);
    for (const k of ['R', 'L']) s[k] = { ...s[k], elev: 70, plane: 90, elbow: 55, pron: k === 'R' ? 0 : 60, ...h };
    $('handName').textContent = ['拳', '開手', '手刀', '掌底', '一指'][u > .5 ? (i + 1) % 5 : i];
    return s;
  },
};
const handName = document.createElement('span'); handName.innerHTML = '手の形 <b id="handName"></b>'; handName.hidden = true; document.querySelector('.read').appendChild(handName);
let anim = '', t0 = 0;
function stop() { anim = ''; handName.hidden = true; document.querySelectorAll('#anims button').forEach(b => b.setAttribute('aria-pressed', 'false')); }
document.querySelectorAll('#anims button').forEach(b => b.onclick = () => {
  stop(); if (!b.dataset.a) return;
  anim = b.dataset.a; t0 = performance.now(); b.setAttribute('aria-pressed', 'true'); handName.hidden = anim !== 'hands';
  if (anim === 'hands') setTimeout(() => view('hand'), 80); else if (curView === 'hand') view('frontq');
});

/* ---------- 描画 ---------- */
function resize() {
  const w = stage.clientWidth, h = stage.clientHeight;
  renderer.setSize(w, h, false); labR.setSize(w, h); cam.aspect = w / h; cam.updateProjectionMatrix();
}
new ResizeObserver(resize).observe(stage); resize();

const params = () => {
  const P = { ...S, flex: S.flex / 100, bend: S.bend / 100, twist: S.twist / 100, lumb: -S.ptilt };
  for (const k of ['R', 'L']) P[k] = { ...S[k], grip: S[k].grip / 100, index: S[k].index / 100, thumb: S[k].thumb / 100 };
  P.footL = { x: S.width / 2, z: 13.8 + S.stance / 2, yaw: S.yawL, heel: S.heelL };
  P.footR = { x: -S.width / 2, z: 13.8 - S.stance / 2, yaw: S.yawR, heel: S.heelR };
  return P;
};
const deg = v => Math.round(v) + '°';
function frame(now) {
  if (anim) { S = ANIM[anim](Math.max(0, now - t0) / 1000); dirty = true; }
  if (fly) { fly.u = Math.min(1, fly.u + .05); const e = ease(fly.u); cam.position.lerpVectors(fly.p0, fly.p1, e); ctl.target.lerpVectors(fly.t0, fly.t1, e); if (fly.u >= 1) fly = null; }
  if (dirty) {
    G.root.position.y = 0;                                   // 骨格は床基準で解き、そのあと靴底のぶん持ち上げる
    const info = G.pose(params()); const lift = gear.update(); syncUI();
    $('lift').textContent = lift ? '+' + lift.toFixed(1) + 'cm' : 'なし';
    const L = info.legs;
    $('kL').textContent = deg(L[1].flex); $('kR').textContent = deg(L[-1].flex);
    $('hL').textContent = L[1].heel.toFixed(1) + 'cm'; $('hR').textContent = L[-1].heel.toFixed(1) + 'cm';
    const p = S.R.pron; $('pR').textContent = (p > 30 ? '手のひらが下' : p < -30 ? '手のひらが上' : '親指が上') + '（' + deg(p) + '）';
    $('reach').hidden = L[1].reach && L[-1].reach;
    dirty = false;
  }
  ctl.update(); renderer.render(scene, cam); labR.render(scene, cam);
  requestAnimationFrame(frame);
}
showRidge();
$('showLab').dispatchEvent(new Event('change'));
G.setContact(false);
if (!matchMedia('(prefers-reduced-motion: reduce)').matches) $('anims').querySelector('[data-a=kamae]').click();
requestAnimationFrame(frame);
