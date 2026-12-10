// 布の計算を GPU と CPU で切り替える。ページはこれだけを使う：
//   const sim = createSim(W, body, mode)   // dress と initShape の後に
//   毎コマ：if (sim.canStep()) { 姿勢を決めて sim.step(dt) を何回か; sim.endFrame(); }
//   縫い終わり：await sim.settle()（その間 canStep は false）
//   切り替え：await sim.setMode('gpu' | 'cpu')
// GPU（WebGPU）が使えないときは CPU のまま。
import { createGpuCloth } from './gpu.js';

export function createSim(W, body, mode = 'gpu') {
  let gc = null, want = mode, cur = 'cpu', wait = null, dead = false;
  const s = {
    get mode() { return cur; }, get gpuName() { return gc && gc.name; }, error: '',
    // 1コマの計算の時間（GPU のときは、ステップを送ってから位置が戻るまで）
    get gpuMs() { return gc ? gc.ms : 0; },
    canStep() { return !wait && !(cur === 'gpu' && gc.busy); },
    step(dt) { if (cur === 'gpu') gc.step(dt); else W.step(dt); },
    endFrame() { if (cur === 'gpu') gc.read(); },
    async settle() { await guard(async () => { if (cur === 'gpu') await gc.sync(); W.settle(); if (gc) gc.afterSettle(); }); },
    async setMode(m) {
      want = m;
      await guard(async () => {
        if (m === cur) return;
        if (m === 'gpu') { if (!gc) gc = await createGpuCloth(W, body).catch(e => { s.error = String(e.message || e); console.error(e); return null; });
          if (!gc || dead) return; if (W.list.some(g => g.bound)) gc.afterSettle(); gc.upload(); cur = 'gpu'; }
        else { await gc.sync(); cur = 'cpu'; }
      });
      return cur;
    },
    destroy() { dead = true; if (gc) gc.destroy(); gc = null; cur = 'cpu'; },
  };
  async function guard(fn) { while (wait) await wait; wait = fn(); try { await wait; } finally { wait = null; } }
  s.ready = want === 'gpu' ? s.setMode('gpu') : Promise.resolve('cpu');
  return s;
}
