import { clamp } from './bounds.js';
import { mean } from './vector.js';
export function recoverForeground(first, second, setup, alpha) {
  if (alpha <= 0) return [0, 0, 0];
  return mean(first, second).map((value, i) => clamp((value - (1 - alpha) * setup.average[i]) / alpha));
}
