import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  calibrateGlass,
  analyzePixel,
  columnRank,
  buildGlassReport,
  GLASS_STATUS,
} from '../domain/glass-model.js';
import {
  createGlassJob,
  serializeGlassJob,
  parseGlassJob,
  renderGlassPreview,
  renderGlassPreviewRgba,
} from '../domain/glass-job.js';
import { formatGlassReport } from '../domain/glass-report.js';
import { encodePngRgba, decodePng } from './png-codec.js';
import { encode8 } from '../domain/srgb.js';

const HERE = fileURLToPath(new URL('./', import.meta.url));
const OUT_DIR = fileURLToPath(new URL('../out/glass-acceptance/', import.meta.url));
const CLI_PATH = fileURLToPath(new URL('./glass.js', import.meta.url));

function mulberry32(seed) {
  let a = seed >>> 0;
  return function random() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function writeLinearPng(path, image) {
  const { width, height, data } = image;
  const rgba = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i += 1) {
    rgba[i * 4] = encode8(data[i * 3]);
    rgba[i * 4 + 1] = encode8(data[i * 3 + 1]);
    rgba[i * 4 + 2] = encode8(data[i * 3 + 2]);
    rgba[i * 4 + 3] = 255;
  }
  writeFileSync(path, encodePngRgba(width, height, rgba));
}

function spawnCli(args) {
  return spawnSync(process.execPath, [CLI_PATH, ...args], { encoding: 'utf8' });
}

const PAIRS = [[0, 1], [0, 2], [0, 3], [1, 2], [1, 3], [2, 3]];

/** 主无噪声场景：3 组随机彩色标定底图，区内每像素恰好两个正交邻点贡献（双影）。 */
function buildMainFixture() {
  const width = 28;
  const height = 20;
  const region = { left: 4, top: 4, right: 23, bottom: 15 };
  const sets = [];
  for (let k = 0; k < 3; k += 1) {
    const rnd = mulberry32(1000 + k * 77);
    const baseData = new Float64Array(width * height * 3);
    for (let i = 0; i < baseData.length; i += 1) baseData[i] = 0.03 + rnd() * 0.92;
    // 加入几块结构化“海报”色块，避免纯噪声的极端条件数。
    for (let y = 0; y < 6; y += 1) {
      for (let x = 0; x < 8; x += 1) {
        const o = (y * width + x) * 3;
        baseData[o] = 0.75 + 0.2 * rnd();
        baseData[o + 1] = 0.2 + 0.3 * rnd();
        baseData[o + 2] = 0.1 + 0.2 * rnd();
      }
    }
    sets.push({ base: { width, height, data: baseData }, glass: { width, height, data: new Float64Array(width * height * 3) } });
  }
  const rndA = mulberry32(4242);
  const blackData = new Float64Array(width * height * 3);
  for (let i = 0; i < blackData.length; i += 1) blackData[i] = 0.02 + rndA() * 0.06;

  const truth = new Map();
  const rndPlan = mulberry32(777);
  for (let y = region.top; y <= region.bottom; y += 1) {
    for (let x = region.left; x <= region.right; x += 1) {
      const index = y * width + x;
      const pair = PAIRS[Math.floor(rndPlan() * PAIRS.length)];
      const w0 = 0.12 + rndPlan() * 0.3;
      const w1 = 0.1 + rndPlan() * 0.28;
      truth.set(index, { dirs: pair.slice(), weights: [w0, w1] });
    }
  }
  for (const set of sets) {
    set.glass.data.set(blackData);
    for (const [index, plan] of truth) {
      const x = index % width;
      const y = (index / width) | 0;
      const o = index * 3;
      for (let slot = 0; slot < 2; slot += 1) {
        const code = plan.dirs[slot];
        const w = plan.weights[slot];
        const dx = [0, 0, -1, 1][code];
        const dy = [-1, 1, 0, 0][code];
        const bo = ((y + dy) * width + (x + dx)) * 3;
        for (let c = 0; c < 3; c += 1) set.glass.data[o + c] += w * set.base.data[bo + c];
      }
    }
  }

  // 任意同尺寸新底图：随机彩色 + 一条全白海报带（检验满值约束）+ 深色文字块。
  const rndN = mulberry32(31337);
  const newData = new Float64Array(width * height * 3);
  for (let i = 0; i < newData.length; i += 1) newData[i] = rndN();
  for (let y = 2; y <= 5; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const o = (y * width + x) * 3;
      newData[o] = newData[o + 1] = newData[o + 2] = 1;
    }
  }
  for (let y = 10; y <= 12; y += 1) {
    for (let x = 6; x <= 18; x += 1) {
      const o = (y * width + x) * 3;
      newData[o] = newData[o + 1] = newData[o + 2] = 0.02;
    }
  }
  const newBase = { width, height, data: newData };
  const expected = new Float64Array(newData);
  for (const [index, plan] of truth) {
    const x = index % width;
    const y = (index / width) | 0;
    const o = index * 3;
    expected[o] = blackData[o];
    expected[o + 1] = blackData[o + 1];
    expected[o + 2] = blackData[o + 2];
    for (let slot = 0; slot < 2; slot += 1) {
      const code = plan.dirs[slot];
      const w = plan.weights[slot];
      const dx = [0, 0, -1, 1][code];
      const dy = [-1, 1, 0, 0][code];
      const bo = ((y + dy) * width + (x + dx)) * 3;
      for (let c = 0; c < 3; c += 1) expected[o + c] += w * newData[bo + c];
    }
  }
  return { width, height, region, black: { width, height, data: blackData }, sets, truth, newBase, expected };
}

