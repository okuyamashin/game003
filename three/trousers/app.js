// ズボンの型紙：平面の型紙と、骨格のまわりに並べた3D
import { DEFAULTS, SKEL, draft, mesh, toJSON, polyLen, resample, section } from './pattern.js';

const $ = id => document.getElementById(id);
const f1 = v => (Math.round(v * 10) / 10).toFixed(1);
const KIND = {
  A: ['A', '脇線', '--sA'], B: ['B', '股下', '--sB'], C: ['C', '前股ぐり（前中心）', '--sC'], "C'": ['C′', '後ろ股ぐり（後ろ中心）', '--sC2'],
  E: ['E', '後ろダーツ', '--sE'], W: ['W', 'ウエスト＝ウエストバンド', '--sW'], F: ['F', 'ウエストバンドの前中心', '--sF'],
};
const probe = document.createElement('i'); probe.hidden = true; document.body.appendChild(probe);
const css = v => { probe.style.color = `var(${v})`; return getComputedStyle(probe).color; };

/* ---------- 寸法 ---------- */
const SPEC_B = [['muscle', '筋肉・脂肪の厚み（倍）', .3, 2.5, .05]];
const SPEC = [
  ['easeW', 'ウエストのゆとり', 0, 10, .5], ['easeH', 'ヒップのゆとり', 2, 30, .5], ['easeT', 'わたりの最小のゆとり', 0, 20, .5], ['easeK', 'ひざのゆとり', 2, 40, 1], ['hem', '裾周り（できあがり）', 30, 80, 1],
  ['waistH', '脇のウエスト線の高さ（床から）', 90, 110, .5], ['rise', '股上（脇）', 16, 32, .5], ['length', 'パンツ丈（脇）', 40, 106, 1],
  ['frontDrop', '前中心の下がり', -2, 8, .5], ['backRise', '後ろ中心の上がり', -2, 8, .5], ['seat', '後ろ中心の傾き', 0, 7, .5],
  ['dart', '後ろダーツの幅', 0, 5, .5], ['dartLen', '後ろダーツの長さ', 4, 16, .5], ['band', 'ウエストバンドの幅', 2, 8, .5],
  ['spacing', '布の計算点の間隔', 1.5, 4, .5],
];
const KEY = 'trousers-pattern';
let S = { ...DEFAULTS };
try { const s = JSON.parse(localStorage.getItem(KEY) || 'null'); if (s) for (const k in DEFAULTS) if (typeof s[k] === 'number') S[k] = s[k]; } catch (e) {}
const inputs = {};
for (const [box, spec] of [['ctlsB', SPEC_B], ['ctls', SPEC]]) for (const [k, label, min, max, step] of spec) {
  const d = document.createElement('div'); d.className = 'ctl';
  d.innerHTML = `<label for="c_${k}">${label}</label><output id="c_${k}O"></output><input type="range" id="c_${k}" min="${min}" max="${max}" step="${step}">`;
  $(box).appendChild(d);
  const inp = d.querySelector('input'); inputs[k] = inp;
  inp.addEventListener('input', () => { S[k] = +inp.value; update(); });
}
$('reset').onclick = () => { S = { ...DEFAULTS }; update(); };

let P, M, hiKind = null;
function update() {
  for (const k in inputs) { inputs[k].value = S[k]; $('c_' + k + 'O').textContent = k === 'muscle' ? S[k].toFixed(2) + ' 倍' : S[k]; }
  try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) {}
  P = draft(S); M = mesh(P);
  tables(); drawFlat(); if (three) build3D();
  $('json').textContent = JSON.stringify(toJSON(P), null, 1);
}

/* ---------- 表 ---------- */
const SEAMROWS = [['A', 'FL.A', 'BL.A', '前', '後'], ['B', 'FL.B', 'BL.B', '前', '後'], ['C', 'FL.C', 'FR.C', '左', '右'], ["C'", 'BL.C', 'BR.C', '左', '右'],
  ['E', 'BL.E1', 'BL.E2', '脚1', '脚2'], ['W', null, null, '身頃', '帯'], ['F', 'WB.endL', 'WB.endR', '左端', '右端']];
