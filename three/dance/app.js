// ダンス：骨格（body.js）＋肉のパーツ（flesh.js）＋一つの布の計算（wardrobe）＋頭の仮面とカバー（headshell.js）＋靴と手袋（gear.js）。
// 振り付けは moves.js（拍を時計にした姿勢の関数）。布は1コマ 1/60 秒ずつ進め、その間の姿勢は拍の時計から直接計算する。
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { buildBody } from 'body';
import { createFlesh, PRESETS } from '../flesh/flesh.js';
import { B0, bodyParams } from '../shirt/wear.js';
import { createBodyCollider } from '../wardrobe/collider.js';
import { createWardrobe, SEW_POSE } from '../wardrobe/drape.js';
import { createSim } from '../wardrobe/sim.js';
import { calcUI } from '../wardrobe/calc-ui.js';
import { CATALOG, over } from '../wardrobe/garments.js';
import { createHead, COVERS } from '../head/headshell.js';
import { createGear, ITEMS } from '../accessories/gear.js';
import { MOVES, ORDER, REST, choreo, mix, setStyle } from './moves.js';

const $ = id => document.getElementById(id);
const Q = new URLSearchParams(location.search);
const probe = document.createElement('i'); probe.hidden = true; document.body.appendChild(probe);
const css = v => { probe.style.color = `var(${v})`; return getComputedStyle(probe).color; };
const COLOR = { pants: '--c3', tee: '--c1', shirt: '--c2' };
const ease = t => { t = Math.max(0, Math.min(1, t)); return t * t * (3 - 2 * t); };

/* ---------- 3D ---------- */
const stage = $('stage');
const renderer = new THREE.WebGLRenderer({ antialias: true }); renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
stage.prepend(renderer.domElement);
const scene = new THREE.Scene(), cam = new THREE.PerspectiveCamera(32, 1, 1, 3000);
const ctl = new OrbitControls(cam, renderer.domElement); ctl.enableDamping = true;
scene.add(new THREE.HemisphereLight(0xffffff, 0x8c8577, 1.4));
const sun = new THREE.DirectionalLight(0xffffff, 1.9); sun.position.set(80, 260, 160); scene.add(sun);
const bk = new THREE.DirectionalLight(0xffffff, .8); bk.position.set(-100, 180, -200); scene.add(bk);
const G = buildBody(); scene.add(G.root);
let sex = Q.has('sex') ? +Q.get('sex') / 100 : Q.get('preset') === 'female' ? 1 : 0;
G.setSex(sex); setStyle(sex);
G.ridgeMeshes().forEach(m => m.visible = false);
G.setContact(false);
const boneMeshes = []; G.root.traverse(o => { if (o.isMesh || o.isLine) boneMeshes.push(o); });
const showBones = v => boneMeshes.forEach(m => m.visible = v);
showBones(false);
const H = createHead(G); H.setSeam(false); H.setSplit(false); H.setUpper('smile'); H.setLower('smile');
const gear = createGear(G); gear.setMarkers(false);
const pose = P => { G.pose(P); G.root.updateMatrixWorld(true); };
pose(REST);
const F = createFlesh(THREE, G); scene.add(F.group);
const clothG = new THREE.Group(); scene.add(clothG);
let grid;

const fleshMat = () => clearMat(new THREE.MeshStandardMaterial({ color: new THREE.Color(css('--clay')), roughness: .62, metalness: 0 }));
function clearMat(m) { const c = +$('clear').value / 100; m.transparent = c > 0; m.opacity = 1 - c; m.depthWrite = c < .3; m.needsUpdate = true; return m; }
$('clear').addEventListener('input', () => { $('clearO').textContent = $('clear').value + '%'; for (const k in F.mats) clearMat(F.mats[k]); });
$('clearO').textContent = $('clear').value + '%';
const clothColor = id => new THREE.Color(css(COLOR[id] || '--c1')).lerp(new THREE.Color(1, 1, 1), .3);
function theme() {
  scene.background = new THREE.Color(getComputedStyle(document.body).backgroundColor);
  if (grid) scene.remove(grid);
  const gc = new THREE.Color(css('--line')); grid = new THREE.GridHelper(300, 60, gc, gc); scene.add(grid);
  F.setMaterial(fleshMat);
  for (const m of clothG.children) m.material.color = clothColor(m.userData.id);
}