/** 手工构造四列秩 3 且存在“两对互补解释”的场景。 */
function craftedScene({ blackValue = 0.1, glass0Center = [0.4, 0.4, 0.4] }) {
  const width = 10;
  const height = 10;
  const place = (image, x, y, rgb) => {
    const o = (y * width + x) * 3;
    image.data[o] = rgb[0];
    image.data[o + 1] = rgb[1];
    image.data[o + 2] = rgb[2];
  };
  const bases = [0, 1, 2].map(() => ({ width, height, data: new Float64Array(width * height * 3) }));
  // p=(5,5)：上 d0=q0=(1,0,0)，下 d1=q1=(0,1,0)，
  // 左 d2=q2=(1,0,1)，右 d3=q3=(0,1,1)；q0+q3 = q1+q2 = (1,1,1)，秩为 3。
  place(bases[0], 5, 4, [1, 0, 0]);
  place(bases[0], 5, 6, [0, 1, 0]);
  place(bases[0], 4, 5, [1, 0, 1]);
  place(bases[0], 6, 5, [0, 1, 1]);
  const black = { width, height, data: new Float64Array(width * height * 3).fill(blackValue) };
  const sets = bases.map((base, k) => {
    const glass = { width, height, data: Float64Array.from(black.data) };
    if (k === 0) place(glass, 5, 5, glass0Center);
    return { base, glass };
  });
  return { width, height, black, sets, region: { left: 5, top: 5, right: 5, bottom: 5 } };
}

