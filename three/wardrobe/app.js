// 着せ替え：一つの布の計算（drape.js）で、型紙のデータだけで書いた服（garments.js）を、肉のパーツの体に重ねて着せる。
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { buildBody } from 'body';
import { createFlesh, PRESETS, NA } from '../flesh/flesh.js';
import { B0, BSPEC, ANIM, bodyParams } from '../shirt/wear.js';
import { createBodyCollider } from './collider.js';
import { createWardrobe, SEW_POSE } from './drape.js';
import { CATALOG, over } from './garments.js';
import { createSim } from './sim.js';
import { calcUI } from './calc-ui.js';

const $ = id => document.getElementById(id);
const f0 = v => Math.round(v).toString();
const probe = document.createElement('i'); probe.hidden = true; document.body.appendChild(probe);
const css = v => { probe.style.color = `var(${v})`; return getComputedStyle(probe).color; };
const COLOR = { pants: '--c3', tee: '--c1', shirt: '--c2' };
const Q = new URLSearchParams(location.search);
const calc = calcUI(() => sim, () => { msAvg = 0; });

/* ---------- 姿勢（長袖シャツのページと同じ動きの見本） ---------- */
const SPEC = BSPEC.filter(([k]) => k !== 'muscle');
let BS = { ...B0 }, anim = null, animT = 0;
const binp = {};
for (const [k, label, min, max, step, unit] of SPEC) {
  const d = document.createElement('div'); d.className = 'ctl';
  d.innerHTML = `<label for="b_${k}">${label}</label><output id="b_${k}O"></output><input type="range" id="b_${k}" min="${min}" max="${max}" step="${step}">`;
  $('bctls').appendChild(d); binp[k] = d.querySelector('input');
  binp[k].addEventListener('input', () => { stopAnim(); BS[k] = +binp[k].value; syncB(); });
}
const syncB = () => { for (const [k, , , , , u] of SPEC) { binp[k].value = BS[k]; $('b_' + k + 'O').textContent = Math.round(BS[k]) + u; } };
syncB();
function stopAnim() { anim = null; document.querySelectorAll('#anims button').forEach(b => b.setAttribute('aria-pressed', 'false')); }
document.querySelectorAll('#anims button').forEach(b => b.onclick = () => {
  stopAnim(); if (!b.dataset.a) { BS = { ...B0 }; syncB(); return; }
  anim = b.dataset.a; animT = 0; b.setAttribute('aria-pressed', 'true');
});
const pose = st => { G.pose(bodyParams(st)); G.root.updateMatrixWorld(true); };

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
G.setSex(sex);
G.ridgeMeshes().forEach(m => m.visible = false);
G.root.visible = false;
pose(B0);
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
  const gc = new THREE.Color(css('--line')); grid = new THREE.GridHelper(200, 40, gc, gc); scene.add(grid);
  F.setMaterial(fleshMat);
  for (const m of clothG.children) m.material.color = clothColor(m.userData.id);
}

/* ---------- 体型 ---------- */
let preset = PRESETS[Q.get('preset')] ? Q.get('preset') : 'muscle';
for (const k in PRESETS) if (k !== 'none') {
  const b = document.createElement('button'); b.textContent = PRESETS[k].label; b.dataset.p = k;
  b.onclick = () => { preset = k; applySex(k === 'female' ? 1 : 0); applyPreset(); dress(); }; $('presets').appendChild(b);
}
const STYLE = () => {}, POSE0 = () => pose(B0);

