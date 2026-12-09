// 肉のパーツ：全身の骨格に、付け替えられる硬い肉の部品を付ける。Tシャツの布をその上に着せる。
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { buildBody } from 'body';
import { DEFAULTS, draft, mesh } from 'tshirt/pattern.js';
import { createFlesh, SLOTS, PRESETS } from './flesh.js';
import { createCloth } from './cloth.js';

const $ = id => document.getElementById(id);
const f1 = v => (Math.round(v * 10) / 10).toFixed(1);
const probe = document.createElement('i'); probe.hidden = true; document.body.appendChild(probe);
const css = v => { probe.style.color = `var(${v})`; return getComputedStyle(probe).color; };
const TINT = { torso: '--pT', upperArm: '--pU', forearm: '--pF', thigh: '--pH', shin: '--pS' };

/* ---------- 姿勢 ---------- */
const BSPEC = [['elev', '腕を上げる', 0, 170, 1, '°'], ['plane', '腕の向き（横 0 / 前 90）', -30, 110, 1, '°'], ['elbow', '肘を曲げる', 0, 140, 1, '°'],
  ['pron', '前腕をひねる（回内 ⇄ 回外）', -80, 80, 1, '°'], ['flex', '後屈 ⇄ 前屈', -40, 80, 1, '%'], ['twist', '右へひねる ⇄ 左へひねる', -100, 100, 1, '%'], ['squat', 'しゃがむ', 0, 40, 1, 'cm']];
const B0 = { elev: 20, plane: 0, elbow: 12, pron: 0, flex: 0, twist: 0, squat: 0 };
let BS = { ...B0 }, anim = null, t0 = 0;
const binp = {};
for (const [k, label, min, max, step, unit] of BSPEC) {
  const d = document.createElement('div'); d.className = 'ctl';
  d.innerHTML = `<label for="b_${k}">${label}</label><output id="b_${k}O"></output><input type="range" id="b_${k}" min="${min}" max="${max}" step="${step}">`;
  $('bctls').appendChild(d); binp[k] = d.querySelector('input');
  binp[k].addEventListener('input', () => { stopAnim(); BS[k] = +binp[k].value; syncB(); });
}
const syncB = () => { for (const [k, , , , , u] of BSPEC) { binp[k].value = BS[k]; $('b_' + k + 'O').textContent = Math.round(BS[k]) + u; } };
syncB();
const cyc = (t, T) => .5 - .5 * Math.cos(t * Math.PI * 2 / T);
const ANIM = {
  arms: t => ({ elev: 20 + 130 * cyc(t, 5) }),
  twist: t => ({ twist: 85 * Math.sin(t * Math.PI * 2 / 4) }),
  bow: t => ({ flex: 70 * cyc(t, 5) }),
  squat: t => ({ squat: 36 * cyc(t, 4), flex: 25 * cyc(t, 4), elev: 20 + 40 * cyc(t, 4), plane: 80 }),
  flexEl: t => ({ elev: 70, plane: 30, elbow: 20 + 100 * cyc(t, 4), pron: 75 * Math.sin(t * Math.PI * 2 / 2.5) }),
};
function stopAnim() { anim = null; document.querySelectorAll('#anims button').forEach(b => b.setAttribute('aria-pressed', 'false')); }
document.querySelectorAll('#anims button').forEach(b => b.onclick = () => {
  stopAnim(); if (!b.dataset.a) { BS = { ...B0 }; syncB(); return; }
  anim = b.dataset.a; t0 = performance.now(); b.setAttribute('aria-pressed', 'true');
});
function bodyParams(st) {
  const A = { elev: st.elev, plane: st.plane, rot: 0, elbow: st.elbow, pron: st.pron, wflex: 0, wdev: 0, grip: .25, index: .2, thumb: .3, order: 'tip' };
  const sq = st.squat || 0;
  return { px: 0, py: 91.5 - sq, pz: -sq * .35, pyaw: 0, ptilt: sq * .5, pobl: 0, lumb: 0, stance: 0, width: 19, heelL: 0, heelR: 0, yawL: 7, yawR: -7,
    flex: st.flex / 100, bend: 0, twist: st.twist / 100, nod: 0, turn: 0, jaw: 0, shrug: 0, prot: 0, R: { ...A }, L: { ...A },
    footL: { x: 9.5, z: 13.8, yaw: 7, heel: 0 }, footR: { x: -9.5, z: 13.8, yaw: -7, heel: 0 } };
}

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
G.ridgeMeshes().forEach(m => m.visible = false);
G.pose(bodyParams(B0)); G.root.updateMatrixWorld(true);
const F = createFlesh(THREE, G); scene.add(F.group);
const clothG = new THREE.Group(); scene.add(clothG);
let grid, W = null; // W = 着ている服

