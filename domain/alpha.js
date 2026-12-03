import { clamp } from './bounds.js';
import { difference, dot } from './vector.js';
export function recoverAlpha(first, second, setup) {
  const transparency = dot(difference(first, second), setup.delta) / setup.power;
  return 1 - clamp(transparency);
}
