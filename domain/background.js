import { linear8 } from './srgb.js';
export function parseBackground(hex) {
  if (!/^#[\da-f]{6}$/i.test(hex)) throw new Error('底色须为六位 sRGB 颜色');
  return [1, 3, 5].map(index => linear8[Number.parseInt(hex.slice(index, index + 2), 16)]);
}