function fleshMat(slot) {
  const tint = $('tint').checked;
  const m = new THREE.MeshStandardMaterial({ color: new THREE.Color(css(tint ? TINT[slot] : '--clay')), roughness: .62, metalness: 0, side: THREE.FrontSide, wireframe: $('wire').checked });
  return clearMat(m);
}
// 透明度（%）：0 で不透明。薄くすると中の骨が透けて見える
function clearMat(m) { const c = +$('clear').value / 100; m.transparent = c > 0; m.opacity = 1 - c; m.depthWrite = c < .3; m.needsUpdate = true; return m; }
const syncClear = () => { $('clearO').textContent = $('clear').value + '%'; for (const k in F.mats) clearMat(F.mats[k]); };
$('clear').addEventListener('input', syncClear);
const restyle = () => { F.setMaterial(fleshMat); dressSoon(); };
const theme = () => {
  scene.background = new THREE.Color(getComputedStyle(document.body).backgroundColor);
  if (grid) scene.remove(grid);
  const gc = new THREE.Color(css('--line'));
  grid = new THREE.GridHelper(200, 40, gc, gc); scene.add(grid);
  F.setMaterial(fleshMat); if (W) W.mesh.material.color = new THREE.Color(css('--cloth')).lerp(new THREE.Color(1, 1, 1), .35);
};

/* ---------- 部品の選択 ---------- */
for (const k in PRESETS) {
  const b = document.createElement('button'); b.textContent = PRESETS[k].label; b.dataset.p = k;
  b.onclick = () => applyPreset(k); $('presets').appendChild(b);
}
const sel = {};
for (const s in SLOTS) {
  const d = document.createElement('div'); d.className = 'slot';
  d.innerHTML = `<label for="s_${s}"><i style="background:var(${TINT[s]})"></i>${SLOTS[s].label}</label><select id="s_${s}">${Object.entries(SLOTS[s].kinds).map(([k, n]) => `<option value="${k}">${n}</option>`).join('')}</select>`;
  $('slots').appendChild(d); sel[s] = d.querySelector('select');
  sel[s].onchange = () => { setPart(s, sel[s].value); markPreset(); dressSoon(); };
}
function markPreset() {
  const st = F.state; document.querySelectorAll('#presets button').forEach(b => b.setAttribute('aria-pressed', Object.keys(SLOTS).every(s => PRESETS[b.dataset.p][s] === st[s])));
}
// 付け替えは立ち姿で行う（部品は立ち姿の骨に合わせて作る）
function setPart(slot, kind) {
  G.pose(bodyParams(B0)); G.root.updateMatrixWorld(true);
  F.set(slot, kind); sel[slot].value = kind;
  G.pose(bodyParams(BS)); G.root.updateMatrixWorld(true);
  F.update(); measureT();
}
function applyPreset(k) { for (const s in SLOTS) setPart(s, PRESETS[k][s]); markPreset(); dressSoon(); }

function measureT() {
  const m = F.measure(), rows = [['胸囲（胴 122–136cm の最大）', m.chest], ['胴囲（100–116cm の最小）', m.waist], ['腰囲（82–96cm の最大）', m.hip], ['上腕のいちばん太い所', m.arm], ['太もものいちばん太い所', m.thigh]];
  $('measT').tBodies[0].innerHTML = rows.map(([n, v]) => `<tr><td>${n}</td><td>${v ? f1(v) : '—'}</td></tr>`).join('');
}

/* ---------- Tシャツを着せる ---------- */
const PRE = 300, SEW_ELEV = 75, SUB = 2;
function tshirtFor(m) { // 体の寸法から型紙の寸法を決める
  const S = { ...DEFAULTS, chest: Math.round(m.chest || 92), ease: 12 };
  if (m.hip && m.hip + 4 > S.chest + S.ease) S.hemFlare = Math.min(8, Math.ceil((m.hip + 4 - S.chest - S.ease) / 4));
  for (let w = S.neckW; w <= 10.5; w += .25) { S.neckW = w; if (draft(S).lens.neckline >= (m.neck || 40) + 3) break; } // 衿ぐりは首の付け根より 3cm 長く
  const need = (m.arm || 30) + 5; // 袖口は上腕より 5cm 以上ゆるく
  for (let a = S.armhole; a <= 30; a += .5) { S.armhole = a; S.taper = 2; let P = draft(S); if (P.lens.sleeveOpening >= need) break; S.taper = 0; P = draft(S); if (P.lens.sleeveOpening >= need) break; }
  return S;
}
let dressT = 0;
const dressSoon = () => { clearTimeout(dressT); dressT = setTimeout(() => { if ($('wear').checked) dress(); }, 250); };
function undress() { if (!W) return; for (const o of [...clothG.children]) { clothG.remove(o); o.traverse(x => x.geometry?.dispose()); } W = null; $('resew').hidden = true; }
function dress() {
  undress();
  const S = tshirtFor(F.measure()), P = draft(S), M = mesh(P);
  G.pose(bodyParams(B0)); G.root.updateMatrixWorld(true); F.update();
  const C = createCloth(THREE, P, M, G, F.collider); C.bindSlices();
  G.pose(bodyParams({ ...B0, elev: SEW_ELEV })); G.root.updateMatrixWorld(true); F.update(); C.updateProxies(); C.initShape();
  const mat = new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, roughness: .85, metalness: 0, color: new THREE.Color(css('--cloth')).lerp(new THREE.Color(1, 1, 1), .35) });
  const m = new THREE.Mesh(C.geo, mat); m.frustumCulled = false; clothG.add(m);
  W = { C, S, mesh: m, pre: 0, last: null };
  $('resew').hidden = false;
  stopAnim();
}
$('wear').onchange = () => { if ($('wear').checked) dress(); else undress(); };
$('resew').onclick = () => dress();