/* ---------- 体型 ---------- */
let preset = PRESETS[Q.get('preset')] ? Q.get('preset') : 'muscle';
for (const k in PRESETS) if (k !== 'none') {
  const b = document.createElement('button'); b.textContent = PRESETS[k].label; b.dataset.p = k;
  b.onclick = () => { preset = k; applySex(k === 'female' ? 1 : 0); applyPreset(); dress(); }; $('presets').appendChild(b);
}
const STYLE = setStyle, POSE0 = () => pose(REST);

/* ---------- 骨格の男女（0＝男、1＝女） ---------- */
function syncSex() { const v = Math.round(sex * 100); $('sex').value = v; $('sexO').textContent = v === 0 ? '男' : v === 100 ? '女' : `男 ${100 - v} : 女 ${v}`; }
function applySex(v) { sex = Math.max(0, Math.min(1, v)); G.setSex(sex); STYLE(sex); POSE0(); F.rebind(); syncSex(); }
$('sex').addEventListener('input', () => { $('sexO').textContent = $('sex').value + '%'; });
$('sex').addEventListener('change', () => { applySex(+$('sex').value / 100); dress(); });
syncSex();
function applyPreset() {
  pose(REST); for (const s of ['torso', 'upperArm', 'forearm', 'thigh', 'shin']) F.set(s, PRESETS[preset][s]); F.update();
  document.querySelectorAll('#presets button').forEach(b => b.setAttribute('aria-pressed', b.dataset.p === preset));
}
// 体を測る（立ち姿）：着せ替えのページと同じ測り方
const NA = 48;
function girth(r) { let L = 0; for (let k = 0; k < NA; k++) { const a = 2 * Math.PI * k / NA, b = 2 * Math.PI * (k + 1) / NA; L += Math.hypot(r.R[k] * Math.sin(a) - r.R[(k + 1) % NA] * Math.sin(b), r.R[k] * Math.cos(a) - r.R[(k + 1) % NA] * Math.cos(b)); } return L; }
function measure() {
  const m = F.measure(), T = F.parts.torso?.[0], sh = F.parts.shin?.[0];
  const at = (rs, y) => girth(rs.reduce((a, r) => Math.abs(r.C.y - y) < Math.abs(a.C.y - y) ? r : a));
  if (T) { m.waistLine = at(T.rings, 103); m.neck = at(T.rings, 145.5); }
  if (sh) { m.knee = at(sh.rings, 48); m.calf = Math.max(...sh.rings.map(girth)); m.ankle = at(sh.rings, 12); }
  for (const k in m) if (!Number.isFinite(m[k])) delete m[k];
  return m;
}

