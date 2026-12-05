import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import {
  analyzeReverseProofs,
  colorsClose,
  findSharedOriginalOrders,
  formatColor,
  PURE_BLUE,
  singleFilmOffset,
} from '../domain/reverse-proof.js';
import { writeRgba } from '../domain/encode.js';
import { encodePng } from './png-writer.js';

const here = dirname(fileURLToPath(import.meta.url));
const artifactDirectory = resolve(here, '../out/reverse-proof');

const ALL_LEVELS = [0, 0.25, 0.5, 1];

function acceptanceScenario() {
  return {
    width: 2,
    height: 1,
    levels: { A: ALL_LEVELS.slice(), B: ALL_LEVELS.slice() },
    calibration: {
      // 片甲两个标定像素同为红色自身分量 1/4。
      A: [
        [0.25, 0, 0],
        [0.25, 0, 0],
      ],
      // 片乙第一点绿色 1/4，第二点红色 1/4。
      B: [
        [0, 0.25, 0],
        [0.25, 0, 0],
      ],
    },
    stack: {
      black: [
        [0.25, 0.125, 0],
        [0.375, 0, 0],
      ],
      white: [
        [0.5, 0.375, 0.25],
        [0.625, 0.25, 0.25],
      ],
    },
  };
}

function assertColor(actual, expected, label) {
  assert.ok(
    colorsClose(actual, expected, 1e-12),
    `${label}: expected ${formatColor(expected)}, got ${formatColor(actual)}`,
  );
}

function expectedOpaqueRgba(colors) {
  const rgba = new Uint8ClampedArray(colors.length * 4);
  colors.forEach((color, index) => writeRgba(rgba, index * 4, color, 1));
  return rgba;
}

function writePreviewPng(filename, rgba, width = 2, height = 1) {
  mkdirSync(artifactDirectory, { recursive: true });
  const png = encodePng(rgba, width, height);
  writeFileSync(resolve(artifactDirectory, filename), png);
  return png;
}

function summarizeCondition(condition) {
  return {
    id: condition.id,
    status: condition.status,
    offset: condition.offset,
    colors: condition.pixels.map(pixel => pixel.possibleColors),
    ambiguities: condition.ambiguities.map(item => ({
      pixel: item.pixel,
      possibleColors: item.possibleColors,
      witnessColors: item.witnessColors,
    })),
  };
}

