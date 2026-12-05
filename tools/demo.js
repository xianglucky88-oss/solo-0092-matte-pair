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
import { runReverseProofChecks } from './reverse-proof-check.js';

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

runReverseProofChecks({ writeArtifacts: false });
console.log('通过 · 原双底操作与反序打样验收均已保留');
