import { parseBackground } from './background.js';
import { writeRgba } from './encode.js';

export const filmSampleBackgrounds = {
  captures: ['#1a1a20', '#c8c8cc', '#585868', '#98989c'],
  verifications: ['#404050', '#e0e0e4'],
  posters: ['#505058', '#78787c'],
};

function fieldAt(x, y, width, height) {
  const u = (y * width + x) / (width * height - 1);
  return [0, 1, 2].map(channel => ({
    transmission: 0.25 + 0.35 * u,
    color: Math.min(0.9, 0.03 + 0.05 * channel + 0.2 * u),
  }));
}

function layeredFields(width, height) {
  return Array.from({ length: width * height }, (_, index) => fieldAt(index % width, Math.floor(index / width), width, height));
}

export function filmSamples(width = 120, height = 80) {
  const fields = layeredFields(width, height);
  const build = hex => {
    const background = parseBackground(hex);
    const image = { width, height, pixels: new Uint8ClampedArray(width * height * 4) };
    for (let index = 0; index < width * height; index += 1) {
      const composed = fields[index].map((entry, channel) => entry.transmission * background[channel] + entry.color);
      writeRgba(image.pixels, index * 4, composed);
    }
    return { background, image };
  };
  return {
    captures: filmSampleBackgrounds.captures.map(build),
    verifications: filmSampleBackgrounds.verifications.map(build),
    posters: filmSampleBackgrounds.posters.map(parseBackground),
    captureTolerance: 0.003,
    deliveryTolerance: 0.004,
    width,
    height,
  };
}
