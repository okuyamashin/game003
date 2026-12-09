// 頭：仮面と頭カバー。全身の骨格（../fullbody/body.js）の頭蓋と下顎に二つの殻を付け、表情を差し替える
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { buildBody } from 'body';
import { createHead, UPPER, LOWER, COVERS } from './headshell.js';

const $ = id => document.getElementById(id);
const stage = $('stage');
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
const ease = t => { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); };

/* ---------- 姿勢（全身の骨格ページと同じ値） ---------- */
const ARM0 = { elev: 4, plane: 0, rot: 0, elbow: 12, pron: 0, wflex: 0, wdev: 0, grip: 25, index: 20, thumb: 30, order: 'tip' };
const DEF = {
  px: 0, py: 91.5, pz: 0, pyaw: 0, ptilt: 0, pobl: 0,
  stance: 0, width: 19, heelL: 0, heelR: 0, yawL: 7, yawR: -7,
  flex: 0, bend: 0, twist: 0, nod: 0, turn: 0, jaw: 0, shrug: 0, prot: 0,
  R: { ...ARM0 }, L: { ...ARM0 },
};
let S = JSON.parse(JSON.stringify(DEF));
const params = () => {
  const P = { ...S, flex: S.flex / 100, bend: S.bend / 100, twist: S.twist / 100, lumb: -S.ptilt };
  for (const k of ['R', 'L']) P[k] = { ...S[k], grip: S[k].grip / 100, index: S[k].index / 100, thumb: S[k].thumb / 100 };
  P.footL = { x: S.width / 2, z: 13.8 + S.stance / 2, yaw: S.yawL, heel: S.heelL };
  P.footR = { x: -S.width / 2, z: 13.8 - S.stance / 2, yaw: S.yawR, heel: S.heelR };
  return P;
};

