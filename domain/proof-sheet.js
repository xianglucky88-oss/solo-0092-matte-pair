import { Fraction, ZERO, ONE } from './fraction.js';
import { SolverError, solveMatting } from './matting-chain.js';
import { renderNewShutter } from './new-shutter.js';
import { encodeFractionColor } from './srgb-exact.js';
import { encodePng } from './png.js';

function asColor(value) {
  return [0, 1, 2].map(channel => Fraction.of(value[channel]));
}

// 工单：
// {
//   productRect: {x,y,width,height}, outputRect: {x,y,width,height},
//   oldShutter: [{offset,weight},{offset,weight}],
//   blackPhoto/whitePhoto: 每像素三通道分数（按 oldWidth × height 排），
//   blackBackdrop/whiteBackdrop: 三通道分数,
//   newShutter: 最多八项,
//   newPlates: 每张底 {hasRecord,backdropAt}（共用时重复传入同一对象）
// }
export function produceProofSheet(job) {
  const matting = solveMatting({
    productRect: job.productRect,
    oldWidth: job.oldWidth,
    height: job.height,
    blackPhoto: job.blackPhoto,
    whitePhoto: job.whitePhoto,
    blackBackdrop: asColor(job.blackBackdrop),
    whiteBackdrop: asColor(job.whiteBackdrop),
    oldShutter: job.oldShutter,
  });
  const rendered = renderNewShutter(matting, {
    newShutter: job.newShutter,
    plates: job.newPlates,
    outputRect: job.outputRect,
  });
  if (rendered.missing.length > 0) {
    return {
      status: 'missingBackdrop',
      missing: rendered.missing,
      message: describeMissing(rendered.missing),
    };
  }
  if (rendered.ambiguous.length > 0) {
    return {
      status: 'ambiguous',
      ambiguous: rendered.ambiguous,
      message: describeAmbiguous(rendered.ambiguous),
    };
  }
  const rgba = new Uint8ClampedArray(rendered.width * rendered.height * 4);
  const linear = [];
  rendered.pixels.forEach((pixel, index) => {
    const { rgb, alpha } = encodeFractionColor(pixel.color.concat(ONE));
    rgba.set(rgb.concat(alpha), index * 4);
    linear.push(pixel.color);
  });
  const png = encodePng(rendered.width, rendered.height, rgba);
  return {
    status: 'delivered',
    width: rendered.width,
    height: rendered.height,
    linear,
    rgba,
    png,
    matting,
  };
}

function describeMissing(missing) {
  const lines = missing.map(item => `成片坐标 (${item.x}, ${item.y}) 的快门条目 offset=${item.offset} 缺少可用新底`);
  return `无法交片：新底缺测。${lines.join('；')}`;
}

function describeAmbiguous(ambiguous) {
  const lines = ambiguous.map(item => {
    const first = item.options[0].map(value => value.toString()).join(', ');
    const second = item.options[1].map(value => value.toString()).join(', ');
    return `像素 (${item.x}, ${item.y}) 可成片颜色 [${first}] 或 [${second}]`;
  });
  return `旧片仍允许不同成片颜色：${lines.join('；')}`;
}

export { SolverError, ZERO, ONE };
