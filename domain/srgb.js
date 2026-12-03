import { clamp } from './bounds.js';
export function toLinear(channel) {
  return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
}
export function encode8(channel) {
  const value = clamp(channel);
  return Math.round(255 * (value <= 0.0031308 ? 12.92 * value : 1.055 * value ** (1 / 2.4) - 0.055));
}
export const linear8 = Float32Array.from({ length: 256 }, (_, i) => toLinear(i / 255));