function tables() {
  $('seamT').tBodies[0].innerHTML = SEAMROWS.map(([k, a, b, na, nb]) => {
    let la, lb, n;
    if (k === 'W') { // ウエストは6本をまとめて
      const ws = M.seams.filter(s => s.id.startsWith('W.'));
      la = ws.reduce((t, s) => t + polyLen(P.edges[s.a].pts), 0); lb = ws.reduce((t, s) => t + polyLen(P.edges[s.b].pts), 0); n = ws.reduce((t, s) => t + s.pairs.length, 0);
    } else { la = polyLen(P.edges[a].pts); lb = polyLen(P.edges[b].pts); n = M.seams.find(s => s.a === a).pairs.length; }
    const d = lb - la;
    return `<tr data-k="${k}" class="${hiKind === k ? 'on' : ''}"><td><span class="sw" style="background:var(${KIND[k][2]})">${KIND[k][0]}</span>${KIND[k][1]}</td><td>${na} ${f1(la)}</td><td>${nb} ${f1(lb)}</td><td>${Math.abs(d) < .05 ? '0' : (d > 0 ? '+' : '') + f1(d)}</td><td>${n}</td></tr>`;
  }).join('');
  for (const tr of $('seamT').tBodies[0].rows) tr.onclick = () => { hiKind = hiKind === tr.dataset.k ? null : tr.dataset.k; tables(); drawFlat(); if (three) build3D(); };
  const L = P.lens;
  $('seamN').textContent = `左右は同じ長さです。後ろの股の深さ（前より ${f1(L.backForkDrop)}cm 下）を股下が前と同じ長さになるように、後ろの脇のウエストの高さ（${f1(L.backSideY)}）を脇線が同じ長さになるように解いています。ウエストバンドは身頃のウエストの6本の辺と同じ長さに区切ってあり、ダーツの口の分は入りません。${L.extWiden > .05 ? `太ももがヒップに比べて太いので、股の出を ${f1(L.extWiden)}cm 広げています（前4：後ろ6）。` : ''}前あき（ファスナー）は省き、前中心は股まで縫い閉じています。行を押すとその縫い目が太くなります。`;
  const c = M.check;
  $('sew').innerHTML = `縫うと：点 ${c.V}・辺 ${c.E}・三角形 ${c.F}<br>V − E + F = <b>${c.chi}</b>、布の縁の輪 <b>${c.holes}</b>（ウエストバンドの上・裾×2）<br>`
    + (c.ok ? '<span class="ok">穴が3つ開いた一枚の布（ズボンの形）として正しく閉じます。</span>' : `<span class="bad">閉じ方がおかしい（期待は −1 と 3、三つ以上の面が付く辺 ${c.nonManifold}）</span>`);
  const g = P.g, rows = [
    ['ウエスト（腸骨稜）', g.waist.girth, L.waistFinished], ['ヒップ', g.hip.girth, L.hipFinished],
    ['わたり（太もも、股の線）', g.thigh.girth, L.thighFinished], ['ひざ', g.knee.girth, L.kneeFinished],
    ['ふくらはぎ', g.calf.girth, null], ['足首／裾', g.ankle.girth, L.hemFinished],
  ];
  $('bodyT').tBodies[0].innerHTML = rows.map(([n, a, b]) => `<tr><td>${n}</td><td>${f1(a)}</td><td>${b == null ? '—' : f1(b)}</td><td class="${b != null && b - a < 0 ? 'bad' : ''}">${b == null ? '' : (b - a >= 0 ? '+' : '') + f1(b - a)}</td></tr>`).join('');
  const wH = S.waistH, cmp = [
    ['脇のウエスト線', wH, SKEL.crestTop, '腸骨稜のいちばん高いところ'],
    ['前中心のウエスト', wH - S.frontDrop, SKEL.ringCF, '腰のハンガーの輪の前（恥骨の上）'],
    ['後ろ中心のウエスト', wH + S.backRise, SKEL.ringCB, '腰のハンガーの輪の後ろ（仙骨の上）'],
    ['股の線', wH - S.rise, SKEL.crotch, '股（恥骨の下）'],
    ['ひざ線', 52, SKEL.knee, 'ひざの中心（ひざ線はその4cm上）'],
    ['裾', wH - S.length, 0, '床'],
  ];
  $('cmpT').tBodies[0].innerHTML = cmp.map(([n, a, b, w]) => `<tr><td>${n}<br><span class="note" style="margin:0">骨格：${w}</span></td><td>${f1(a)}</td><td>${f1(b)}</td></tr>`).join('');
  $('cmpN').textContent = `ウエストバンドは脇で腸骨稜の頂点のすぐ下に掛かります。後ろ中心は仙骨の上の輪より ${f1(wH + S.backRise - SKEL.ringCB)}cm 高く、腰のそり（腰椎）の上を橋のように渡ります。股の線は体の股より ${f1(SKEL.crotch - (wH - S.rise))}cm 下で、ここが股のゆとりです。`;
  const pc = M.pieces;
  $('read').innerHTML = `<span>前 ${pc.frontL.verts.length}点×2</span><span>後ろ ${pc.backL.verts.length}点×2</span><span>ウエストバンド ${pc.band.verts.length}点</span><span>股ぐり 前 ${f1(L.frontRise)}＋後ろ ${f1(L.backRise)}</span><span>股下 ${f1(L.inseam)}</span>`;
}

