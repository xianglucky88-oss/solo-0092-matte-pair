import { linear8 } from './srgb.js';
export function readLinear(image, offset) {
  return [linear8[image.pixels[offset]], linear8[image.pixels[offset + 1]], linear8[image.pixels[offset + 2]]];
}
