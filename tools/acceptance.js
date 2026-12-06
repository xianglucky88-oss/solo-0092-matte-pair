import assert from 'node:assert/strict';
import { frac, ZERO, ONE } from '../domain/fraction.js';
import { produceProofSheet } from '../domain/proof-sheet.js';
import { makePlate, sharedPlate } from '../domain/new-shutter.js';
import { encodePng } from '../domain/png.js';
import { encodeFractionColor } from '../domain/srgb-exact.js';

// ---- 工单常量 ----
const PRODUCT = { x: 0, y: 0, width: 3, height: 2 };
const OLD_WIDTH = 2;
const HEIGHT = 2;
const OUTPUT = { x: 2, y: 0, width: 1, height: 2 }; // 新片一列两行
const OLD_SHUTTER = [{ offset: 0, weight: frac(1, 2) }, { offset: 1, weight: frac(1, 2) }];
const NEW_SHUTTER = [
  { offset: 0, weight: frac(1, 4) },
  { offset: 1, weight: frac(1, 2) },
  { offset: 2, weight: frac(1, 4) },
];
const BLACK_BG = [ZERO, ZERO, ZERO];
const WHITE_BG = [ONE, ONE, ONE];
const BLUE = [ZERO, ZERO, ONE];
const GREEN = [ZERO, ONE, ZERO];
const f = (n, d) => frac(n, d);

// 黑片：仅红通道；行一 1/2、1/8；行二 1/4、1/4。
const blackPhoto = [
  [f(1, 2), ZERO, ZERO], [f(1, 8), ZERO, ZERO],
  [f(1, 4), ZERO, ZERO], [f(1, 4), ZERO, ZERO],
];
// 白片：每通道加——行一 0、1/2；行二 1/2、1/2。
const whitePhoto = [
  [f(1, 2), ZERO, ZERO], [f(5, 8), f(1, 2), f(1, 2)],
  [f(3, 4), f(1, 2), f(1, 2)], [f(3, 4), f(1, 2), f(1, 2)],
];

function baseJob(plates) {
  return {
    productRect: PRODUCT,
    outputRect: OUTPUT,
    oldWidth: OLD_WIDTH,
    height: HEIGHT,
    blackPhoto,
    whitePhoto,
    blackBackdrop: BLACK_BG,
    whiteBackdrop: WHITE_BG,
    oldShutter: OLD_SHUTTER,
    newShutter: NEW_SHUTTER,
    newPlates: plates,
  };
}

function fillPlate(colorFn) {
  const records = new Map();
  // 新底只在成片范围（一列，成片 x=2，两行）有记录，坐标即成片坐标。
  for (let y = 0; y < 2; y += 1) records.set(`${OUTPUT.x},${y}`, colorFn(OUTPUT.x, y));
  return makePlate(records);
}

// ---- 场景一：三个时刻同底，上蓝下绿，唯一交片 ----
{
  const upperBlue = fillPlate((x, y) => (y === 0 ? BLUE : GREEN));
  const result = produceProofSheet(baseJob(sharedPlate(upperBlue, 3)));
  assert.equal(result.status, 'delivered', result.message);
  // 上格：红 5/16，蓝 1/4；下格：红 1/4，绿 1/2。
  const upper = result.linear[0];
  const lower = result.linear[1];
  assert.ok(upper[0].equals(f(5, 16)), `上格红=${upper[0]}`);
  assert.ok(upper[1].equals(ZERO), `上格绿=${upper[1]}`);
  assert.ok(upper[2].equals(f(1, 4)), `上格蓝=${upper[2]}`);
  assert.ok(lower[0].equals(f(1, 4)), `下格红=${lower[0]}`);
  assert.ok(lower[1].equals(f(1, 2)), `下格绿=${lower[1]}`);
  assert.ok(lower[2].equals(ZERO), `下格蓝=${lower[2]}`);
  // PNG 可编码且尺寸正确。
  const png = encodePng(result.width, result.height, result.rgba);
  assert.ok(png.subarray(0, 8).every((byte, i) => byte === [137, 80, 78, 71, 13, 10, 26, 10][i]));
  assert.equal(png.length, result.png.length);
  // 工作台 sRGB 转换：线性 1/4 红应编码到合理字节。
  const encoded = encodeFractionColor([f(1, 4), ZERO, ZERO, ONE]);
  assert.ok(encoded.rgb[0] > 100 && encoded.rgb[0] < 140);
  console.log('通过 · 同底唯一交片：上格红5/16蓝1/4，下格红1/4绿1/2，PNG 与颜色转换正常');
}