/* ---------- 平面 ---------- */
const ORDER = ['frontR', 'frontL', 'backL', 'backR'];
function bbox(k) { const o = P.pieces[k].outline, xs = o.map(p => p[0]), ys = o.map(p => p[1]); return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]; }
function layout() {
  const el = $('pv'), narrow = el.clientWidth && el.clientWidth / el.clientHeight < 1.25, gap = 6, off = {};
  const rows = narrow ? [['frontR', 'frontL'], ['backL', 'backR']] : [ORDER];
  let y = 0, w = 0;
  for (const row of rows) {
    let x = 0, top = -Infinity, bot = Infinity;
    for (const k of row) { const b = bbox(k); top = Math.max(top, b[3]); bot = Math.min(bot, b[1]); }
    for (const k of row) { const b = bbox(k); off[k] = [x - b[0], y - top]; x += b[2] - b[0] + gap; }
    w = Math.max(w, x - gap); y -= top - bot + 14;
  }
  const bb = bbox('band'); off.band = [(w - (bb[2] - bb[0])) / 2 - bb[0], y - 2];
  return off;
}
function drawFlat() {
  const off = layout(), pts = [];
  const T = (k, [x, y]) => [x + off[k][0], -(y + off[k][1])];
  for (const k in P.pieces) for (const p of P.pieces[k].outline) pts.push(T(k, p));
  const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
  const x0 = Math.min(...xs) - 6, y0 = Math.min(...ys) - 13, x1 = Math.max(...xs) + 6, y1 = Math.max(...ys) + 18;
  const el = $('pv'); el.setAttribute('viewBox', `${x0} ${y0} ${x1 - x0} ${y1 - y0}`); el.setAttribute('preserveAspectRatio', 'xMidYMid meet');
  const d = p => p.map((q, i) => (i ? 'L' : 'M') + q[0].toFixed(2) + ' ' + q[1].toFixed(2)).join('');
  let s = `<defs><pattern id="g5" width="5" height="5" patternUnits="userSpaceOnUse"><path d="M5 0H0V5" class="gr"/></pattern></defs><rect x="${x0}" y="${y0}" width="${x1 - x0}" height="${y1 - y0}" fill="url(#g5)"/>`;
  const showMesh = $('showMesh').checked;
  for (const k in P.pieces) {
    const pc = P.pieces[k], mp = M.pieces[k];
    s += `<path class="cl" d="${d(pc.outline.map(p => T(k, p)))}Z"/>`;
    if (showMesh) s += `<path class="ms" d="${mp.tris.map(t => d(t.map(i => T(k, mp.verts[i]))) + 'Z').join('')}"/>`;
  }
  // 基準線（ヒップ・股・ひざ）と折り目線
  for (const k of ORDER) {
    const b = bbox(k);
    for (const [yy, nm] of [[P.Y.hip, 'ヒップ線'], [P.Y.crotch, '股の線'], [P.Y.knee, 'ひざ線']]) {
      const [ax, ay] = T(k, [b[0] - 1, yy]), [bx] = T(k, [b[2] + 1, yy]);
      s += `<path class="ref" d="M${ax} ${ay}H${bx}"/>`;
      if (k === ORDER[0]) s += `<text class="rl" x="${ax}" y="${ay - .5}">${nm}</text>`;
    }
    const [fx, fy0] = T(k, [0, -1.5]), [, fy1] = T(k, [0, P.Y.hem + 1.5]);
    s += `<path class="ar" d="M${fx} ${fy0}V${fy1}M${fx - .8} ${fy0 + 1.4}L${fx} ${fy0}L${fx + .8} ${fy0 + 1.4}M${fx - .8} ${fy1 - 1.4}L${fx} ${fy1}L${fx + .8} ${fy1 - 1.4}"/>`;
    const [tx, ty] = T(k, [0, P.Y.knee - 9]); s += `<text class="dm" x="${tx}" y="${ty}" transform="rotate(-90 ${tx} ${ty})" dy="-.6">折り目線（布目）</text>`;
  }
  for (const k in P.pieces) {
    const pc = P.pieces[k];
    for (const [id] of pc.ring) {
      const e = P.edges[id], q = e.pts.map(p => T(k, p));
      if (e.kind === 'open') { s += `<path class="op" d="${d(q)}"/>`; continue; }
      s += `<path class="sm${hiKind === e.kind ? ' hi' : ''}" style="stroke:var(${KIND[e.kind][2]})" d="${d(q)}"/>`;
    }
  }
  // 記号：辺の中点から型紙の内側へ少し入れる
  for (const k in P.pieces) {
    const pc = P.pieces[k], c = k === 'band' ? null : centroid(pc.outline);
    for (const [id] of pc.ring) {
      const e = P.edges[id]; if (e.kind === 'open') continue;
      const m = resample(e.pts, 2)[1];
      let q;
      if (k === 'band') q = e.kind === 'F' ? [m[0] + (m[0] > 1 ? -1.6 : 1.6), m[1]] : [m[0], m[1] - 2.6];
      else { const v = [c[0] - m[0], c[1] - m[1]], l = Math.hypot(...v) || 1, r = e.kind === 'E' ? 2.2 : 2.4; q = [m[0] + v[0] / l * r, m[1] + v[1] / l * r]; }
      const [x, y] = T(k, q);
      s += `<circle class="tg" cx="${x}" cy="${y}" r="1.35" style="fill:var(${KIND[e.kind][2]})"/><text class="tt" x="${x}" y="${y}">${KIND[e.kind][0]}</text>`;
    }
    const [nx, ny] = k === 'band' ? T(k, [P.band.total / 2, S.band + 3]) : T(k, [0, P.Y.knee + 6]);
    s += `<text class="nm" x="${nx}" y="${ny}">${pc.name}</text>`;
  }
  // ウエストバンドの目印（脇・後ろ中心）
  { const mk = P.band.marks, names = ['前中心', '左脇', '', '後ろ中心', '', '右脇', '前中心'];
    mk.forEach((x, i) => { if (!names[i]) return; const [a, b] = T('band', [x, 0]); s += `<text class="dm" x="${a}" y="${b + 2.4}">${names[i]}</text>`; }); }
  // 寸法
  { const bF = bbox('frontL'), [ax, ay] = T('frontL', [bF[0], P.Y.crotch - 2.2]), [bx] = T('frontL', [bF[2], 0]);
    s += `<path class="ar" d="M${ax} ${ay}H${bx}"/><text class="dm" x="${(ax + bx) / 2}" y="${ay + 2.2}">わたり ${f1(P.F.w.thigh)}</text>`;
    const bB = bbox('backR'), [lx, ly0] = T('backR', [bB[2] + 2.5, 0]), [, ly1] = T('backR', [0, P.Y.hem]);
    s += `<path class="ar" d="M${lx} ${ly0}V${ly1}"/><text class="dm" x="${lx + 1}" y="${(ly0 + ly1) / 2}" transform="rotate(90 ${lx + 1} ${(ly0 + ly1) / 2})">パンツ丈 ${S.length}</text>`; }
  for (const p of P.pins) { const [x, y] = T(p.piece, p.at); s += `<circle class="pin" cx="${x}" cy="${y}" r=".85"><title>${p.label}</title></circle>`; }
  const [sx, sy] = [x1 - 14, y0 + 6]; s += `<path class="ar" d="M${sx} ${sy}h10M${sx} ${sy - .6}v1.2M${sx + 10} ${sy - .6}v1.2"/><text class="dm" x="${sx + 5}" y="${sy - .9}">10cm</text>`;
  el.innerHTML = s;
}
const centroid = p => [p.reduce((a, q) => a + q[0], 0) / p.length, p.reduce((a, q) => a + q[1], 0) / p.length];

