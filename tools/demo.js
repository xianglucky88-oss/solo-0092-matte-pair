import assert from 'node:assert/strict';
import { parseBackground } from '../domain/background.js';
import { sampleBackgrounds, samplePair } from '../domain/sample.js';
import { recover } from '../domain/solve.js';
import { prepareBackgrounds } from '../domain/conditioning.js';
import { solvePixel } from '../domain/solve-pixel.js';
import { composite } from '../domain/composite.js';
import { inspectPixel } from '../domain/probe.js';
import { summarize } from '../domain/diagnostics.js';
import { replaceBackground } from '../domain/preview.js';
import { diagnosticPixels } from '../domain/diagnostic-view.js';
import { linear8, encode8 } from '../domain/srgb.js';
import { registerReshoot, recommendBoard, recoverReshoot } from '../domain/reshoot.js';

for (let i = 0; i < 256; i += 1) assert.equal(encode8(linear8[i]), i);
const backgrounds = sampleBackgrounds.map(parseBackground);
const setup = prepareBackgrounds(...backgrounds);
const color = [0.12, 0.46, 0.87];
for (const alpha of [0, 0.25, 0.7, 1]) {
  const inputs = backgrounds.map(background => composite(color, background, alpha));
  const pixel = solvePixel(...inputs, setup);
  assert.ok(Math.abs(pixel.alpha - alpha) < 1e-10);
  if (alpha > 0) for (let c = 0; c < 3; c += 1) assert.ok(Math.abs(pixel.foreground[c] - color[c]) < 1e-10);
  assert.ok(pixel.error < 1e-10);
}
console.log('通过 · sRGB 字节往返与精确合成反解');
const [first, second] = samplePair(100, 75);
const result = recover(first, second, backgrounds);
assert.deepEqual(inspectPixel(result, 0, 0).rgb, [0, 0, 0]);
assert.equal(inspectPixel(result, 0, 0).alpha, 0);
assert.ok(inspectPixel(result, 55, 34).alpha > 0.1);
assert.ok(summarize(result.errors, 0.015).max < 0.015);
assert.deepEqual(recover(second, first, backgrounds.toReversed()).rgba, result.rgba);
console.log('通过 · 量化照片、输入对换和透明复原');
const green = replaceBackground(result, parseBackground('#426c60'));
assert.deepEqual(Array.from(green.slice(0, 4)), [66, 108, 96, 255]);
assert.deepEqual(Array.from(diagnosticPixels(result, 'alpha', 0.01).slice(0, 4)), [0, 0, 0, 255]);
const contaminated = { ...second, pixels: Uint8ClampedArray.from(second.pixels) };
contaminated.pixels.set([0, 255, 0, 255]);
assert.ok(summarize(recover(first, contaminated, backgrounds).errors, 0.05).flagged > 0);
console.log('通过 · 独立预览底色与残差识别');
assert.throws(() => recover(first, { ...second, width: 50 }, backgrounds), /尺寸/);
assert.throws(() => recover(first, second, [backgrounds[0], backgrounds[0]]), /接近/);
contaminated.pixels[3] = 0;
assert.throws(() => recover(first, contaminated, backgrounds), /不透明/);
console.log('通过 · 失配、近同色与含透明输入验证');

const reshootEdges = [0, 0.25, 0.5, 0.75, 1];
const reshootCase = registerReshoot({
  width: 2,
  height: 1,
  pixels: [5 / 8, 3 / 8, 1 / 2, 5 / 8, 3 / 8, 3 / 8],
  originalBackground: [0.5, 0.5, 0.5],
  targetBackground: [0, 0, 0],
  boundaries: [reshootEdges, reshootEdges, reshootEdges],
  candidates: [
    { name: '第一板', rgb: [1, 0.5, 0] },
    { name: '第二板', rgb: [0.25, 0.875, 0.25] },
  ],
});
const reshootPlan = recommendBoard(reshootCase);
assert.equal(reshootPlan.recommendedIndex, 1);
assert.ok(Math.abs(reshootPlan.evaluations[0].score - 0.25) < 1e-12);
assert.ok(Math.abs(reshootPlan.evaluations[1].score - 1 / 6) < 1e-12);
const reshootAccepted = recoverReshoot(reshootCase, 1, [[2, 1, 1], [2, 1, 1]], 1 / 6);
assert.equal(reshootAccepted.ok, true);
assert.ok(Math.abs(reshootAccepted.reports[0].tBounds.upper - 1 / 3) < 1e-12);
const reshootRejected = recoverReshoot(reshootCase, 0, [[3, 1, 1], [3, 1, 0]], 1 / 6);
assert.equal(reshootRejected.ok, false);
assert.equal(reshootRejected.reports[1].status, 'uncertain');
assert.ok(Math.abs(reshootRejected.reports[1].range.width - 0.25) < 1e-12);
console.log('通过 · 一次补拍选板推荐、限值拦截与中点实底预览');
