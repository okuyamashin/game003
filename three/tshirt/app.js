// Tシャツの型紙：平面の型紙と、骨格のまわりに並べた3D
import { DEFAULTS, draft, mesh, toJSON, polyLen, resample } from './pattern.js';

const $ = id => document.getElementById(id);
const f1 = v => (Math.round(v * 10) / 10).toFixed(1);
const KIND = { A: ['A', '肩線', '--sA'], B: ['B', '脇線', '--sB'], C: ['C', '前の袖ぐり＝袖山の前', '--sC'], "C'": ['C′', '後ろの袖ぐり＝袖山の後ろ', '--sC2'], D: ['D', '袖下', '--sD'] };
const probe = document.createElement('i'); probe.hidden = true; document.body.appendChild(probe);
const css = v => { probe.style.color = `var(${v})`; return getComputedStyle(probe).color; }; // light-dark() を実際の色に

/* ---------- 寸法 ---------- */
const SPEC = [
  ['chest', '体の胸囲', 76, 120, 1], ['ease', '胸囲のゆとり', 0, 40, 1], ['length', '着丈（頸側点から）', 50, 90, 1],
  ['shoulderW', '肩幅の半分', 15, 26, .5], ['shoulderD', '肩の下がり', 0, 8, .5], ['armhole', '袖ぐりの深さ', 16, 30, .5],
  ['neckW', '衿ぐり幅の半分', 5, 11, .5], ['neckF', '前衿ぐりの深さ', 3, 16, .5], ['neckB', '後ろ衿ぐりの深さ', 1, 6, .5],
  ['capH', '袖山の高さ', 3, 16, .5], ['capEase', '袖山のいせ', 0, 4, .5], ['sleeve', '袖丈', 10, 62, 1], ['taper', '袖口の細り（片側）', 0, 8, .5],
  ['hemFlare', '裾の広がり（片側）', -3, 8, .5], ['spacing', '布の計算点の間隔', 1.5, 4, .5],
];
let S = { ...DEFAULTS };
try { const s = JSON.parse(localStorage.getItem('tshirt-pattern') || 'null'); if (s) for (const k in DEFAULTS) if (typeof s[k] === 'number') S[k] = s[k]; } catch (e) {}
const inputs = {};
for (const [k, label, min, max, step] of SPEC) {
  const d = document.createElement('div'); d.className = 'ctl';
  d.innerHTML = `<label for="c_${k}">${label}</label><output id="c_${k}O"></output><input type="range" id="c_${k}" min="${min}" max="${max}" step="${step}">`;
  $('ctls').appendChild(d);
  const inp = d.querySelector('input'); inputs[k] = inp;
  inp.addEventListener('input', () => { S[k] = +inp.value; update(); });
}
$('reset').onclick = () => { S = { ...DEFAULTS }; update(); };

let P, M, hiKind = null;
function update() {
  for (const k in inputs) { inputs[k].value = S[k]; $('c_' + k + 'O').textContent = (k === 'chest' ? S[k] + '（できあがり ' + (S.chest + S.ease) + '）' : S[k]); }
  try { localStorage.setItem('tshirt-pattern', JSON.stringify(S)); } catch (e) {}
  P = draft(S); M = mesh(P);
  tables(); drawFlat(); if (three) build3D();
  $('json').textContent = JSON.stringify(toJSON(P), null, 1);
}