export function runReverseProofChecks({ writeArtifacts = true } = {}) {
  const scenario = acceptanceScenario();
  const moveBRight = singleFilmOffset('B', 1, 0, '片乙向右一格');

  const baseline = analyzeReverseProofs(scenario, {
    newBackground: PURE_BLUE,
    offsets: [moveBRight],
  });

  assert.equal(baseline.status, 'reverse-proof');
  assert.equal(baseline.originalOrder, 'AB');
  assert.equal(baseline.deliverable, true);
  assert.deepEqual(findSharedOriginalOrders(scenario).feasibleOrders, ['AB']);
  assert.deepEqual(baseline.reverseOrder, ['B', 'A']);
  assert.equal(baseline.conditions.length, 2);

  const [inPlace, shiftedB] = baseline.conditions;
  assert.equal(inPlace.id, 'reverse-in-place');
  assert.equal(inPlace.status, 'deliverable');
  assertColor(inPlace.pixels[0].possibleColors[0], [0.125, 0.25, 0.25], '基线反序原位第一点');
  assertColor(inPlace.pixels[1].possibleColors[0], [0.375, 0, 0.25], '基线反序原位第二点');

  assert.equal(shiftedB.id, '片乙向右一格');
  assert.equal(shiftedB.offset.film, 'B');
  assert.equal(shiftedB.offset.dx, 1);
  assert.equal(shiftedB.status, 'deliverable');
  assertColor(shiftedB.pixels[0].possibleColors[0], [0.25, 0, 0.5], '基线乙右移第一点');
  assertColor(shiftedB.pixels[1].possibleColors[0], [0.125, 0.25, 0.25], '基线乙右移第二点');

  const expectedInPlaceRgba = expectedOpaqueRgba([
    [0.125, 0.25, 0.25],
    [0.375, 0, 0.25],
  ]);
  assert.deepEqual(Array.from(inPlace.previewRgba), Array.from(expectedInPlaceRgba));
  const expectedShiftedRgba = expectedOpaqueRgba([
    [0.25, 0, 0.5],
    [0.125, 0.25, 0.25],
  ]);
  assert.deepEqual(Array.from(shiftedB.previewRgba), Array.from(expectedShiftedRgba));

  if (writeArtifacts) {
    const inPlacePng = writePreviewPng('baseline-reverse-in-place.png', inPlace.previewRgba);
    const shiftedPng = writePreviewPng('baseline-b-right-one.png', shiftedB.previewRgba);
    assert.equal(inPlacePng.subarray(0, 8).join(','), [137, 80, 78, 71, 13, 10, 26, 10].join(','));
    assert.equal(shiftedPng.subarray(0, 8).join(','), [137, 80, 78, 71, 13, 10, 26, 10].join(','));
  }

  console.log('通过 · 基线原顺序唯一（甲在前），反序原位与乙右移均唯一');
  console.log(`  反序原位: ${inPlace.pixels.map(p => formatColor(p.possibleColors[0])).join(' / ')}`);
  console.log(`  乙右一格: ${shiftedB.pixels.map(p => formatColor(p.possibleColors[0])).join(' / ')}`);
  console.log(`  线性值经原台 sRGB 编码后的 RGBA: ${Array.from(inPlace.previewRgba).join(', ')}`);

  // 验收变异：两张标定片的第二点与黑底叠照第二点置黑；白底叠照第二点置 1/4 灰。
  const mutated = acceptanceScenario();
  mutated.calibration.A[1] = [0, 0, 0];
  mutated.calibration.B[1] = [0, 0, 0];
  mutated.stack.black[1] = [0, 0, 0];
  mutated.stack.white[1] = [0.25, 0.25, 0.25];

  const mutatedResult = analyzeReverseProofs(mutated, {
    newBackground: PURE_BLUE,
    offsets: [moveBRight],
  });
  assert.equal(mutatedResult.status, 'reverse-proof');
  assert.equal(mutatedResult.deliverable, false);
  assert.deepEqual(findSharedOriginalOrders(mutated).feasibleOrders, ['AB']);
  assert.equal(mutatedResult.originalOrder, 'AB');

  const [mutatedInPlace, mutatedShifted] = mutatedResult.conditions;
  assert.equal(mutatedInPlace.status, 'deliverable');
  assert.equal(mutatedInPlace.explanationCount, 3);
  assert.equal(mutatedInPlace.distinctImageCount, 1);
  assertColor(mutatedInPlace.pixels[0].possibleColors[0], [0.125, 0.25, 0.25], '变异后原位第一点');
  assert.equal(mutatedInPlace.pixels[1].possibleColors.length, 1);
  assertColor(mutatedInPlace.pixels[1].possibleColors[0], [0, 0, 0.25], '变异后原位第二点');

  assert.equal(mutatedShifted.status, 'ambiguous');
  assert.equal(mutatedShifted.unique, false);
  assert.equal(mutatedShifted.explanationCount, 3);
  assert.equal(mutatedShifted.distinctImageCount, 3);
  assert.equal(mutatedShifted.ambiguities.length, 1);
  const ambiguity = mutatedShifted.ambiguities[0];
  assert.deepEqual(ambiguity.pixel, { x: 1, y: 0 });
  assert.equal(mutatedShifted.offset.film, 'B');
  assert.equal(mutatedShifted.offset.dx, 1);
  assert.equal(ambiguity.possibleColors.length, 3);
  assertColor(ambiguity.possibleColors[0], [0, 0.25, 0.125], '歧义低蓝候选');
  assertColor(ambiguity.possibleColors[1], [0, 0.25, 0.25], '歧义中间候选');
  assertColor(ambiguity.possibleColors[2], [0, 0.25, 0.5], '歧义高蓝候选');
  assertColor(ambiguity.witnessColors[0], [0, 0.25, 0.125], '歧义见证色 1/8 蓝');
  assertColor(ambiguity.witnessColors[1], [0, 0.25, 0.5], '歧义见证色 1/2 蓝');

  if (writeArtifacts) {
    writePreviewPng('mutated-reverse-in-place.png', mutatedInPlace.previewRgba);
    const blueNames = new Map([
      [0.125, 'blue-1of8'],
      [0.25, 'blue-1of4'],
      [0.5, 'blue-1of2'],
    ]);
    for (const color of ambiguity.possibleColors) {
      const rgba = expectedOpaqueRgba([
        mutatedShifted.pixels[0].possibleColors[0],
        color,
      ]);
      const name = blueNames.get(color[2]) ?? `blue-${color[2]}`;
      writePreviewPng(`mutated-b-right-candidate-${name}.png`, rgba);
    }
    writeFileSync(
      resolve(artifactDirectory, 'reverse-proof-report.json'),
      JSON.stringify({
        baseline: {
          originalOrder: baseline.originalOrder,
          conditions: baseline.conditions.map(summarizeCondition),
        },
        mutated: {
          originalOrder: mutatedResult.originalOrder,
          conditions: mutatedResult.conditions.map(summarizeCondition),
        },
      }, null, 2),
    );
  }

  console.log('通过 · 变异后原顺序仍唯一，反序原位整张图仍唯一可交');
  console.log(`  变异原位: ${mutatedInPlace.pixels.map(p => formatColor(p.possibleColors[0])).join(' / ')}`);
  console.log('通过 · 片乙向右一格在像素 (x=1,y=0) 报告反序套印歧义');
  console.log(`  全部线性候选: ${ambiguity.possibleColors.map(formatColor).join(' ; ')}`);
  console.log(`  两种远端见证色: ${ambiguity.witnessColors.map(formatColor).join(' / ')}`);
  console.log('  注: 忠实穷举还包含中间档组合产生的 (0, 1/4, 1/4)；验收指定的两端蓝值为 1/8 与 1/2。');

  // 分类：两种顺序都成立。
  const bothOrders = {
    width: 1,
    height: 1,
    levels: { A: ALL_LEVELS.slice(), B: ALL_LEVELS.slice() },
    calibration: { A: [[0, 0, 0]], B: [[0, 0, 0]] },
    stack: { black: [[0, 0, 0]], white: [[0.25, 0.25, 0.25]] },
  };
  const bothResult = analyzeReverseProofs(bothOrders, { offsets: [] });
  assert.equal(bothResult.status, 'both-orders');
  assert.deepEqual(bothResult.feasibleOrders.slice().sort(), ['AB', 'BA']);
  console.log('通过 · 两种全图顺序都成立时拒绝进入反序打样');

  // 分类：没有任何共用顺序。
  const noOrder = {
    width: 1,
    height: 1,
    levels: { A: ALL_LEVELS.slice(), B: ALL_LEVELS.slice() },
    calibration: { A: [[0, 0, 0]], B: [[0, 0, 0]] },
    stack: { black: [[0.5, 0, 0]], white: [[0.5, 0, 0]] },
  };
  const noOrderResult = analyzeReverseProofs(noOrder, { offsets: [] });
  assert.equal(noOrderResult.status, 'no-shared-order');
  assert.deepEqual(noOrderResult.feasibleOrders, []);
  console.log('通过 · 不存在全图共用原顺序时给出 no-shared-order 分类');

  if (writeArtifacts) {
    console.log(`已写出不透明 PNG 与 JSON 报告: ${artifactDirectory}`);
  }

  return { baseline, mutated: mutatedResult };
}

// Direct execution: node tools/reverse-proof-demo.js is a thin wrapper.
if (import.meta.url === `file://${process.argv[1]}`) {
  runReverseProofChecks({ writeArtifacts: true });
}
