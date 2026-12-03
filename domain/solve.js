import { prepareBackgrounds } from './conditioning.js';
import { readLinear } from './decode.js';
import { writeRgba } from './encode.js';
import { validatePair } from './input-pair.js';
import { solvePixel } from './solve-pixel.js';
export function recover(first, second, backgrounds) {
  const count = validatePair(first, second);
  const setup = prepareBackgrounds(...backgrounds);
  const rgba = new Uint8ClampedArray(count * 4);
  const alpha = new Float32Array(count);
  const linear = new Float32Array(count * 3);
  const errors = new Float32Array(count);
  for (let i = 0; i < count; i += 1) {
    const offset = i * 4;
    const result = solvePixel(readLinear(first, offset), readLinear(second, offset), setup);
    writeRgba(rgba, offset, result.foreground, result.alpha);
    alpha[i] = result.alpha;
    linear.set(result.foreground, i * 3);
    errors[i] = result.error;
  }
  return { width: first.width, height: first.height, rgba, alpha, linear, errors, separation: Math.sqrt(setup.power) };
}