/* ---------- 頭・靴・手袋 ---------- */
const radios = (box, name, items, cur, fn) => {
  $(box).innerHTML = Object.entries(items).map(([k, l]) => `<label class="chk"><input type="radio" name="${name}" value="${k}"${k === cur ? ' checked' : ''}>${l}</label>`).join('');
  $(box).querySelectorAll('input').forEach(r => r.onchange = () => fn(r.value));
};
radios('cover', 'cv', COVERS, 'short', k => H.setCover(k));
// 顔の仮面と頭カバーを、それぞれ付けたり外したりする。外すときは頭から離れていってから消え、付けるときは離れた位置から戻る。
// どちらかを外すと、下の頭蓋骨（と下顎）が見える。
const ridges = new Set(G.ridgeMeshes());
const headBones = boneMeshes.filter(m => { if (ridges.has(m)) return false; for (let o = m; o; o = o.parent) if (o === G.skull || o === G.mand) return true; return false; });
const part = { mask: { on: true, u: 0 }, cover: { on: true, u: 0 } };
function syncHeadBones() { const bare = !part.mask.on || !part.cover.on || part.mask.u > 0 || part.cover.u > 0; headBones.forEach(m => m.visible = bare || $('showBone').checked); }
for (const k of ['mask', 'cover']) {
  const c = $('part_' + k); c.checked = !Q.has('no' + k); part[k].on = c.checked; part[k].u = c.checked ? 0 : 1; H.setPart(k, c.checked); H.setPartOffset(k, part[k].u);
  c.onchange = () => { part[k].on = c.checked; if (c.checked) H.setPart(k, true); syncHeadBones(); };
}
function animParts(dt) {
  for (const k in part) {
    const P = part[k], to = P.on ? 0 : 1; if (P.u === to) continue;
    P.u = to > P.u ? Math.min(1, P.u + dt / .4) : Math.max(0, P.u - dt / .4);
    H.setPartOffset(k, P.u * P.u * (3 - 2 * P.u) * 1.6);
    if (P.u === 1 && !P.on) H.setPart(k, false);
    syncHeadBones();
  }
}
syncHeadBones();
radios('shoes', 'sh', ITEMS.shoes, 'sneaker', k => { gear.set('shoes', k); gear.update(); dress(); });
radios('gloves', 'gl', ITEMS.gloves, 'glove', k => { gear.set('gloves', k); });
gear.set('shoes', 'sneaker'); gear.set('gloves', 'glove');

/* ---------- 服を選ぶ ---------- */
const worn = new Set((Q.get('wear') || 'pants,tee').split(',').filter(k => CATALOG[k]));
for (const k in CATALOG) {
  const l = document.createElement('label'); l.className = 'chk';
  l.innerHTML = `<input type="checkbox" data-g="${k}"><i class="sw" style="background:var(${COLOR[k]})"></i>${CATALOG[k].label}`;
  const c = l.querySelector('input'); c.checked = worn.has(k);
  c.onchange = () => { c.checked ? worn.add(k) : worn.delete(k); dress(); };
  $('clothes').appendChild(l);
}
$('tuck').checked = Q.has('tuck');
$('tuck').onchange = () => dress();
const rank = id => ($('tuck').checked ? { tee: 1, shirt: 2, pants: 3 } : { pants: 1, tee: 2, shirt: 3 })[id];

let W = null, pre = 0, sim = null, settled = false;
const calc = calcUI(() => sim, () => { msAvg = 0; });
const PRE = 300;
function dress() {
  for (const o of [...clothG.children]) { clothG.remove(o); o.geometry.dispose(); }
  const ids = [...worn].sort((a, b) => rank(a) - rank(b));
  $('orderN').textContent = ids.length ? '下から ' + ids.map(k => CATALOG[k].label).join(' → ') : '何も着ていません';
  beat = 0; started = false; lastBeat = -1;
  if (sim) { sim.destroy(); sim = null; }
  if (!ids.length) { W = null; pre = PRE; settled = true; return; }
  pose(REST); gear.update(); F.update();
  const b = measure(), specs = [];
  for (const id of ids) specs.push(CATALOG[id].make(over(b, specs), rank(id)));
  const body = createBodyCollider(THREE, G, F);
  W = createWardrobe(THREE, G, body);
  W.dress(specs);
  pose(bodyParams({ ...B0, ...SEW_POSE })); W.initShape();
  for (const g of W.list) {
    const mat = new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, roughness: .85, metalness: 0, color: clothColor(g.id), wireframe: $('wire').checked, polygonOffset: true, polygonOffsetFactor: -g.layer, polygonOffsetUnits: -g.layer });
    const m = new THREE.Mesh(g.geo, mat); m.frustumCulled = false; m.userData.id = g.id; clothG.add(m);
  }
  sim = createSim(W, body, calc.mode); sim.ready.then(calc.sync);
  pre = 0; settled = false;
}