/* ---------- 表示切替 ---------- */
let three = null;
document.querySelectorAll('.views button').forEach(b => b.onclick = () => {
  document.querySelectorAll('.views button').forEach(x => x.setAttribute('aria-pressed', x === b));
  $('flat').hidden = b.dataset.p !== 'flat'; $('solid').hidden = b.dataset.p !== 'solid';
  if (b.dataset.p === 'solid') init3D();
});
$('showMesh').onchange = () => { drawFlat(); if (three) build3D(); };
$('showThread').onchange = $('showPin').onchange = $('showFlesh').onchange = () => { if (three) build3D(); };
$('copy').onclick = async () => {
  try { await navigator.clipboard.writeText($('json').textContent); $('copyO').textContent = 'コピーしました'; }
  catch (e) { $('copyO').textContent = 'コピーできませんでした。下の「JSON を見る」から選んでください'; }
};

/* ---------- 3D ---------- */
async function init3D() {
  if (three) return;
  three = 'loading';
  try {
    const THREE = await import('three');
    const { OrbitControls } = await import('three/addons/controls/OrbitControls.js');
    const { CSS2DRenderer, CSS2DObject } = await import('three/addons/renderers/CSS2DRenderer.js');
    const { buildBody } = await import('body');
    const stage = $('solid');
    const renderer = new THREE.WebGLRenderer({ antialias: true }); renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    stage.prepend(renderer.domElement);
    const labR = new CSS2DRenderer(); labR.domElement.style.cssText = 'position:absolute;inset:0;pointer-events:none'; stage.appendChild(labR.domElement);
    const scene = new THREE.Scene(), cam = new THREE.PerspectiveCamera(32, 1, 1, 3000);
    const ctl = new OrbitControls(cam, renderer.domElement); ctl.enableDamping = true;
    scene.add(new THREE.HemisphereLight(0xffffff, 0x8c8577, 1.6));
    const sun = new THREE.DirectionalLight(0xffffff, 1.7); sun.position.set(80, 260, 160); scene.add(sun);
    const bk = new THREE.DirectionalLight(0xffffff, .9); bk.position.set(-100, 180, -200); scene.add(bk);
    const G = buildBody(); scene.add(G.root);
    const ARM0 = { elev: 14, plane: 0, rot: 0, elbow: 12, pron: 0, wflex: 0, wdev: 0, grip: .25, index: .2, thumb: .3, order: 'tip' };
    G.pose({ px: 0, py: 91.5, pz: 0, pyaw: 0, ptilt: 0, pobl: 0, lumb: 0, stance: 0, width: 19, heelL: 0, heelR: 0, yawL: 7, yawR: -7,
      flex: 0, bend: 0, twist: 0, nod: 0, turn: 0, jaw: 0, shrug: 0, prot: 0, R: { ...ARM0 }, L: { ...ARM0 },
      footL: { x: 9.5, z: 13.8, yaw: 7, heel: 0 }, footR: { x: -9.5, z: 13.8, yaw: -7, heel: 0 } });
    G.root.updateMatrixWorld(true);
    const garment = new THREE.Group(); scene.add(garment);
    let grid;
    const theme = () => {
      scene.background = new THREE.Color(getComputedStyle(document.body).backgroundColor);
      if (grid) scene.remove(grid);
      const gc = new THREE.Color(getComputedStyle($('load')).color);
      grid = new THREE.GridHelper(200, 40, gc, gc); grid.material.transparent = true; grid.material.opacity = .35; scene.add(grid);
      if (three && three.G) build3D();
    };
    three = { THREE, CSS2DObject, scene, garment, G };
    theme();
    new MutationObserver(theme).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    matchMedia('(prefers-color-scheme: dark)').addEventListener('change', theme);
    cam.position.set(170, 130, 300); ctl.target.set(0, 62, 0);
    $('load').style.opacity = 0;
    build3D();
    const resize = () => { const w = stage.clientWidth, h = stage.clientHeight; if (!w || !h) return; renderer.setSize(w, h, false); labR.setSize(w, h); cam.aspect = w / h; cam.updateProjectionMatrix(); };
    new ResizeObserver(resize).observe(stage); resize();
    const loop = () => { ctl.update(); renderer.render(scene, cam); labR.render(scene, cam); requestAnimationFrame(loop); };
    loop();
  } catch (e) { three = null; $('load').textContent = '3Dを表示できませんでした：' + e.message; }
}

