import { encode8 } from './srgb.js';
import { clamp } from './bounds.js';
export function writeRgba(pixels, offset, color, alpha = 1) {
  for (let c = 0; c < 3; c += 1) pixels[offset + c] = encode8(color[c]);
  pixels[offset + 3] = Math.round(clamp(alpha) * 255);
}