/* ---------- 表 ---------- */
const SEAMROWS = [['A', 'F.A.L', 'K.A.L', '前', '後'], ['B', 'F.B.L', 'K.B.L', '前', '後'], ['C', 'F.C.L', 'SL.C', '身頃', '袖'], ["C'", 'K.C.L', "SL.C'", '身頃', '袖'], ['D', 'SL.D.f', 'SL.D.b', '前', '後']];
// 全身骨格（three/fullbody/body.js）を自然に立たせて測った値
const SKEL = { snpY: 142.9, shoulderSeam: 12.4, acromion: 35.1, neckRing: 38.8, drop: .2, hip: 91.5 };
function tables() {
  $('seamT').tBodies[0].innerHTML = SEAMROWS.map(([k, a, b, na, nb]) => {
    const la = polyLen(P.edges[a].pts), lb = polyLen(P.edges[b].pts), n = M.seams.find(s => s.a === a).pairs.length, d = lb - la;
    return `<tr data-k="${k}" class="${hiKind === k ? 'on' : ''}"><td><span class="sw" style="background:var(${KIND[k][2]})">${KIND[k][0]}</span>${KIND[k][1]}</td><td>${na} ${f1(la)}</td><td>${nb} ${f1(lb)}</td><td>${Math.abs(d) < .05 ? '0' : (d > 0 ? '+' : '') + f1(d)}</td><td>${n}</td></tr>`;
  }).join('');
  for (const tr of $('seamT').tBodies[0].rows) tr.onclick = () => { hiKind = hiKind === tr.dataset.k ? null : tr.dataset.k; tables(); drawFlat(); if (three) build3D(); };
  const c = M.check;
  $('sew').innerHTML = `縫うと：点 ${c.V}・辺 ${c.E}・三角形 ${c.F}<br>V − E + F = <b>${c.chi}</b>、布の縁の輪 <b>${c.holes}</b>（衿ぐり・裾・袖口×2）<br>`
    + (c.ok ? '<span class="ok">穴が4つ開いた一枚の袋として正しく閉じます。</span>' : `<span class="bad">閉じ方がおかしい（期待は −2 と 4、三つ以上の面が付く辺 ${c.nonManifold}）</span>`);
  const L = P.lens, rows = [
    ['肩線の長さ', L.shoulderSeam, SKEL.shoulderSeam, '頸側点–肩先点'], ['肩幅', L.shoulderWidth, SKEL.acromion, '左右の肩先点の間'],
    ['衿ぐりの周り', L.neckline, SKEL.neckRing, '首の付け根の輪'], ['肩の下がり', S.shoulderD, SKEL.drop, '頸側点と肩先点の高さの差'],
    ['裾の高さ（床から）', SKEL.snpY - S.length, SKEL.hip, '股関節の高さ'],
  ];
  $('cmpT').tBodies[0].innerHTML = rows.map(([n, a, b, w]) => `<tr><td>${n}<br><span class="note" style="margin:0">骨格：${w}</span></td><td>${f1(a)}</td><td>${f1(b)}</td></tr>`).join('');
  $('cmpN').textContent = '骨格の肩線はほぼ水平です（僧帽筋がまだ無いため）。型紙は普通のTシャツと同じく肩を下げてあるので、縫って掛けるときは頸側点を筋肉の厚み分だけ持ち上げるか、型紙の肩を水平に近づけるかを決める必要があります。';
  const pc = M.pieces;
  $('read').innerHTML = `<span>前身頃 ${pc.front.verts.length}点</span><span>後身頃 ${pc.back.verts.length}点</span><span>袖 ${pc.sleeveL.verts.length}点×2</span><span>袖幅 ${f1(L.sleeveWidth)} → 袖口 ${f1(L.sleeveOpening)}</span>`;
}

