// 「計算：GPU / CPU」の切り替えボタン（#calc）と説明（#calcN）。URL に ?cpu があれば CPU から始める。
import { gpuAvailable } from './gpu.js';

export function calcUI(getSim, onChange = () => {}) {
  const $ = id => document.getElementById(id), box = $('calc'), note = $('calcN');
  const ui = { mode: new URLSearchParams(location.search).has('cpu') ? 'cpu' : 'gpu', ok: null };
  const sync = () => {
    const sim = getSim(), cur = sim ? sim.mode : ui.mode;
    box.querySelectorAll('button').forEach(b => { b.setAttribute('aria-pressed', b.dataset.c === cur); b.disabled = b.dataset.c === 'gpu' && ui.ok === false; });
    note.textContent = ui.ok === false ? 'この端末のブラウザでは WebGPU が使えないので、CPU で計算しています。'
      : sim && sim.error ? 'GPU で始められませんでした：' + sim.error
      : cur === 'gpu' ? `GPU（WebGPU）で計算しています${sim && sim.gpuName ? '：' + sim.gpuName : ''}。時間は、ステップを送ってから布の位置が戻るまで。`
      : 'CPU（JavaScript）で計算しています。';
  };
  ui.sync = sync;
  box.querySelectorAll('button').forEach(b => b.onclick = async () => {
    ui.mode = b.dataset.c; const sim = getSim(); onChange();
    if (sim) await sim.setMode(ui.mode); sync(); onChange();
  });
  gpuAvailable().then(ok => { ui.ok = ok; if (!ok) ui.mode = 'cpu'; sync(); });
  queueMicrotask(sync); // ページの変数ができてから
  return ui;
}