/* ---------- 振り付け ---------- */
let bpm = +(Q.get('bpm') || 96), playing = !Q.has('pause'), beat = 0, started = false, lastBeat = -1, list = ORDER.slice();
const sel = Q.get('move');
if (MOVES[sel]) list = [sel];
const movesBox = $('moves');
const allBtn = document.createElement('button'); allBtn.textContent = '通しで（4つを順に）'; allBtn.dataset.m = ''; movesBox.appendChild(allBtn);
for (const k of ORDER) { const b = document.createElement('button'); b.innerHTML = `${MOVES[k].label}<small>${MOVES[k].note}</small>`; b.dataset.m = k; movesBox.appendChild(b); }
function markMoves() { movesBox.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', b.dataset.m === (list.length > 1 ? '' : list[0]))); }
movesBox.querySelectorAll('button').forEach(b => b.onclick = () => { list = b.dataset.m ? [b.dataset.m] : ORDER.slice(); beat = 0; started = false; markMoves(); });
markMoves();
const bpmI = $('bpm'); bpmI.value = bpm;
const syncBpm = () => { bpm = +bpmI.value; $('bpmO').textContent = bpm + ' BPM'; };
bpmI.oninput = syncBpm; syncBpm();
const playB = $('play');
const syncPlay = () => { playB.textContent = playing ? '一時停止' : '踊る'; playB.setAttribute('aria-pressed', playing); };
playB.onclick = () => { playing = !playing; syncPlay(); if (playing) audioOn(); }; syncPlay();
$('restart').onclick = () => { beat = 0; started = false; };

// 拍の音（チェックを入れたときだけ）：拍の頭にキック、裏にハイハット。シミュレーションの拍に合わせて鳴らす。
let AC = null;
function audioOn() { if (!$('sound').checked) return; AC = AC || new AudioContext(); AC.resume(); }
$('sound').onchange = audioOn;
function tick(kind) {
  if (!AC || !$('sound').checked) return;
  const t = AC.currentTime, o = AC.createOscillator(), g = AC.createGain();
  if (kind === 'kick') { o.frequency.setValueAtTime(140, t); o.frequency.exponentialRampToValueAtTime(45, t + .12); g.gain.setValueAtTime(.7, t); g.gain.exponentialRampToValueAtTime(.001, t + .18); }
  else { o.type = 'square'; o.frequency.setValueAtTime(kind === 'one' ? 1600 : 6000, t); g.gain.setValueAtTime(kind === 'one' ? .12 : .04, t); g.gain.exponentialRampToValueAtTime(.001, t + .04); }
  o.connect(g).connect(AC.destination); o.start(t); o.stop(t + .2);
}

// 拍 b の姿勢。踊り始めの1拍は立ち姿から入る。
function danceAt(b) {
  const c = choreo(b, list);
  if (!started && b < 1) c.P = mix(REST, c.P, ease(b));
  return c;
}

/* ---------- 表示 ---------- */
$('showBone').onchange = () => { showBones($('showBone').checked); syncHeadBones(); };
$('showFlesh').onchange = () => { F.group.visible = $('showFlesh').checked; };
$('wire').onchange = () => { for (const m of clothG.children) m.material.wireframe = $('wire').checked; };
const VIEWS = { frontq: [[190, 135, 330], [0, 90, 0]], front: [[0, 105, 430], [0, 90, 0]], side: [[430, 105, 0], [0, 90, 0]], back: [[0, 115, -430], [0, 90, 0]], top: [[0, 420, 70], [0, 100, 0]] };
function view(k) { const [p, t] = VIEWS[k]; cam.position.set(...p); ctl.target.set(...t); document.querySelectorAll('#camv button').forEach(b => b.setAttribute('aria-pressed', b.dataset.v === k)); }
document.querySelectorAll('#camv button').forEach(b => b.onclick = () => view(b.dataset.v));
view(VIEWS[Q.get('view')] ? Q.get('view') : 'frontq');
const resize = () => { const w = stage.clientWidth, h = stage.clientHeight; if (!w || !h) return; renderer.setSize(w, h, false); cam.aspect = w / h; cam.updateProjectionMatrix(); };
new ResizeObserver(resize).observe(stage); resize();

applyPreset(); theme();
new MutationObserver(theme).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', theme);
dress();
$('load').remove();

// 拍の表示（1 2 3 4）
const counts = $('count'); counts.innerHTML = [1, 2, 3, 4].map(n => `<b>${n}</b>`).join('');

/* ---------- 毎コマ ---------- */
const SUB = 2, DT = 1 / 60;
let msAvg = 0, lastRead = 0, wallPrev = performance.now(), speed = 1, blinkT = 0;
function frame(now) {
  const c0 = performance.now(), go = !W || sim.canStep();
  if (W && pre < PRE) { // 腕を上げた姿で縫い、腕を下ろしながら落ち着かせる（着せ替えのページと同じ手順）
    if (go) {
      for (let k = 0; k < 12 && pre < PRE; k++, pre++) {
        const u = ease((pre - 120) / 140), st = { ...B0 };
        for (const key in SEW_POSE) st[key] = SEW_POSE[key] + (B0[key] - SEW_POSE[key]) * u;
        pose(bodyParams(st));
        for (let q = 0; q < SUB; q++) sim.step(DT / SUB);
      }
      sim.endFrame();
      if (pre >= PRE) { const s0 = sim; sim.settle().then(() => { if (s0 === sim) { settled = true; wallPrev = performance.now(); } }); }
    }
  } else if (settled && go) {
    // 1コマで進めるのは 1/60 秒ぶんの拍（計算が遅いときは踊りがゆっくりになる。布が体を突き抜けないため）
    const db = playing ? DT * bpm / 60 : 0;
    for (let k = 1; k <= SUB; k++) {
      const c = danceAt(beat + db * k / SUB); c.P.jaw = H.jawTarget(); pose(c.P);
      if (W) sim.step(DT / SUB);
    }
    if (W) sim.endFrame();
    if (playing) {
      beat += db; if (beat >= 1) started = true;
      const bi = Math.floor(beat * 2);
      if (bi !== lastBeat) { lastBeat = bi; tick(bi % 2 ? 'hat' : (Math.floor(beat) % 4 === 0 ? 'one' : 'kick')); if (bi % 2 === 0 && Math.floor(beat) % 4 === 0) tick('kick'); }
    }
    // 実際の速さ：踊りを 1/60 秒ぶん進めるのに、実際にかかった時間
    const wall = c0 - wallPrev; wallPrev = c0; if (wall > 0 && wall < 500) speed = speed * .95 + Math.min(1, DT * 1000 / wall) * .05;
  }
  // まばたき
  blinkT += DT; const bu = blinkT % 3.3; H.setBlink(bu < .2 ? Math.sin(Math.PI * bu / .2) : 0);
  animParts(Math.min(.1, (now - (frame.t || now)) / 1000)); frame.t = now;
  H.update(); gear.update(); F.update();
  if (W) for (const g of W.list) { g.geo.attributes.position.needsUpdate = true; g.geo.computeVertexNormals(); }
  if (W && go) msAvg = msAvg * .9 + (sim.mode === 'gpu' ? sim.gpuMs : performance.now() - c0) * .1;
  if (now - lastRead > 250) { lastRead = now; readout(); }
  ctl.update(); renderer.render(scene, cam); requestAnimationFrame(frame);
}
function readout() {
  const s = [];
  if (W && pre < PRE) s.push(`<span>服を縫って垂らしています… ${Math.round(pre / PRE * 100)}%</span>`);
  else {
    const c = choreo(beat, list), n = Math.floor(c.beat) % 4;
    $('move').textContent = MOVES[c.key].label;
    counts.querySelectorAll('b').forEach((b, i) => b.classList.toggle('on', playing && i === n));
    s.push(`<span>${W ? W.list.map(g => g.spec.label).join('＋') : '服なし'}</span>`);
    s.push(`<span>実際の速さの ${Math.round(speed * 100)}%</span>`);
  }
  s.push(`<span>計算（${sim ? sim.mode.toUpperCase() : 'CPU'}） ${Math.round(msAvg)} ms／コマ</span>`);
  $('read').innerHTML = s.join('');
}
requestAnimationFrame(frame);
window.__dance = { get beat() { return beat; }, get pre() { return pre; }, get settled() { return settled; }, sim: () => sim, get speed() { return speed; }, get ms() { return msAvg; }, W: () => W, G, F, pose, bodyParams, B0, SEW_POSE, setBeat: b => { beat = b; } };
