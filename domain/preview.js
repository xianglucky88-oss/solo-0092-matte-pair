import { composite } from './composite.js';
import { writeRgba } from './encode.js';
export function replaceBackground(result, background) {
  const pixels = new Uint8ClampedArray(result.rgba.length);
  result.alpha.forEach((alpha, i) => {
    writeRgba(pixels, 4 * i, composite(result.linear.subarray(i * 3, i * 3 + 3), background, alpha));
  });
  return pixels;
}