// ---- 场景二：下格偏移 0、2 读蓝，偏移 1 读绿 => 下格歧义 ----
{
  // 新底按成片坐标 (2, y) 记录；三个快门条目各自一张底，同一像素可看到不同底色。
  const plates = [0, 1, 2].map(entryIndex => {
    const records = new Map();
    records.set('2,0', BLUE); // 上格始终蓝
    // 下格：偏移 0、2 蓝底，偏移 1 绿底。
    records.set('2,1', entryIndex === 1 ? GREEN : BLUE);
    return makePlate(records);
  });
  const result = produceProofSheet(baseJob(plates));
  assert.equal(result.status, 'ambiguous');
  const lowerIssue = result.ambiguous.find(item => item.y === 1 && item.x === 2);
  assert.ok(lowerIssue, '应报告下格歧义');
  // 两种确实可能的颜色：红1/4+蓝1/2 或 红1/4+绿1/2。
  const asText = color => color.map(value => value.toString()).join(',');
  const options = lowerIssue.options.map(asText);
  assert.ok(options.includes('1/4,0,1/2'), `缺少蓝底解：${options}`);
  assert.ok(options.includes('1/4,1/2,0'), `缺少绿底解：${options}`);
  console.log('通过 · 下格歧义：红1/4固定，蓝1/2 与 绿1/2 两种可能颜色均被枚举');
}

// ---- 场景三：偏移一缺上格底色仍可判；缺下格必须报告 ----
{
  // 三张底都只在成片坐标 (2, y) 有记录；先抽走上格 (2,0) 在偏移一条目上的记录。
  const buildPlates = missing => [0, 1, 2].map(entryIndex => {
    const records = new Map();
    records.set('2,0', BLUE);
    records.set('2,1', GREEN);
    for (const key of missing) {
      if (entryIndex === key.entryIndex) records.delete(key.key);
    }
    return makePlate(records);
  });
  const upperResult = produceProofSheet(baseJob(buildPlates([{ entryIndex: 1, key: '2,0' }])));
  assert.equal(upperResult.status, 'delivered', `上格缺测应可忽略：${upperResult.message}`);
  assert.ok(upperResult.linear[0][0].equals(f(5, 16)));
  console.log('通过 · 偏移一缺上格底色：该商品全解释下不透光，仍唯一交片');

  const lowerResult = produceProofSheet(baseJob(buildPlates([
    { entryIndex: 1, key: '2,0' },
    { entryIndex: 1, key: '2,1' },
  ])));
  assert.equal(lowerResult.status, 'missingBackdrop');
  const hit = lowerResult.missing.find(item => item.x === 2 && item.y === 1 && item.offset === 1);
  assert.ok(hit, '必须报告成片坐标 (2,1)、条目 offset=1 的缺测');
  console.log('通过 · 偏移一缺下格底色：报告无法交片的成片坐标 (2,1) 与快门条目 offset=1');
}

// ---- 场景四：旧黑白片左上红值同时改为 7/8 => 旧片无解 ----
{
  const badBlack = blackPhoto.map(color => color.slice());
  const badWhite = whitePhoto.map(color => color.slice());
  badBlack[0][0] = f(7, 8);
  badWhite[0][0] = f(7, 8); // 差仍为 0 => a0=1；黑片 7/8 要求 c0<=1 且 c0=7/8
  const job = baseJob(sharedPlate(fillPlate((x, y) => (y === 0 ? BLUE : GREEN)), 3));
  job.blackPhoto = badBlack;
  job.whitePhoto = badWhite;
  let caught;
  try {
    produceProofSheet(job);
  } catch (error) {
    caught = error;
  }
  assert.ok(caught, '应抛出旧片矛盾');
  assert.equal(caught.kind, 'oldContradiction');
  assert.equal(caught.row, 0, '冲突应定位到第一行');
  console.log('通过 · 旧片左上红值改为 7/8：报告旧片无解并指出冲突行（第一行）');
}

// ---- 附加：快门权重校验 ----
{
  const bad = baseJob(sharedPlate(makePlate(), 3));
  bad.newShutter = [{ offset: 0, weight: frac(1, 4) }, { offset: 1, weight: frac(1, 4) }, { offset: 2, weight: frac(1, 4) }];
  assert.throws(() => produceProofSheet(bad), /权重和须为一/);
  console.log('通过 · 快门权重和不为一时拒绝');
}