// 肉の厚み：高さごとの楕円をつないだ筒（胴と左右の脚）
function fleshMeshes(THREE, G, mat) {
  const V = (x, y, z) => new THREE.Vector3(x, y, z), out = [], mu = S.muscle;
  const tube = rings => {
    const n = 28, pos = [], idx = [];
    for (const r of rings) for (let i = 0; i < n; i++) { const t = i / n * Math.PI * 2; pos.push(r.c.x + r.a * Math.sin(t), r.c.y, r.c.z + r.dz + r.b * Math.cos(t)); }
    for (let j = 0; j < rings.length - 1; j++) for (let i = 0; i < n; i++) {
      const a = j * n + i, b = j * n + (i + 1) % n, c = a + n, d = b + n; idx.push(a, c, b, b, c, d);
    }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
    return new THREE.Mesh(g, mat);
  };
  const ring = (k, c, sc = 1) => { const s = section(k, mu); return { c, a: s.a * sc, b: s.b * sc, dz: s.dz }; };
  const pel = (x, y, z) => G.pelvis.localToWorld(V(x, y - 94, z));
  out.push(tube([ring('waist', pel(0, 109, .8), .97), ring('waist', pel(0, 103, .8)), ring('hip', pel(0, 92, -.1), .97), ring('hip', pel(0, 86, -.1)), ring('hip', pel(0, 81, -.1), .9)]));
  for (const s of [1, -1]) {
    const L = G.legs[s], hip = L.femur.getWorldPosition(V()), knee = L.tibia.getWorldPosition(V()), ank = L.rear.getWorldPosition(V());
    const at = (y, a, b) => a.clone().lerp(b, (a.y - y) / (a.y - b.y));
    const th = y => at(y, hip, knee).add(V(s * 1.2, 0, 0)), sh = y => at(y, knee, ank);
    const mix = (k1, k2, t, c) => { const a = section(k1, mu), b = section(k2, mu); return { c, a: a.a + (b.a - a.a) * t, b: a.b + (b.b - a.b) * t, dz: a.dz + (b.dz - a.dz) * t }; };
    out.push(tube([ring('thigh', th(83), 1.08), ring('thigh', th(79)), mix('thigh', 'knee', .45, th(62)), ring('knee', knee.clone().setY(48)), mix('knee', 'calf', .7, sh(40)),
      ring('calf', sh(34)), mix('calf', 'ankle', .6, sh(22)), ring('ankle', sh(10))]));
  }
  return out;
}