/* ---------- 平面 ---------- */
function layout() {
  const cw = (S.chest + S.ease) / 4 + Math.max(0, S.hemFlare), gap = 9, sw = P.lens.sleeveWidth / 2 + 2;
  const off = { front: [cw, 0], back: [3 * cw + gap, 0] };
  const sx = 4 * cw + 2 * gap + sw, top = S.sleeve + 7, el = $('pv');
  if (el.clientWidth && el.clientWidth / el.clientHeight < 1.4) { // 縦長の画面：袖は身頃の下に並べる
    const y = -S.length - 12; off.sleeveL = [cw + 2, y]; off.sleeveR = [3 * cw + gap - 2, y];
  } else if (2 * top <= S.length + 14) { off.sleeveL = [sx, 2]; off.sleeveR = [sx, 2 - top]; }
  else { off.sleeveL = [sx, 2]; off.sleeveR = [sx + 2 * sw + 4, 2]; }
  return off;
}
function drawFlat() {
  const off = layout(), pts = [];
  const T = (k, [x, y]) => [x + off[k][0], -(y + off[k][1])];
  for (const k in P.pieces) for (const p of P.pieces[k].outline) pts.push(T(k, p));
  const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
  const x0 = Math.min(...xs) - 6, y0 = Math.min(...ys) - 13, x1 = Math.max(...xs) + 6, y1 = Math.max(...ys) + 14;
  const el = $('pv'); el.setAttribute('viewBox', `${x0} ${y0} ${x1 - x0} ${y1 - y0}`); el.setAttribute('preserveAspectRatio', 'xMidYMid meet');
  const d = p => p.map((q, i) => (i ? 'L' : 'M') + q[0].toFixed(2) + ' ' + q[1].toFixed(2)).join('');
  let s = `<defs><pattern id="g5" width="5" height="5" patternUnits="userSpaceOnUse"><path d="M5 0H0V5" class="gr"/></pattern></defs><rect x="${x0}" y="${y0}" width="${x1 - x0}" height="${y1 - y0}" fill="url(#g5)"/>`;
  const showMesh = $('showMesh').checked;
  for (const k in P.pieces) {
    const pc = P.pieces[k], mp = M.pieces[k];
    s += `<path class="cl" d="${d(pc.outline.map(p => T(k, p)))}Z"/>`;
    if (showMesh) s += `<path class="ms" d="${mp.tris.map(t => d(t.map(i => T(k, mp.verts[i]))) + 'Z').join('')}"/>`;
    for (const [id] of pc.ring) {
      const e = P.edges[id], q = e.pts.map(p => T(k, p));
      if (e.kind === 'open') { s += `<path class="op" d="${d(q)}"/>`; continue; }
      s += `<path class="sm${hiKind === e.kind ? ' hi' : ''}" style="stroke:var(${KIND[e.kind][2]})" d="${d(q)}"/>`;
    }
  }
  // 記号：辺の中点から型紙の内側へ少し入れる
  for (const k in P.pieces) {
    const pc = P.pieces[k], c = centroid(pc.outline);
    for (const [id] of pc.ring) {
      const e = P.edges[id]; if (e.kind === 'open') continue;
      const m = resample(e.pts, 2)[1], v = [c[0] - m[0], c[1] - m[1]], l = Math.hypot(...v) || 1, r = 2.4;
      const [x, y] = T(k, [m[0] + v[0] / l * r, m[1] + v[1] / l * r]);
      s += `<circle class="tg" cx="${x}" cy="${y}" r="1.35" style="fill:var(${KIND[e.kind][2]})"/><text class="tt" x="${x}" y="${y}">${KIND[e.kind][0]}</text>`;
    }
    const [nx, ny] = T(k, [0, k.startsWith('sleeve') ? -S.sleeve * .62 : -S.length * .55]);
    s += `<text class="nm" x="${nx}" y="${ny}">${pc.name}</text>`;
    if (!k.startsWith('sleeve')) {
      const [fx, fy0] = T(k, [0, -(k === 'front' ? S.neckF : S.neckB)]), [, fy1] = T(k, [0, -S.length]);
      s += `<path class="fold" d="M${fx} ${fy0 + 1}V${fy1}"/><text class="dm" x="${fx}" y="${fy1 + 2.6}">中心（わ）</text>`;
    } else {
      const [gx, gy0] = T(k, [0, -1.5]), [, gy1] = T(k, [0, -S.sleeve + 1.5]);
      s += `<path class="ar" d="M${gx} ${gy0}V${gy1}M${gx - .8} ${gy0 + 1.4}L${gx} ${gy0}L${gx + .8} ${gy0 + 1.4}M${gx - .8} ${gy1 - 1.4}L${gx} ${gy1}L${gx + .8} ${gy1 - 1.4}"/>`;
      const fr = P.edges[k === 'sleeveL' ? 'SL.C' : 'SR.C'].pts.at(-1), [tx, ty] = T(k, [fr[0] * .55, -S.capH - 3.2]);
      s += `<text class="dm" x="${tx}" y="${ty}">前</text>`;
    }
  }
  // 寸法
  { const cw = (S.chest + S.ease) / 4, [ax, ay] = T('front', [-cw, -S.armhole - 2]), [bx] = T('front', [cw, 0]);
    s += `<path class="ar" d="M${ax} ${ay}H${bx}"/><text class="dm" x="${(ax + bx) / 2}" y="${ay - .7}">胸幅 ${f1(cw * 2)}（前後で ${f1(cw * 4)}）</text>`;
    const [lx, ly0] = T('back', [-cw - 2.5, 0]), [, ly1] = T('back', [0, -S.length]);
    s += `<path class="ar" d="M${lx} ${ly0}V${ly1}"/><text class="dm" x="${lx - 1}" y="${(ly0 + ly1) / 2}" transform="rotate(-90 ${lx - 1} ${(ly0 + ly1) / 2})">着丈 ${S.length}</text>`; }
  for (const p of P.pins) { const [x, y] = T(p.piece, p.at); s += `<circle class="pin" cx="${x}" cy="${y}" r=".85"><title>${p.label} → 骨格の ${p.bone}</title></circle>`; }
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
$('showThread').onchange = $('showPin').onchange = () => { if (three) build3D(); };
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
    const ARM0 = { elev: 4, plane: 0, rot: 0, elbow: 12, pron: 0, wflex: 0, wdev: 0, grip: .25, index: .2, thumb: .3, order: 'tip' };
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
    cam.position.set(120, 150, 210); ctl.target.set(0, 115, 0);
    $('load').style.opacity = 0;
    build3D();
    const resize = () => { const w = stage.clientWidth, h = stage.clientHeight; if (!w || !h) return; renderer.setSize(w, h, false); labR.setSize(w, h); cam.aspect = w / h; cam.updateProjectionMatrix(); };
    new ResizeObserver(resize).observe(stage); resize();
    const loop = () => { ctl.update(); renderer.render(scene, cam); labR.render(scene, cam); requestAnimationFrame(loop); };
    loop();
  } catch (e) { three = null; $('load').textContent = '3Dを表示できませんでした：' + e.message; }
}

