// 体の当たり形状：「肉のパーツ」（three/flesh/flesh.js の collider）に、肉の部品のない所（手のひら・足・床）を足したもの。
// どの服もこの一つの体に当たる。服の側は体の作り方を知らない。
// 単位 cm。Three.js と骨格（G）と肉（F = createFlesh の戻り値）は呼ぶ側から受け取る。

export function createBodyCollider(THREE, G, F) {
  const V3 = THREE.Vector3, C = F.collider;
  // 骨の一覧：肉の部品の骨（番号はそのまま）＋手と足の骨
  const bones = C.bones.slice(), boneIx = o => { let i = bones.indexOf(o); if (i < 0) { i = bones.length; bones.push(o); } return i; };

  // 太さの変わるカプセル（骨の局所座標の2点＋半径）
  const caps = [];
  const cap = (B, a, ra, b, rb) => caps.push({ B, bi: boneIx(B), la: a, lb: b, ra, rb, A: new V3(), Bw: new V3() });
  for (const sd of [1, -1]) {
    const S = G.side[sd], H = S.hand, L = G.legs[sd], R = L.rear;
    // 手のひら：小指側・中・人差し指側の3本と、親指の付け根のふくらみ。まわり約21cmで、袖口はここを抜けない
    const hl = (x, y, z) => new V3(sd * x, y, z);
    cap(H, hl(.25, -2.4, 2.3), 1.8, hl(.35, -8.8, 2.4), 1.8);
    cap(H, hl(.25, -2.4, .2), 1.8, hl(.35, -9.2, .3), 1.8);
    cap(H, hl(.25, -2.4, -2.1), 1.7, hl(.35, -8.4, -2.3), 1.7);
    cap(H, hl(-.6, -2.0, 2.4), 1.7, hl(-.7, -5.2, 3.6), 1.7);
    // 足：足首 → かかと → 母指球
    const heel = new V3(0, -4.2, -3.5), ball = new V3(-sd * .8, -5.2, 13);
    cap(R, new V3(0, -1, 0), 4, heel, 3.4);
    cap(R, heel, 3.4, ball, 2.6);
  }
  const FLOOR = 0;

  function update() {
    C.update();
    for (const c of caps) { c.A.copy(c.la); c.B.localToWorld(c.A); c.Bw.copy(c.lb); c.B.localToWorld(c.Bw); }
  }
  // 太さの変わるカプセルの表面からの距離と外向き
  const K = { d: 0, nx: 0, ny: 0, nz: 0 };
  function capHit(c, x, y, z) {
    const A = c.A, B = c.Bw, bx = B.x - A.x, by = B.y - A.y, bz = B.z - A.z, bl = bx * bx + by * by + bz * bz;
    let t = bl ? ((x - A.x) * bx + (y - A.y) * by + (z - A.z) * bz) / bl : 0; t = t < 0 ? 0 : t > 1 ? 1 : t;
    const dx = x - A.x - bx * t, dy = y - A.y - by * t, dz = z - A.z - bz * t, dl = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1e-9;
    K.d = dl - (c.ra + (c.rb - c.ra) * t); K.nx = dx / dl; K.ny = dy / dl; K.nz = dz / dl;
    return K;
  }
  // [骨の番号, 表面からの距離]
  function nearest(x, y, z) {
    let [bi, bd] = C.nearest(x, y, z);
    for (const c of caps) { const k = capHit(c, x, y, z); if (k.d < bd) { bd = k.d; bi = c.bi; } }
    return [bi, bd];
  }
  // いちばん近い表面：out.bi, out.d と外向き out.nx, ny, nz
  function surface(x, y, z, out) {
    C.surface(x, y, z, out);
    for (const c of caps) { const k = capHit(c, x, y, z); if (k.d < out.d) { out.d = k.d; out.bi = c.bi; out.nx = k.nx; out.ny = k.ny; out.nz = k.nz; } }
    return out;
  }
  // pos[j..j+2] を体から margin より外へ押し出す。押したら true
  const tmp = new Float32Array(3);
  function push(pos, j, margin) {
    let moved = C.push(pos, j, margin);
    for (const c of caps) {
      const k = capHit(c, pos[j], pos[j + 1], pos[j + 2]);
      if (k.d >= margin) continue;
      const s = margin - k.d; pos[j] += k.nx * s; pos[j + 1] += k.ny * s; pos[j + 2] += k.nz * s; moved = true;
    }
    if (pos[j + 1] < FLOOR + margin) { pos[j + 1] = FLOOR + margin; moved = true; }
    return moved;
  }
  // 点を体の外へ（何度か）押し出した位置
  function outside(p, margin, n = 4) { tmp[0] = p.x; tmp[1] = p.y; tmp[2] = p.z; for (let k = 0; k < n; k++) if (!push(tmp, 0, margin)) break; return p.set(tmp[0], tmp[1], tmp[2]); }
  // 手首：手首の位置と、手の向き（袖口の止まりに使う）
  function wrist(sd) {
    const S = G.side[sd], w = S.hand.getWorldPosition(new V3());
    const ax = S.hand.localToWorld(new V3(0, -1, 0)).sub(w).normalize();
    return { w, ax, elbow: S.elbow.getWorldPosition(new V3()) };
  }
  // 胴の肉の、その高さの輪（中心と半径の表）。肉がなければ null
  function section(y) {
    const T = F.parts.torso?.[0]; if (!T) return null;
    let best = null, bd = Infinity; for (const r of T.rings) { const d = Math.abs(r.C.y - y); if (d < bd) { bd = d; best = r; } }
    return best;
  }
  return { bones, update, nearest, surface, push, outside, wrist, section, caps, flesh: F, FLOOR };
}
