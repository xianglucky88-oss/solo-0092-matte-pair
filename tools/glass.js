#!/usr/bin/env node
// 磨纹玻璃模式命令行：
//   node tools/glass.js calibrate --black black.png \
//     --pair base1.png glass1.png --pair base2.png glass2.png --pair base3.png glass3.png \
//     --region 3,3,20,14 --job glass-job.glass.json --report glass-report.json
//   node tools/glass.js inspect --job glass-job.glass.json
//   node tools/glass.js preview --job glass-job.glass.json --base poster.png --out preview.png
//
// 交件仅在标定区全部像素唯一确定时写出；否则退出码 2 并写出分类报告。

import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { decodePng, encodePngRgba } from './png-codec.js';
import { calibrateGlass, buildGlassReport } from '../domain/glass-model.js';
import {
  createGlassJob,
  serializeGlassJob,
  parseGlassJob,
  renderGlassPreviewRgba,
  jobPlanSummary,
} from '../domain/glass-job.js';
import { formatGlassReport } from '../domain/glass-report.js';

function usage() {
  console.log(`磨纹玻璃交件工具

用法：
  node tools/glass.js calibrate [选项]
      --black <黑底玻璃照.png>
      --pair <裸底图.png> <带玻璃图.png>            可重复，至少三组且全部同尺寸对齐
      --region <左,上,右,下>                        标定区矩形（含端点，距图像边缘≥1px）
      或 --region-mask <黑白蒙版.png>                高亮(红通道>127)像素为标定区
      --job <交件输出路径>                           默认 glass-job.glass.json
      --report <报告输出路径>                         默认 glass-report.json
      [--tol <残差容差，默认 0.005 适配 8 位 PNG>] [--rank-tol <列秩容差>]
  node tools/glass.js inspect --job <交件文件>
  node tools/glass.js preview --job <交件文件> --base <同尺寸新底图.png> --out <预览.png>

说明：核心标定使用线性颜色；PNG 输入按 sRGB 解码并线性化。
无噪声线性数据验收请直接调用 domain/glass-model.js 的 calibrateGlass。`);
}

function parseArgs(argv) {
  const args = { pairs: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === '--pair') {
      const base = argv[++i];
      const glass = argv[++i];
      if (!base || !glass) throw new Error('--pair 需要同时给出裸底图与带玻璃图两个路径');
      args.pairs.push({ base, glass });
    } else if (token.startsWith('--')) {
      const key = token.slice(2);
      const value = argv[++i];
      if (value === undefined || value.startsWith('--')) throw new Error(`选项 ${token} 缺少值`);
      args[key] = value;
    } else {
      args._positional = args._positional || [];
      args._positional.push(token);
    }
  }
  return args;
}

async function readPngImage(path) {
  const buffer = await readFile(resolve(path));
  return decodePng(buffer);
}

function parseRegion(text) {
  const parts = text.split(',').map(value => Number.parseInt(value.trim(), 10));
  if (parts.length !== 4 || parts.some(v => !Number.isInteger(v))) {
    throw new Error('--region 格式应为 左,上,右,下（整数，含端点）');
  }
  const [left, top, right, bottom] = parts;
  return { left, top, right, bottom };
}

