// 長袖シャツの型紙 — Tシャツの製図（pattern-core = three/tshirt/pattern.js）をそのまま使い、袖を手首まで延ばす。
// 袖丈は袖山の頂点から手首の少し先まで。袖口（18.5cm）は手首（約17cm）より広く、手のひら（親指の付け根まわり約21cm）より狭くする：
// 袖口は留めていない輪だが、手を抜けない。
import { DEFAULTS as T } from 'pattern-core';
export { draft, mesh, toJSON, polyLen, resample } from 'pattern-core';

export const DEFAULTS = {
  ...T,
  length: 68,   // 着丈（長袖はTシャツより少し長く、ズボンの腰に掛かる）
  capH: 10,     // 袖山を少し高く（腕を下ろした姿で袖のしわが減る）
  sleeve: 58,   // 袖丈：肩先から手首まで約55cm＋ゆとり
  taper: 7.6,   // 袖口の細り（片側）。袖幅 33.7 → 袖口 18.5
};