/* ---------- 表示 ---------- */
$('showBone').onchange = () => { G.root.visible = $('showBone').checked; };
$('tint').onchange = $('wire').onchange = () => F.setMaterial(fleshMat);
const VIEWS = { frontq: [[150, 150, 260], [0, 100, 0]], front: [[0, 110, 360], [0, 98, 0]], side: [[360, 110, 0], [0, 98, 0]], back: [[0, 120, -360], [0, 98, 0]], top: [[0, 400, 60], [0, 100, 0]] };
function view(k) { const [p, t] = VIEWS[k]; cam.position.set(...p); ctl.target.set(...t); document.querySelectorAll('#camv button').forEach(b => b.setAttribute('aria-pressed', b.dataset.v === k)); }
document.querySelectorAll('#camv button').forEach(b => b.onclick = () => view(b.dataset.v));
view('frontq');

const resize = () => { const w = stage.clientWidth, h = stage.clientHeight; if (!w || !h) return; renderer.setSize(w, h, false); cam.aspect = w / h; cam.updateProjectionMatrix(); };
new ResizeObserver(resize).observe(stage); resize();

theme(); syncClear();
new MutationObserver(theme).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', theme);
applyPreset(new URLSearchParams(location.search).get('preset') || 'muscle');
if (new URLSearchParams(location.search).has('wear')) { $('wear').checked = true; dress(); }
$('load').remove();

/* ---------- 毎コマ ---------- */
let msAvg = 0, lastRead = 0;
function frame(now) {
  const c0 = performance.now();
  if (W && W.pre < PRE) { // 腕を上げた姿で縫い、腕を下ろしながら落ち着かせる
    for (let k = 0; k < 25 && W.pre < PRE; k++, W.pre++) {
      const u = Math.min(1, Math.max(0, (W.pre - 120) / 140)), e = SEW_ELEV + (BS.elev - SEW_ELEV) * (u * u * (3 - 2 * u));
      G.pose(bodyParams({ ...BS, elev: e })); G.root.updateMatrixWorld(true);
      for (let s = 0; s < SUB; s++) W.C.step(1 / 60 / SUB);
    }
    F.update(); W.last = { ...BS };
  } else {
    if (anim) { BS = { ...B0, ...ANIM[anim]((now - t0) / 1000) }; syncB(); }
    if (W) {
      const B1 = W.last || BS;
      for (let k = 1; k <= SUB; k++) { // 1コマを2つに分け、姿勢も途中を補間する
        const st = {}; for (const key in BS) st[key] = B1[key] + (BS[key] - B1[key]) * k / SUB;
        G.pose(bodyParams(st)); G.root.updateMatrixWorld(true); W.C.step(1 / 60 / SUB);
      }
      W.last = { ...BS };
    } else { G.pose(bodyParams(BS)); G.root.updateMatrixWorld(true); }
    F.update();
  }
  if (W) { W.C.geo.attributes.position.needsUpdate = true; W.C.geo.computeVertexNormals(); }
  msAvg = msAvg * .9 + (performance.now() - c0) * .1;
  if (now - lastRead > 400) { lastRead = now; readout(); }
  ctl.update(); renderer.render(scene, cam); requestAnimationFrame(frame);
}
function readout() {
  const st = F.state, n = Object.values(F.parts).flat().length;
  const s = [`<span>部品 ${n} 個（${Object.keys(SLOTS).filter(k => st[k] !== 'none').map(k => SLOTS[k].label).join('・') || 'なし'}）</span>`];
  if (W) s.push(W.pre < PRE ? `<span>Tシャツを縫って垂らしています… ${Math.round(W.pre / PRE * 100)}%</span>`
    : `<span>Tシャツ 胸囲 ${W.S.chest}+${W.S.ease}・袖ぐり ${W.S.armhole}</span><span>いちばん伸びた所 ${f1(W.C.measure())}%</span>`);
  s.push(`<span>計算 ${f1(msAvg)} ms／コマ</span>`);
  $('read').innerHTML = s.join('');
}
requestAnimationFrame(frame);
