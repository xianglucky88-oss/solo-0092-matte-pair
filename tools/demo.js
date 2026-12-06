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
import { filmSampleBackgrounds, filmSamples } from '../domain/film-sample.js';
import { solveFilm } from '../domain/film-solve.js';
import { normalVersion, normalComposite, solveNormalPixel } from '../domain/normal-version.js';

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

const film = filmSamples(8, 6);
const filmModel = { captures: film.captures, verifications: film.verifications, posters: film.posters, captureTolerance: film.captureTolerance, deliveryTolerance: film.deliveryTolerance };
const filmResult = solveFilm(filmModel);
assert.equal(filmResult.status, 'approved');
assert.ok(filmResult.message.includes('重新换底预演'));
for (let i = 0; i < 3; i += 1) assert.ok(filmResult.transmission[i] >= 0 && filmResult.color[i] >= 0);
for (let i = 0; i < 3; i += 1) assert.ok(filmResult.transmission[i] + filmResult.color[i] <= 1 + 1e-9);
console.log('通过 · 彩膜交件在采集与留验误差内获批');
const normal = normalVersion(filmResult, filmModel.posters);
assert.equal(normal.exists, true);
for (let i = 0; i < filmResult.count; i += 1) {
  const alpha = normal.rgba[i * 4 + 3] / 255;
  for (const poster of filmModel.posters) {
    for (let c = 0; c < 3; c += 1) {
      const filmValue = poster[c] * filmResult.transmission[i * 3 + c] + filmResult.color[i * 3 + c];
      const normalValue = normalComposite(normal, i, poster)[c];
      assert.ok(Math.abs(filmValue - normalValue) <= filmModel.deliveryTolerance + 1e-9, '普通版须与彩膜版本在全部海报底色上一致');
    }
  }
  assert.ok(alpha >= 0 && alpha <= 1);
}
console.log('通过 · 普通透明 PNG 在三通道共用单一透明度并通过交件容差');

const narrow = { ...filmModel, posters: ['#e0e4e8', '#101418'].map(parseBackground) };
const deliveryFailure = solveFilm(narrow);
assert.equal(deliveryFailure.status, 'more-backgrounds');
assert.ok(deliveryFailure.message.includes('补更多底色'));
console.log('通过 · 通过留验但海报条件不足时提示补底色');

const shifted = { ...film.verifications[0], image: { ...film.verifications[0].image, pixels: Uint8ClampedArray.from(film.verifications[0].image.pixels) } };
shifted.image.pixels.set([0, 0, 0, 255], 4 * 5);
const failedVerification = solveFilm({ ...filmModel, verifications: [shifted, film.verifications[1]] });
assert.equal(failedVerification.status, 'reshoot');
assert.ok(failedVerification.counts.verification > 0);
console.log('通过 · 留验不符时提示复拍');

const impossible = solveNormalPixel([0.25, 0.2, 0.1], [0.5, 0.6, 0.7], ['#505058', '#78787c', '#a8a8ac'].map(parseBackground), 0.004);
assert.equal(impossible, null);
console.log('通过 · 三通道交件成立但不存在普通版时明确只批准彩膜版本');

assert.throws(() => solveFilm({ ...filmModel, verifications: [{ ...filmModel.verifications[0], background: filmModel.captures[0].background }] }), /不同的底色/);
assert.throws(() => solveFilm({ ...filmModel, captures: filmModel.captures.slice(0, 1) }), /至少需要两张/);
assert.throws(() => solveFilm({ ...filmModel, verifications: [] }), /留一张/);
console.log('通过 · 彩膜入口的照片、留验与底色校验');