/* ---------- 骨格の男女（0＝男、1＝女） ---------- */
function syncSex() { const v = Math.round(sex * 100); $('sex').value = v; $('sexO').textContent = v === 0 ? '男' : v === 100 ? '女' : `男 ${100 - v} : 女 ${v}`; }
function applySex(v) { sex = Math.max(0, Math.min(1, v)); G.setSex(sex); STYLE(sex); POSE0(); F.rebind(); syncSex(); }
$('sex').addEventListener('input', () => { $('sexO').textContent = $('sex').value + '%'; });
$('sex').addEventListener('change', () => { applySex(+$('sex').value / 100); dress(); });
syncSex();
function applyPreset() {
  pose(B0); for (const s of ['torso', 'upperArm', 'forearm', 'thigh', 'shin']) F.set(s, PRESETS[preset][s]); F.update();
  document.querySelectorAll('#presets button').forEach(b => b.setAttribute('aria-pressed', b.dataset.p === preset));
}
// 体を測る（立ち姿）：胸・腰・首・腕・脚の周り
function girth(r) { let L = 0; for (let k = 0; k < NA; k++) { const a = 2 * Math.PI * k / NA, b = 2 * Math.PI * (k + 1) / NA; L += Math.hypot(r.R[k] * Math.sin(a) - r.R[(k + 1) % NA] * Math.sin(b), r.R[k] * Math.cos(a) - r.R[(k + 1) % NA] * Math.cos(b)); } return L; }
function measure() {
  const m = F.measure(), T = F.parts.torso?.[0], sh = F.parts.shin?.[0];
  const at = (rs, y) => girth(rs.reduce((a, r) => Math.abs(r.C.y - y) < Math.abs(a.C.y - y) ? r : a));
  if (T) { m.waistLine = at(T.rings, 103); m.neck = at(T.rings, 145.5); }
  if (sh) { m.knee = at(sh.rings, 48); m.calf = Math.max(...sh.rings.map(girth)); m.ankle = at(sh.rings, 12); }
  for (const k in m) if (!Number.isFinite(m[k])) delete m[k];
  return m;
}

/* ---------- 服を選ぶ ---------- */
const worn = new Set((Q.get('wear') || 'pants,shirt').split(',').filter(k => CATALOG[k]));
for (const k in CATALOG) {
  const l = document.createElement('label'); l.className = 'chk';
  l.innerHTML = `<input type="checkbox" data-g="${k}"><i style="width:12px;height:12px;border-radius:3px;display:inline-block;background:var(${COLOR[k]})"></i>${CATALOG[k].label}`;
  const c = l.querySelector('input'); c.checked = worn.has(k);
  c.onchange = () => { c.checked ? worn.add(k) : worn.delete(k); dress(); };
  $('clothes').appendChild(l);
}
$('tuck').checked = Q.has('tuck');
$('tuck').onchange = () => dress();
$('resew').onclick = () => dress();
// 重ねる順：ふつうは ズボン → Tシャツ → 長袖。シャツを入れるときは上着が先で、ズボンがいちばん上
const rank = id => ($('tuck').checked ? { tee: 1, shirt: 2, pants: 3 } : { pants: 1, tee: 2, shirt: 3 })[id];

let W = null, pre = 0, last = null, body = null, sim = null, settled = false;
const PRE = 300, SUB = 2;
function dress() {
  for (const o of [...clothG.children]) { clothG.remove(o); o.geometry.dispose(); }
  stopAnim(); BS = { ...B0 }; syncB();
  const ids = [...worn].sort((a, b) => rank(a) - rank(b));
  $('orderN').textContent = ids.length ? '下から ' + ids.map(k => CATALOG[k].label).join(' → ') : '何も着ていません';
  if (sim) { sim.destroy(); sim = null; }
  if (!ids.length) { W = null; renderWorn(); return; }
  pose(B0); F.update();
  const b = measure(), specs = [];
  for (const id of ids) specs.push(CATALOG[id].make(over(b, specs), rank(id))); // 上の服は下の服より一回り大きく
  body = createBodyCollider(THREE, G, F);
  W = createWardrobe(THREE, G, body);
  W.dress(specs);
  pose({ ...B0, ...SEW_POSE }); W.initShape();
  for (const g of W.list) {
    const mat = new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, roughness: .85, metalness: 0, color: clothColor(g.id), wireframe: $('wire').checked, polygonOffset: true, polygonOffsetFactor: -g.layer, polygonOffsetUnits: -g.layer });
    const m = new THREE.Mesh(g.geo, mat); m.frustumCulled = false; m.userData.id = g.id; clothG.add(m);
  }
  sim = createSim(W, body, calc.mode); sim.ready.then(calc.sync);
  pre = 0; last = null; settled = false; renderWorn();
}
function renderWorn() {
  const rows = W ? W.list.map(g => { const s = W.stretch(g); return `<tr><td>${g.spec.label}<br><span style="color:var(--mute);font-size:12px">${g.spec.note}</span></td><td>${g.N}</td><td>${pre < PRE ? '—' : f0(s.p99) + '%'}</td><td>${g.resets}</td></tr>`; }) : [];
  $('wornT').tBodies[0].innerHTML = rows.join('');
  $('wornN').textContent = W ? `上の服は下の服の面から ${W.LAYER}cm 外へ。押し合いは両方が動きます（ピンで留めた点は動きません）。` : '';
}

