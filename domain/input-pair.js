import { validateSize } from './bounds.js';
export function validatePair(first, second) {
  if (first.width !== second.width || first.height !== second.height) throw new Error('两张图像须尺寸一致并按像素对齐');
  validateSize(first.width, first.height);
  for (const image of [first, second]) {
    if (image.pixels.length !== image.width * image.height * 4) throw new Error('图像数据长度与尺寸不匹配');
    for (let i = 3; i < image.pixels.length; i += 4) if (image.pixels[i] !== 255) throw new Error('输入须为叠在已知底色上的不透明图像');
  }
  return first.width * first.height;
}