export function runGlassAcceptance() {
  mkdirSync(OUT_DIR, { recursive: true });

  // ── 1. 主场景：无噪声精确恢复双影位置与比例 ──────────────────────────────
  const fixture = buildMainFixture();
  const result = calibrateGlass({
    black: fixture.black,
    sets: fixture.sets,
    region: fixture.region,
  });
  assert.equal(result.ok, true, '主场景应当全部唯一确定');
  assert.equal(result.counts.total, 240);
  assert.equal(result.counts.unique, 240);
  assert.equal(result.counts.insufficient + result.counts.noExplanation + result.counts.ambiguous, 0);
  const detailByIndex = new Map(result.details.map(d => [d.index, d]));
  let maxWeightError = 0;
  for (const [index, truthPlan] of fixture.truth) {
    const record = detailByIndex.get(index);
    assert.ok(record, '缺少像素判定记录');
    assert.equal(record.status, GLASS_STATUS.UNIQUE, `像素 ${index} 应为唯一`);
    assert.deepEqual(record.plan.dirs, truthPlan.dirs, `像素 ${index} 取样位置不符`);
    for (let k = 0; k < 2; k += 1) {
      maxWeightError = Math.max(maxWeightError, Math.abs(record.plan.weights[k] - truthPlan.weights[k]));
    }
    assert.ok(record.explanations[0].residualMax < 1e-9, `像素 ${index} 残差过大`);
  }
  assert.ok(maxWeightError < 1e-9, `权重恢复误差 ${maxWeightError}`);
  console.log(`通过 · 无噪声三组标定精确恢复 240 个像素的双影位置与比例（最大权重误差 ${maxWeightError.toExponential(2)}）`);

  // 蒙版标定区与矩形等价。
  const mask = new Uint8Array(fixture.width * fixture.height);
  for (let y = fixture.region.top; y <= fixture.region.bottom; y += 1) {
    for (let x = fixture.region.left; x <= fixture.region.right; x += 1) mask[y * fixture.width + x] = 255;
  }
  const masked = calibrateGlass({ black: fixture.black, sets: fixture.sets, region: { mask } });
  assert.equal(masked.ok, true);
  assert.equal(masked.counts.unique, 240);
  console.log('通过 · 蒙版圈定标定区与矩形结果一致');

  // ── 2. 新底图预演：区内按恢复计划成像，区外原样；全白带不超满值 ─────────
  const jobLike = {
    width: fixture.width,
    height: fixture.height,
    black: fixture.black.data,
    dirs: result.plan.dirs,
    weights: result.plan.weights,
  };
  const previewLinear = renderGlassPreview(jobLike, fixture.newBase);
  let maxPreviewError = 0;
  let maxChannel = -Infinity;
  for (let i = 0; i < previewLinear.data.length; i += 1) {
    maxPreviewError = Math.max(maxPreviewError, Math.abs(previewLinear.data[i] - fixture.expected[i]));
    maxChannel = Math.max(maxChannel, previewLinear.data[i]);
    assert.ok(previewLinear.data[i] >= -1e-12, '预演颜色出现负值');
  }
  assert.ok(maxPreviewError < 1e-9, `新底图预演误差 ${maxPreviewError}`);
  assert.ok(maxChannel <= 1 + 1e-12, `全白采样导致超满值：${maxChannel}`);
  // 区外像素必须逐通道等于新底图。
  for (let y = 0; y < fixture.height; y += 1) {
    for (let x = 0; x < fixture.width; x += 1) {
      const inside = x >= fixture.region.left && x <= fixture.region.right
        && y >= fixture.region.top && y <= fixture.region.bottom;
      if (inside) continue;
      const o = (y * fixture.width + x) * 3;
      assert.equal(previewLinear.data[o], fixture.newBase.data[o]);
      assert.equal(previewLinear.data[o + 1], fixture.newBase.data[o + 1]);
      assert.equal(previewLinear.data[o + 2], fixture.newBase.data[o + 2]);
    }
  }
  console.log(`通过 · 任意新底图预演与真值一致（最大误差 ${maxPreviewError.toExponential(2)}），全白带峰值 ${maxChannel.toFixed(6)} 不超满值，区外原样`);

  // ── 3. 交件序列化 / 重新打开 / RGBA 往返 ───────────────────────────────
  const job = createGlassJob(result, { sample: 'acceptance' });
  const jobText = serializeGlassJob(job);
  assert.ok(jobText.includes('matte-pair-glass-job'));
  const reopened = parseGlassJob(jobText);
  assert.equal(reopened.width, fixture.width);
  assert.equal(reopened.height, fixture.height);
  const reopenedPreview = renderGlassPreview(reopened, fixture.newBase);
  let reopenError = 0;
  for (let i = 0; i < reopenedPreview.data.length; i += 1) {
    reopenError = Math.max(reopenError, Math.abs(reopenedPreview.data[i] - fixture.expected[i]));
  }
  assert.ok(reopenError < 2e-6, `重开交件预演误差 ${reopenError}`);
  const rgba = renderGlassPreviewRgba(reopened, fixture.newBase);
  assert.equal(rgba.length, fixture.width * fixture.height * 4);
  assert.ok(rgba.every((v, i) => i % 4 !== 3 || v === 255));
  const pngBuffer = encodePngRgba(fixture.width, fixture.height, rgba);
  const pngDecoded = decodePng(pngBuffer);
  assert.deepStrictEqual(Array.from(pngDecoded.pixels), Array.from(rgba));
  console.log('通过 · 玻璃交件可序列化、可重新打开，Float32 内嵌精度与 PNG/RGBA 往返一致');

  // ── 4. 列秩不足 → 指出像素并提示补拍 ───────────────────────────────────
  const solidWidth = 10;
  const solidHeight = 10;
  const solidSets = [0, 1, 2].map(k => {
    const color = [0.12 + 0.18 * k, 0.3 + 0.14 * k, 0.5 + 0.1 * k];
    const data = new Float64Array(solidWidth * solidHeight * 3).fill(0);
    for (let i = 0; i < solidWidth * solidHeight; i += 1) {
      data[i * 3] = color[0];
      data[i * 3 + 1] = color[1];
      data[i * 3 + 2] = color[2];
    }
    const base = { width: solidWidth, height: solidHeight, data };
    const glass = { width: solidWidth, height: solidHeight, data: Float64Array.from(data) };
    return { base, glass };
  });
  const solidBlack = { width: solidWidth, height: solidHeight, data: new Float64Array(solidWidth * solidHeight * 3) };
  const solidRegion = { left: 2, top: 2, right: 7, bottom: 7 };
  const insufficient = calibrateGlass({ black: solidBlack, sets: solidSets, region: solidRegion });
  assert.equal(insufficient.ok, false);
  assert.equal(insufficient.counts.insufficient, 36);
  assert.equal(insufficient.counts.unique, 0);
  assert.ok(insufficient.details.every(d => d.status === GLASS_STATUS.INSUFFICIENT && d.rank === 1));
  const insufficientReport = buildGlassReport(insufficient);
  assert.equal(insufficientReport.insufficient.length, 36);
  assert.match(formatGlassReport(insufficientReport), /需补拍/);
  // 直接验证秩工具：四个列只有两列独立时必须判 <3。
  const rankTwo = columnRank([
    new Float64Array([1, 0, 0, 0]),
    new Float64Array([0, 1, 0, 0]),
    new Float64Array([1, 1, 0, 0]),
    new Float64Array([2, 2, 0, 0]),
  ]);
  assert.equal(rankTwo.rank, 2);
  console.log('通过 · 同色标定底触发列秩不足：36 个像素全部定位并归类“需补拍”');

  // ── 5. 没有合格解释：标定充分但数据矛盾 ─────────────────────────────────
  const corruptIndex = 10 * fixture.width + 8; // (x=8,y=10)，在标定区内
  const corruptedSets = fixture.sets.map(set => ({
    base: set.base,
    glass: { width: set.glass.width, height: set.glass.height, data: Float64Array.from(set.glass.data) },
  }));
  corruptedSets[0].glass.data[corruptIndex * 3] += 0.6;
  corruptedSets[0].glass.data[corruptIndex * 3 + 1] += 0.6;
  corruptedSets[0].glass.data[corruptIndex * 3 + 2] += 0.6;
  const contradictory = calibrateGlass({ black: fixture.black, sets: corruptedSets, region: fixture.region });
  assert.equal(contradictory.ok, false);
  assert.equal(contradictory.counts.noExplanation, 1);
  assert.equal(contradictory.counts.unique, 239);
  const badRecord = contradictory.details.find(d => d.index === corruptIndex);
  assert.equal(badRecord.status, GLASS_STATUS.NO_EXPLANATION);
  assert.ok(badRecord.rank >= 3);
  assert.equal(badRecord.explanations.length, 0);
  assert.deepEqual(contradictory.problems[GLASS_STATUS.NO_EXPLANATION].map(p => [p.x, p.y]), [[8, 10]]);
  assert.match(formatGlassReport(buildGlassReport(contradictory)), /没有合格解释/);
  console.log('通过 · 单点数据矛盾被归类为“没有合格解释”，其余 239 像素仍唯一');

  // ── 6. 全白底满值约束淘汰越界解释 ───────────────────────────────────────
  const capScene = craftedScene({ blackValue: 0.7, glass0Center: [1, 1, 1] });
  const capResult = calibrateGlass(capScene);
  assert.equal(capResult.ok, false);
  const capRecord = capResult.details[0];
  assert.equal(capRecord.rank, 3);
  assert.equal(capRecord.status, GLASS_STATUS.NO_EXPLANATION);
  assert.equal(capRecord.explanations.length, 0);
  // 放宽满值容差后，同一数据重新变为两种解释（证明拦截来自白帽约束）。
  const capRelaxed = analyzePixel({ ...capScene, x: 5, y: 5, options: { capTol: 1 } });
  assert.equal(capRelaxed.status, GLASS_STATUS.AMBIGUOUS);
  assert.equal(capRelaxed.explanations.length, 2);
  console.log('通过 · 违反“全白底不超满值”的解释被拒绝并归类“没有合格解释”');

  // ── 7. 秩 3 下仍有多种解释：两对互补位置同样合格 ─────────────────────────
  const ambiguousScene = craftedScene({ blackValue: 0.1, glass0Center: [0.4, 0.4, 0.4] });
  const ambiguous = calibrateGlass(ambiguousScene);
  assert.equal(ambiguous.ok, false);
  assert.equal(ambiguous.counts.ambiguous, 1);
  assert.equal(ambiguous.counts.insufficient, 0);
  const ambRecord = ambiguous.details[0];
  assert.equal(ambRecord.status, GLASS_STATUS.AMBIGUOUS);
  assert.equal(ambRecord.rank, 3);
  assert.equal(ambRecord.explanations.length, 2);
  assert.deepEqual(ambRecord.explanations[0].dirs, [0, 3]);
  assert.deepEqual(ambRecord.explanations[1].dirs, [1, 2]);
  for (const ex of ambRecord.explanations) {
    ex.weights.forEach(w => assert.ok(Math.abs(w - 0.3) < 1e-10));
    assert.ok(Math.abs(ex.sum - 0.6) < 1e-10);
  }
  const ambReport = buildGlassReport(ambiguous);
  assert.equal(ambReport.ambiguous[0].explanations[0].names.join(''), '正上正右');
  assert.equal(ambReport.ambiguous[0].explanations[1].names.join(''), '正下正左');
  assert.match(formatGlassReport(ambReport), /仍有多种解释/);
  console.log('通过 · 秩 3 互补双解被识别为“仍有多种解释”（正上+正右 / 正下+正左，各 0.3）');

  // ── 8. 秩 3 但实际只有一个贡献位置：零权重折叠后唯一 ─────────────────────
  const uniqueOneScene = craftedScene({ blackValue: 0.1, glass0Center: [0.4, 0.1, 0.1] });
  const uniqueOne = analyzePixel({ ...uniqueOneScene, x: 5, y: 5 });
  assert.equal(uniqueOne.status, GLASS_STATUS.UNIQUE);
  assert.deepEqual(uniqueOne.plan.dirs, [0]);
  assert.ok(Math.abs(uniqueOne.plan.weights[0] - 0.3) < 1e-10);
  assert.equal(uniqueOne.explanations.length, 1);
  console.log('通过 · 秩 3 单贡献像素在折叠零权重位置后唯一确定');

  // ── 9. 输入校验 ─────────────────────────────────────────────────────────
  assert.throws(() => calibrateGlass({ black: fixture.black, sets: fixture.sets.slice(0, 2), region: fixture.region }), /至少三组/);
  const wrongSizeBase = { width: fixture.width - 1, height: fixture.height, data: new Float64Array((fixture.width - 1) * fixture.height * 3) };
  assert.throws(
    () => calibrateGlass({ black: fixture.black, sets: [{ base: wrongSizeBase, glass: fixture.sets[0].glass }, ...fixture.sets.slice(1)], region: fixture.region }),
    /尺寸不一致/,
  );
  assert.throws(() => calibrateGlass({ black: fixture.black, sets: fixture.sets, region: { left: 0, top: 0, right: 27, bottom: 19 } }), /边界/);
  assert.throws(() => createGlassJob(ambiguous), /不能生成玻璃交件/);
  console.log('通过 · 组数、尺寸、区域边界与失败交件拦截均有明确错误');

  // ── 10. CLI 端到端：PNG 标定 → 交件 → inspect → 新底图预览 ─────────────
  rmSync(OUT_DIR, { recursive: true, force: true });
  mkdirSync(OUT_DIR, { recursive: true });
  const blackPng = `${OUT_DIR}/black.png`;
  writeLinearPng(blackPng, fixture.black);
  const pairPaths = [];
  fixture.sets.forEach((set, k) => {
    const basePath = `${OUT_DIR}/base${k}.png`;
    const glassPath = `${OUT_DIR}/glass${k}.png`;
    writeLinearPng(basePath, set.base);
    writeLinearPng(glassPath, set.glass);
    pairPaths.push('--pair', basePath, glassPath);
  });
  const newPng = `${OUT_DIR}/poster.png`;
  writeLinearPng(newPng, fixture.newBase);
  const jobPath = `${OUT_DIR}/glass-job.glass.json`;
  const reportPath = `${OUT_DIR}/glass-report.json`;
  const calCli = spawnCli([
    'calibrate', '--black', blackPng, ...pairPaths,
    '--region', '4,4,23,15', '--job', jobPath, '--report', reportPath, '--tol', '0.005',
  ]);
  assert.equal(calCli.status, 0, `CLI 标定应成功：\n${calCli.stdout}\n${calCli.stderr}`);
  assert.ok(existsSync(jobPath), 'CLI 应写出交件');
  const cliJob = parseGlassJob(readFileSync(jobPath, 'utf8'));
  assert.equal(cliJob.stats.uniquePixels, 240);
  // PNG 量化下位置仍须与无噪声真值完全一致，比例在量化误差内接近。
  let cliWeightError = 0;
  for (const [index, truthPlan] of fixture.truth) {
    const slots = [cliJob.dirs[index * 2], cliJob.dirs[index * 2 + 1]].filter(code => code !== 255);
    assert.deepEqual(slots, truthPlan.dirs, `CLI 像素 ${index} 取样位置与真值不符`);
    truthPlan.dirs.forEach((code, slot) => {
      const jobSlot = cliJob.dirs[index * 2] === code ? 0 : 1;
      cliWeightError = Math.max(cliWeightError, Math.abs(cliJob.weights[index * 2 + jobSlot] - truthPlan.weights[slot]));
    });
  }
  assert.ok(cliWeightError < 0.02, `CLI PNG 权重偏差过大：${cliWeightError}`);
  console.log(`通过 · CLI 经 8 位 PNG 标定仍恢复全部双影位置，权重最大偏差 ${cliWeightError.toExponential(2)}`);
  const inspectCli = spawnCli(['inspect', '--job', jobPath]);
  assert.equal(inspectCli.status, 0, inspectCli.stderr);
  assert.match(inspectCli.stdout, /计划像素 240/);

  const prevPng = `${OUT_DIR}/preview.png`;
  const previewCli = spawnCli(['preview', '--job', jobPath, '--base', newPng, '--out', prevPng]);
  assert.equal(previewCli.status, 0, `CLI 预览应成功：\n${previewCli.stdout}\n${previewCli.stderr}`);
  const decodedPrev = decodePng(readFileSync(prevPng));
  const decodedNew = decodePng(readFileSync(newPng));
  assert.equal(decodedPrev.width, fixture.width);
  assert.equal(decodedPrev.height, fixture.height);
  const expectedRgba = renderGlassPreviewRgba(cliJob, decodedNew);
  assert.deepStrictEqual(Array.from(decodedPrev.pixels), Array.from(expectedRgba));
  console.log('通过 · CLI 完成 PNG 标定、inspect 重开与同尺寸新底图 PNG 预演，字节级一致');

  // CLI 对歧义场景必须以退出码 2 拒绝交件并写出报告。
  const ambDir = `${OUT_DIR}/ambiguous`;
  mkdirSync(ambDir, { recursive: true });
  const ambScene = ambiguousScene;
  const ambBlackPng = `${ambDir}/black.png`;
  writeLinearPng(ambBlackPng, ambScene.black);
  const ambPairs = [];
  ambScene.sets.forEach((set, k) => {
    const b = `${ambDir}/base${k}.png`;
    const g = `${ambDir}/glass${k}.png`;
    writeLinearPng(b, set.base);
    writeLinearPng(g, set.glass);
    ambPairs.push('--pair', b, g);
  });
  const ambJob = `${ambDir}/job.glass.json`;
  const ambReportPath = `${ambDir}/report.json`;
  const ambCli = spawnCli([
    'calibrate', '--black', ambBlackPng, ...ambPairs,
    '--region', '5,5,5,5', '--job', ambJob, '--report', ambReportPath, '--tol', '0.005',
  ]);
  assert.equal(ambCli.status, 2, `歧义 CLI 应退出码 2：\n${ambCli.stdout}\n${ambCli.stderr}`);
  assert.ok(!existsSync(ambJob), '未唯一确定时不得写出交件');
  const ambReportJson = JSON.parse(readFileSync(ambReportPath, 'utf8'));
  assert.equal(ambReportJson.ok, false);
  assert.equal(ambReportJson.counts.ambiguous, 1);
  assert.match(ambCli.stdout, /仍有多种解释/);
  console.log('通过 · CLI 对歧义场景退出码 2、写出分类报告且不生成交件');

  console.log(`\n磨纹玻璃无噪声验收全部通过（样例产物：${OUT_DIR}）`);
}

const invoked = process.argv[1] ? pathToFileURL(process.argv[1]).href : '';
if (invoked === import.meta.url) {
  runGlassAcceptance();
}
