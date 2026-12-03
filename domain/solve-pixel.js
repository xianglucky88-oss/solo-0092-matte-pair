import { recoverAlpha } from './alpha.js';
import { recoverForeground } from './foreground.js';
import { residual } from './residual.js';
export function solvePixel(first, second, setup) {
  const alpha = recoverAlpha(first, second, setup);
  const foreground = recoverForeground(first, second, setup, alpha);
  const error = residual(first, second, foreground, alpha, setup);
  return { alpha, foreground, error };
}