async function commandCalibrate(args) {
  if (!args.black) throw new Error('缺少 --black 黑底玻璃照');
  if (args.pairs.length < 3) throw new Error(`至少需要三组标定数据，当前只有 ${args.pairs.length} 组`);
  let region;
  if (args.region) {
    region = parseRegion(args.region);
  } else if (args['region-mask']) {
    const maskImage = await readPngImage(args['region-mask']);
    region = { mask: extractRed(maskImage.pixels) };
  } else {
    throw new Error('请用 --region 或 --region-mask 圈出标定区');
  }

  const black = await readPngImage(args.black);
  const sets = [];
  for (const pair of args.pairs) {
    sets.push({ base: await readPngImage(pair.base), glass: await readPngImage(pair.glass) });
  }
  const options = {};
  // PNG 为 8 位 sRGB，线性化后存在量化底噪；CLI 默认采用与之匹配的最大通道残差容差。
  // 无噪声线性数据的领域 API 默认容差为 1e-6（见 domain/glass-model.js）。
  options.residualTol = args.tol !== undefined ? Number(args.tol) : 0.005;
  if (args['rank-tol'] !== undefined) options.rankTol = Number(args['rank-tol']);
  if (Object.values(options).some(v => !Number.isFinite(v) || v <= 0)) {
    throw new Error('容差须为正数');
  }

  const result = calibrateGlass({ black, sets, region, options });
  const report = buildGlassReport(result);
  const reportPath = resolve(args.report || 'glass-report.json');
  await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  console.log(formatGlassReport(report));
  console.log(`\n报告已写入 ${reportPath}`);

  if (!result.ok) {
    console.error('\n标定未通过：未生成玻璃交件。');
    process.exitCode = 2;
    return;
  }
  const job = createGlassJob(result, {
    blackFile: args.black,
    calibrationPairs: args.pairs.map(p => ({ base: p.base, glass: p.glass })),
    tool: 'tools/glass.js',
  });
  const jobPath = resolve(args.job || 'glass-job.glass.json');
  await writeFile(jobPath, serializeGlassJob(job), 'utf8');
  console.log(`\n玻璃交件已写入 ${jobPath}（可通过 glass inspect / glass preview 重新打开）`);
}

function extractRed(rgba) {
  const red = new Uint8Array(rgba.length / 4);
  for (let i = 0; i < red.length; i += 1) red[i] = rgba[i * 4];
  return red;
}

async function commandInspect(args) {
  if (!args.job) throw new Error('缺少 --job 交件路径');
  const job = parseGlassJob(await readFile(resolve(args.job), 'utf8'));
  const summary = jobPlanSummary(job);
  console.log(`玻璃交件：${args.job}`);
  console.log(`格式 ${job.format} v${job.jobVersion} · 生成于 ${job.createdAt || '未知'}`);
  console.log(`尺寸 ${job.width}×${job.height} · 标定组 ${job.groupCount}`);
  console.log(`标定区 ${JSON.stringify(job.region)}`);
  console.log(`统计 ${JSON.stringify(job.stats)}`);
  console.log(`计划像素 ${summary.plannedPixels}，其中双位置 ${summary.doublePixels}`);
  for (const d of summary.directions) {
    if (d.pixels > 0) {
      console.log(`  ${d.name}: ${d.pixels} 个取样槽，权重合计 ${d.totalWeight.toFixed(4)}，最大 ${d.maxWeight.toFixed(4)}`);
    }
  }
}

async function commandPreview(args) {
  if (!args.job) throw new Error('缺少 --job 交件路径');
  if (!args.base) throw new Error('缺少 --base 同尺寸新底图');
  if (!args.out) throw new Error('缺少 --out 预览输出路径');
  const job = parseGlassJob(await readFile(resolve(args.job), 'utf8'));
  const base = await readPngImage(args.base);
  const rgba = renderGlassPreviewRgba(job, base);
  const png = encodePngRgba(job.width, job.height, rgba);
  await writeFile(resolve(args.out), png);
  console.log(`预演已写入 ${resolve(args.out)}（区内按恢复位置/比例成像，区外为新底图原样）`);
}

async function main() {
  const [command, ...rest] = process.argv.slice(2);
  if (!command || command === 'help' || command === '--help' || command === '-h') {
    usage();
    return;
  }
  const args = parseArgs(rest);
  if (command === 'calibrate') await commandCalibrate(args);
  else if (command === 'inspect') await commandInspect(args);
  else if (command === 'preview') await commandPreview(args);
  else throw new Error(`未知命令：${command}（可用 calibrate / inspect / preview）`);
}

main().catch(error => {
  console.error(`错误：${error.message}`);
  process.exit(1);
});
