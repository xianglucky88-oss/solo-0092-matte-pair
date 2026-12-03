import { composite } from './composite.js';
import { difference, dot } from './vector.js';
export function residual(first, second, foreground, alpha, setup) {
  const a = difference(first, composite(foreground, setup.first, alpha));
  const b = difference(second, composite(foreground, setup.second, alpha));
  return Math.sqrt((dot(a, a) + dot(b, b)) / 6);
}