/* ---------- Three.js ---------- */
let G, H, cam, ctl, renderer, scene, dirty = true;
try {
  renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  stage.prepend(renderer.domElement);
  scene = new THREE.Scene();
  cam = new THREE.PerspectiveCamera(30, 1, 1, 3000);
  ctl = new OrbitControls(cam, renderer.domElement); ctl.enableDamping = true;
  scene.add(new THREE.HemisphereLight(0xffffff, 0x8c8577, 1.5));
  const sun = new THREE.DirectionalLight(0xffffff, 1.6); sun.position.set(80, 260, 220); scene.add(sun);
  const back = new THREE.DirectionalLight(0xffffff, .8); back.position.set(-100, 180, -200); scene.add(back);
  G = buildBody(); scene.add(G.root);
  G.ridgeMeshes().forEach(m => m.visible = false);
  G.setContact(false);
  H = createHead(G);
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

/* ---------- 操作盤 ---------- */
const seg = (box, name, items, cur, fn) => {
  $(box).innerHTML = Object.entries(items).map(([k, l]) => `<label><input type="radio" name="${name}" value="${k}"${k === cur ? ' checked' : ''}>${typeof l === 'string' ? l : l.label}</label>`).join('');
  $(box).querySelectorAll('input').forEach(r => r.onchange = () => { fn(r.value); dirty = true; });
};
const setRadio = (name, v) => { const r = document.querySelector(`input[name=${name}][value="${v}"]`); if (r) r.checked = true; };
let jawCur = 0;
const setUpper = k => { H.setUpper(k); setRadio('up', k); $('rU').textContent = UPPER[k]; dirty = true; };
const setLower = k => { H.setLower(k); setRadio('lo', k); $('rL').textContent = LOWER[k].label; dirty = true; };
seg('upper', 'up', UPPER, 'normal', k => { stop(); setUpper(k); });
seg('lower', 'lo', LOWER, 'close', k => { stop(); setLower(k); });
seg('cover', 'cv', COVERS, 'short', k => { H.setCover(k); });
document.querySelectorAll('#presets button').forEach(b => b.onclick = () => { stop(); const [u, l] = b.dataset.p.split(','); setUpper(u); setLower(l); });
const slider = (id, fmt, fn) => { const i = $(id), o = $(id + 'O'); const f = () => { o.textContent = fmt(+i.value); fn(+i.value); dirty = true; }; i.oninput = f; f(); return i; };
slider('blink', v => v + '%', v => H.setBlink(v / 100));
slider('explode', v => v ? v + '%' : 'なし', v => H.setExplode(v / 100));
$('seam').onchange = e => { H.setSeam(e.target.checked); dirty = true; };
$('split').onchange = e => { H.setSplit(e.target.checked); dirty = true; };
const NECK = [['nod', '上を向く ⇄ うなずく', -45, 35], ['turn', '右を向く ⇄ 左を向く', -80, 80]];
const neckIn = {};
for (const [k, label, min, max] of NECK) {
  const d = document.createElement('div'); d.className = 'ctl';
  d.innerHTML = `<label for="n_${k}">${label}</label><output id="n_${k}O"></output><input type="range" id="n_${k}" min="${min}" max="${max}" step="1" value="0">`;
  $('g-neck').appendChild(d); const i = d.querySelector('input'); neckIn[k] = i;
  i.oninput = () => { stop(); S[k] = +i.value; dirty = true; };
}
setUpper('normal'); setLower('close');

/* ---------- 視点 ---------- */
const v3 = (x, y, z) => new THREE.Vector3(x, y, z);
let fly = null;
function view(k, snap) {
  G.root.updateMatrixWorld(true);
  const w = G.skull.localToWorld(v3(0, -1, 2)), at = (x, y, z) => G.skull.localToWorld(v3(x, y, z));
  const P = { face: at(0, 2, 78), faceq: at(48, 14, 62), side: at(80, 4, 4), back: at(-30, 18, -72) }[k];
  const T = k === 'full' ? v3(0, 95, 0) : w, Pp = k === 'full' ? v3(120, 140, 330) : P;
  if (snap) { cam.position.copy(Pp); ctl.target.copy(T); } else fly = { p0: cam.position.clone(), t0: ctl.target.clone(), p1: Pp, t1: T, u: 0 };
  document.querySelectorAll('.views button').forEach(b => b.setAttribute('aria-pressed', b.dataset.v === k));
}
document.querySelectorAll('.views button').forEach(b => b.onclick = () => view(b.dataset.v));

/* ---------- 動き ---------- */
// 「こんにちは」：こ(お) ん(閉) に(い) ち(い) は(あ)、そのあと休む
const TALK = [['o', .2], ['close', .14], ['i', .16], ['i', .16], ['a', .26], ['close', .7]];
const TALK_T = TALK.reduce((s, x) => s + x[1], 0);
function talkAt(t) { let u = t % TALK_T; for (const [k, d] of TALK) { if (u < d) return k; u -= d; } return 'close'; }
const blinkAt = t => { const u = t % 3.1; return u < .22 ? Math.sin(Math.PI * u / .22) : 0; };
let anim = '', t0 = 0;
function stop() { anim = ''; document.querySelectorAll('#anims button').forEach(b => b.setAttribute('aria-pressed', 'false')); }
document.querySelectorAll('#anims button').forEach(b => b.onclick = () => {
  stop(); if (!b.dataset.a) return;
  anim = b.dataset.a; t0 = performance.now(); b.setAttribute('aria-pressed', 'true');
});
function runAnim(t) {
  if (anim === 'talk' || anim === 'look') { const k = talkAt(t); if (k !== H.state.lower) setLower(k); H.setBlink(blinkAt(t + .7)); }
  if (anim === 'blinkA') H.setBlink(blinkAt(t));
  if (anim === 'look') { S.turn = 55 * Math.sin(t * Math.PI * 2 / 6); S.nod = 10 * Math.sin(t * Math.PI * 2 / 4.3); }
}

/* ---------- 描画 ---------- */
function resize() { const w = stage.clientWidth, h = stage.clientHeight; renderer.setSize(w, h, false); cam.aspect = w / h; cam.updateProjectionMatrix(); }
new ResizeObserver(resize).observe(stage); resize();
let last = performance.now();
function frame(now) {
  const dt = Math.min(.05, (now - last) / 1000); last = now;
  if (anim) { runAnim((now - t0) / 1000); dirty = true; }
  // 口の形を差し替えると、下顎の骨はその角度へ素早く動く
  const jt = H.jawTarget(); if (Math.abs(jt - jawCur) > .01) { jawCur += (jt - jawCur) * (1 - Math.exp(-dt * 28)); if (Math.abs(jt - jawCur) < .05) jawCur = jt; dirty = true; }
  if (fly) { fly.u = Math.min(1, fly.u + .06); const e = ease(fly.u); cam.position.lerpVectors(fly.p0, fly.p1, e); ctl.target.lerpVectors(fly.t0, fly.t1, e); if (fly.u >= 1) fly = null; }
  if (dirty) {
    S.jaw = jawCur;
    G.pose(params()); H.update();
    for (const k in neckIn) { neckIn[k].value = S[k]; $('n_' + k + 'O').textContent = Math.round(S[k]) + '°'; }
    $('rJ').textContent = jawCur.toFixed(0) + '°'; $('rS').textContent = H.seamShift.toFixed(2) + 'cm'; $('rR').textContent = H.ringShift.toFixed(1) + 'cm';
    dirty = false;
  }
  ctl.update(); renderer.render(scene, cam);
  requestAnimationFrame(frame);
}
G.pose(params()); view('faceq', true);
requestAnimationFrame(frame);