function build3D() {
  if (!three || !three.G) return;
  const { THREE, CSS2DObject, garment, G } = three;
  for (const o of [...garment.children]) { garment.remove(o); o.traverse(x => { x.geometry?.dispose(); if (x.element) x.element.remove(); }); }
  const col = v => new THREE.Color(css(v));
  // 型紙を骨格のまわりに仮に並べる：身頃は胴を囲む円柱、袖は腕の外の縦の面
  const R = 27, zc = -4, y0 = SKEL.snpY + 6, ys = y0 - S.shoulderD + 3;
  const place = {
    front: ([x, y]) => new THREE.Vector3(R * Math.sin(x / R), y0 + y, zc + R * Math.cos(x / R)),
    back: ([x, y]) => new THREE.Vector3(-R * Math.sin(x / R), y0 + y, zc - R * Math.cos(x / R)),
    sleeveL: ([x, y]) => new THREE.Vector3(40, ys + y, -5 - x),
    sleeveR: ([x, y]) => new THREE.Vector3(-40, ys + y, -5 + x),
  };
  const clothM = new THREE.MeshStandardMaterial({ color: col('--cloth'), side: THREE.DoubleSide, transparent: true, opacity: .42, roughness: .9, depthWrite: false });
  const wireM = new THREE.LineBasicMaterial({ color: col('--cloth'), transparent: true, opacity: .35 });
  const W = {};
  for (const k in M.pieces) {
    const mp = M.pieces[k], pos = mp.verts.map(p => place[k](p)); W[k] = pos;
    const g = new THREE.BufferGeometry().setFromPoints(pos); g.setIndex(mp.tris.flat()); g.computeVertexNormals();
    garment.add(new THREE.Mesh(g, clothM));
    if ($('showMesh').checked) garment.add(new THREE.LineSegments(new THREE.WireframeGeometry(g), wireM));
    for (const [id] of P.pieces[k].ring) {
      const e = P.edges[id], idx = mp.edgeIdx[id];
      const lw = new THREE.Line(new THREE.BufferGeometry().setFromPoints(idx.map(i => pos[i])), new THREE.LineBasicMaterial({ color: e.kind === 'open' ? col('--ink') : col(KIND[e.kind][2]) }));
      garment.add(lw);
    }
    const c = centroid(P.pieces[k].outline), d = document.createElement('div'); d.className = 'lab'; d.textContent = P.pieces[k].name;
    const o = new CSS2DObject(d); o.position.copy(place[k](c)); garment.add(o);
  }
  if ($('showThread').checked) for (const s of M.seams) {
    const v = [];
    for (const [a, b] of s.pairs) v.push(W[s.pa][a], W[s.pb][b]);
    const kind = P.edges[s.a].kind, m = new THREE.LineBasicMaterial({ color: col(KIND[kind][2]), transparent: true, opacity: hiKind && hiKind !== kind ? .15 : .8 });
    garment.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(v), m));
  }
  if ($('showPin').checked) {
    const v = [], red = col('--red'), sg = new THREE.SphereGeometry(.7, 12, 8), sm = new THREE.MeshBasicMaterial({ color: red });
    for (const p of P.pins) {
      const a = place[p.piece](p.at), b = G.pins[p.bone].getWorldPosition(new THREE.Vector3());
      v.push(a, b); const s = new THREE.Mesh(sg, sm); s.position.copy(a); garment.add(s);
    }
    garment.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(v), new THREE.LineDashedMaterial({ color: red, dashSize: 1.2, gapSize: .8 })).computeLineDistances());
  }
}

update();
let lastAsp = 0;
new ResizeObserver(() => { const el = $('pv'), a = el.clientWidth / el.clientHeight < 1.4; if (a !== lastAsp) { lastAsp = a; drawFlat(); } }).observe($('pv'));