function build3D() {
  if (!three || !three.G) return;
  const { THREE, CSS2DObject, garment, G } = three;
  for (const o of [...garment.children]) { garment.remove(o); o.traverse(x => { x.geometry?.dispose(); if (x.element) x.element.remove(); }); }
  const col = v => new THREE.Color(css(v));
  if ($('showFlesh').checked) {
    const fm = new THREE.MeshStandardMaterial({ color: col('--flesh'), transparent: true, opacity: .28, roughness: .8, depthWrite: false, side: THREE.DoubleSide });
    for (const m of fleshMeshes(THREE, G, fm)) garment.add(m);
  }
  // 型紙を骨格のまわりに仮に並べる：前後のパンツは脚を囲む円柱、ウエストバンドは腰を囲む楕円の輪
  const g = P.g, legX = 10, zc = -2.5, wH = S.waistH;
  const Rf = g.thigh.a + g.hip.dz * 0 + 8, Rb = Rf + 2;
  const A = g.hip.a + 5, B = g.hip.b + 5, tot = P.band.total;
  const place = {
    frontL: ([x, y]) => new THREE.Vector3(legX + Rf * Math.sin(x / Rf), wH + y, zc + Rf * Math.cos(x / Rf)),
    frontR: ([x, y]) => new THREE.Vector3(-legX + Rf * Math.sin(x / Rf), wH + y, zc + Rf * Math.cos(x / Rf)),
    backR: ([x, y]) => new THREE.Vector3(-legX - Rb * Math.sin(x / Rb), wH + y, zc - Rb * Math.cos(x / Rb)),
    backL: ([x, y]) => new THREE.Vector3(legX - Rb * Math.sin(x / Rb), wH + y, zc - Rb * Math.cos(x / Rb)),
    band: ([x, y]) => { const t = x / tot * Math.PI * 2, c = Math.cos(t), tilt = c > 0 ? -S.frontDrop * c : -S.backRise * c;
      return new THREE.Vector3(A * Math.sin(t), wH + 6 + y + tilt, zc + B * c); },
  };
  const clothM = new THREE.MeshStandardMaterial({ color: col('--cloth'), side: THREE.DoubleSide, transparent: true, opacity: .42, roughness: .9, depthWrite: false });
  const wireM = new THREE.LineBasicMaterial({ color: col('--cloth'), transparent: true, opacity: .3 });
  const W = {};
  for (const k in M.pieces) {
    const mp = M.pieces[k], pos = mp.verts.map(p => place[k](p)); W[k] = pos;
    const geo = new THREE.BufferGeometry().setFromPoints(pos); geo.setIndex(mp.tris.flat()); geo.computeVertexNormals();
    garment.add(new THREE.Mesh(geo, clothM));
    if ($('showMesh').checked) garment.add(new THREE.LineSegments(new THREE.WireframeGeometry(geo), wireM));
    for (const [id] of P.pieces[k].ring) {
      const e = P.edges[id], idx = mp.edgeIdx[id];
      garment.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(idx.map(i => pos[i])), new THREE.LineBasicMaterial({ color: e.kind === 'open' ? col('--ink') : col(KIND[e.kind][2]) })));
    }
    const c = k === 'band' ? [tot * .5, S.band + 2] : [0, P.Y.knee + 6], d = document.createElement('div'); d.className = 'lab'; d.textContent = P.pieces[k].name;
    const o = new CSS2DObject(d); o.position.copy(place[k](c)); garment.add(o);
  }
  if ($('showThread').checked) for (const s of M.seams) {
    const v = [];
    for (const [a, b] of s.pairs) v.push(W[s.pa][a], W[s.pb][b]);
    const kind = P.edges[s.a].kind, m = new THREE.LineBasicMaterial({ color: col(KIND[kind][2]), transparent: true, opacity: hiKind && hiKind !== kind ? .12 : .8 });
    garment.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(v), m));
  }
  if ($('showPin').checked) {
    const bone = { crestL: [13.6, 9.2, -2.6], crestR: [-13.6, 9.2, -2.6], sacrum: [0, 3.9, -9.8] };
    const v = [], sg = new THREE.SphereGeometry(.7, 12, 8), sm = new THREE.MeshBasicMaterial({ color: col('--red') });
    for (const p of P.pins) {
      const a = place[p.piece](p.at), b = G.pelvis.localToWorld(new THREE.Vector3(...bone[p.bone]));
      v.push(a, b); const s = new THREE.Mesh(sg, sm); s.position.copy(a); garment.add(s);
    }
    garment.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(v), new THREE.LineDashedMaterial({ color: col('--red'), dashSize: 1.2, gapSize: .8 })).computeLineDistances());
  }
}

update();
let lastAsp = 0;
new ResizeObserver(() => { const el = $('pv'), a = el.clientWidth / el.clientHeight < 1.25; if (a !== lastAsp) { lastAsp = a; drawFlat(); } }).observe($('pv'));
