import { composite } from './composite.js';
import { parseBackground } from './background.js';
import { writeRgba } from './encode.js';
export const sampleBackgrounds = ['#132733', '#e5d7b8'];
export function samplePair(width = 460, height = 320) {
  const backgrounds = sampleBackgrounds.map(parseBackground);
  const [first, second] = backgrounds.map(() => ({ width, height, pixels: new Uint8ClampedArray(width * height * 4) }));
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const u = x / width - 0.5;
      const v = y / height - 0.5;
      const radius = Math.hypot(u, v * 0.8);
      const wave = Math.sin((u + v) * 39) ** 2;
      const alpha = radius < 0.31 ? Math.min(1, (0.31 - radius) * 14) * (0.32 + wave * 0.68) : 0;
      const foreground = [0.21 + wave * 0.6, 0.045 + (v + 0.5) * 0.18, 0.46 + (u + 0.5) * 0.41];
      const offset = (y * width + x) * 4;
      writeRgba(first.pixels, offset, composite(foreground, backgrounds[0], alpha));
      writeRgba(second.pixels, offset, composite(foreground, backgrounds[1], alpha));
    }
  }
  return [first, second];
}
