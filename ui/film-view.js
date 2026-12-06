import { encode8, linear8 } from '../domain/srgb.js';

export function hex(color) {
  return `#${color.map(value => encode8(Math.max(0, Math.min(1, value))).toString(16).padStart(2, '0')).join('')}`;
}

export function filmPreview(result, background) {
  const pixels = new Uint8ClampedArray(result.count * 4);
  for (let index = 0; index < result.count; index += 1) {
    for (let channel = 0; channel < 3; channel += 1) {
      const value = background[channel] * result.transmission[index * 3 + channel] + result.color[index * 3 + channel];
      pixels[index * 4 + channel] = encode8(Math.max(0, Math.min(1, value)));
    }
    pixels[index * 4 + 3] = 255;
  }
  return pixels;
}

export function normalPreview(version, background) {
  const pixels = new Uint8ClampedArray(version.rgba.length);
  for (let index = 0; index < version.width * version.height; index += 1) {
    const alpha = version.rgba[index * 4 + 3] / 255;
    for (let channel = 0; channel < 3; channel += 1) {
      const value = linear8[version.rgba[index * 4 + channel]] * alpha + background[channel] * (1 - alpha);
      pixels[index * 4 + channel] = encode8(Math.max(0, Math.min(1, value)));
    }
    pixels[index * 4 + 3] = 255;
  }
  return pixels;
}