/* ---------- 表示 ---------- */
$('showBone').onchange = () => { G.root.visible = $('showBone').checked; };
$('showFlesh').onchange = () => { F.group.visible = $('showFlesh').checked; };
$('wire').onchange = () => { for (const m of clothG.children) m.material.wireframe = $('wire').checked; };
const VIEWS = { frontq: [[175, 125, 300], [0, 88, 0]], front: [[0, 100, 420], [0, 88, 0]], side: [[420, 100, 0], [0, 88, 0]], back: [[0, 110, -420], [0, 88, 0]], top: [[0, 400, 60], [0, 100, 0]] };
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

/* ---------- 毎コマ ---------- */
let msAvg = 0, lastRead = 0;
function frame(now) {
  const c0 = performance.now(), go = W && sim.canStep();
  if (W && pre < PRE) { // 腕を上げた姿で縫い、腕を下ろしながら落ち着かせる
    if (go) {
      for (let k = 0; k < 12 && pre < PRE; k++, pre++) {
        const u = Math.min(1, Math.max(0, (pre - 120) / 140)), s = u * u * (3 - 2 * u), st = { ...BS };
        for (const key in SEW_POSE) st[key] = SEW_POSE[key] + (BS[key] - SEW_POSE[key]) * s;
        pose(st);
        for (let q = 0; q < SUB; q++) sim.step(1 / 60 / SUB);
      }
      sim.endFrame();
      if (pre >= PRE) { const s0 = sim; sim.settle().then(() => { if (s0 !== sim) return; settled = true; last = { ...BS }; renderWorn();
        const a = Q.get('anim'), bt = a && document.querySelector(`#anims button[data-a="${a}"]`); if (bt) { bt.click(); Q.delete('anim'); } }); }
    }
  } else if (!W || (settled && go)) {
    // 動きの見本は1コマ 1/60 秒ずつ進める（計算が遅いときに一度に大きく動かすと布が体を突き抜ける）
    if (anim) { animT += 1 / 60; BS = { ...B0, ...ANIM[anim](animT) }; syncB(); }
    if (W) {
      const B1 = last || BS;
      for (let k = 1; k <= SUB; k++) { const st = {}; for (const key in BS) st[key] = B1[key] + (BS[key] - B1[key]) * k / SUB; pose(st); sim.step(1 / 60 / SUB); }
      sim.endFrame();
      last = { ...BS };
    } else pose(BS);
  }
  F.update();
  if (W) for (const g of W.list) { g.geo.attributes.position.needsUpdate = true; g.geo.computeVertexNormals(); }
  if (go) msAvg = msAvg * .9 + (sim.mode === 'gpu' ? sim.gpuMs : performance.now() - c0) * .1;
  if (now - lastRead > 500) { lastRead = now; readout(); }
  ctl.update(); renderer.render(scene, cam); requestAnimationFrame(frame);
}
function readout() {
  const s = [];
  if (W && pre < PRE) s.push(`<span>縫って垂らしています… ${Math.round(pre / PRE * 100)}%</span>`);
  else if (W) { s.push(`<span>${W.list.map(g => g.spec.label).join('＋')}</span>`); renderWorn(); }
  s.push(`<span>計算（${sim ? sim.mode.toUpperCase() : 'CPU'}） ${Math.round(msAvg)} ms／コマ</span>`);
  $('read').innerHTML = s.join('');
}
window.__wardrobe = { W: () => W, sim: () => sim, get pre() { return pre; }, get settled() { return settled; }, get ms() { return msAvg; }, calc };
requestAnimationFrame(frame);
