#!/usr/bin/env node
// 磨纹玻璃模式业务演示：生成一组可读的合成棚拍素材（线性无噪声真值），
// 跑完整标定 → 交件 → 新文字海报预演，并把 PNG 与交件写到 examples/glass-demo/。
// 运行：node tools/glass-demo.js  （或 npm run glass:demo）

import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  calibrateGlass,
  buildGlassReport,
} from '../domain/glass-model.js';
import {
  createGlassJob,
  serializeGlassJob,
  parseGlassJob,
  renderGlassPreviewRgba,
} from '../domain/glass-job.js';
import { formatGlassReport } from '../domain/glass-report.js';
import { encodePngRgba } from './png-codec.js';
import { encode8 } from '../domain/srgb.js';

const OUT = fileURLToPath(new URL('../examples/glass-demo/', import.meta.url));
mkdirSync(OUT, { recursive: true });

const W = 168;
const H = 112;
const REGION = { left: 26, top: 20, right: 141, bottom: 91 };

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function putRect(data, x0, y0, x1, y1, rgb) {
  for (let y = y0; y <= y1; y += 1) {
    for (let x = x0; x <= x1; x += 1) {
      const o = (y * W + x) * 3;
      data[o] = rgb[0];
      data[o + 1] = rgb[1];
      data[o + 2] = rgb[2];
    }
  }
}

function writePng(name, image) {
  const linear = image.data;
  const rgba = new Uint8Array(W * H * 4);
  for (let i = 0; i < W * H; i += 1) {
    rgba[i * 4] = encode8(linear[i * 3]);
    rgba[i * 4 + 1] = encode8(linear[i * 3 + 1]);
    rgba[i * 4 + 2] = encode8(linear[i * 3 + 2]);
    rgba[i * 4 + 3] = 255;
  }
  writeFileSync(`${OUT}${name}`, encodePngRgba(W, H, rgba));
  return rgba;
}

function writeUpscaled(name, rgba, scale = 3) {
  const up = new Uint8Array(W * scale * H * scale * 4);
  for (let y = 0; y < H * scale; y += 1) {
    for (let x = 0; x < W * scale; x += 1) {
      const src = ((y / scale) | 0) * W + ((x / scale) | 0);
      const dst = (y * W * scale + x) * 4;
      up[dst] = rgba[src * 4];
      up[dst + 1] = rgba[src * 4 + 1];
      up[dst + 2] = rgba[src * 4 + 2];
      up[dst + 3] = 255;
    }
  }
  writeFileSync(`${OUT}${name}`, encodePngRgba(W * scale, H * scale, up));
}

// 三张差异明显的“标定海报”裸底图：色块、条纹与模拟文字行。
const palettes = [
  { bg: [0.93, 0.90, 0.84], ink: [0.16, 0.22, 0.38], accent: [0.78, 0.28, 0.36] },
  { bg: [0.10, 0.16, 0.30], ink: [0.95, 0.82, 0.45], accent: [0.36, 0.72, 0.66] },
  { bg: [0.86, 0.93, 0.88], ink: [0.12, 0.34, 0.24], accent: [0.85, 0.48, 0.16] },
];
const bases = palettes.map((pal, k) => {
  const data = new Float64Array(W * H * 3);
  const rnd = rng(11 + k * 99);
  for (let i = 0; i < W * H; i += 1) {
    const grain = (rnd() - 0.5) * 0.03;
    data[i * 3] = Math.max(0, Math.min(1, pal.bg[0] + grain));
    data[i * 3 + 1] = Math.max(0, Math.min(1, pal.bg[1] + grain));
    data[i * 3 + 2] = Math.max(0, Math.min(1, pal.bg[2] + grain));
  }
  // 标题条与模拟文字行（双影会把这些行复制成两道）。
  putRect(data, 14, 12, W - 14, 26, pal.ink);
  for (let line = 0; line < 9; line += 1) {
    const y = 34 + line * 7;
    const xEnd = 40 + Math.floor(rnd() * 90);
    putRect(data, 16, y, xEnd, y + 2, pal.ink);
  }
  putRect(data, 16, H - 26, 70, H - 14, pal.accent);
  putRect(data, W - 52, H - 26, W - 16, H - 14, pal.accent);
  // 对角装饰块，让四个候选列在组间高度可分。
  putRect(data, W - 70, 30, W - 18, 78, pal.accent);
  return { width: W, height: H, data };
});

// 加入确定性的纸张/印刷细纹理与轻微光照起伏：
// 既贴近真实棚拍海报，也保证每个像素四个候选邻点的读数在组间与通道间线性可分。
for (let k = 0; k < bases.length; k += 1) {
  const data = bases[k].data;
  const rnd = rng(500 + k * 131);
  for (let y = 0; y < H; y += 1) {
    for (let x = 0; x < W; x += 1) {
      const o = (y * W + x) * 3;
      const light = 0.04 * Math.sin((x / W) * Math.PI) * Math.cos((y / H) * Math.PI * 0.8);
      for (let c = 0; c < 3; c += 1) {
        const grain = (rnd() - 0.5) * 0.14;
        data[o + c] = Math.max(0, Math.min(1, data[o + c] + grain + light));
      }
    }
  }
}

// 黑底玻璃照：深色玻璃本体 + 磨纹（细密起伏）与一块柔和印记。
const blackData = new Float64Array(W * H * 3);
for (let y = 0; y < H; y += 1) {
  for (let x = 0; x < W; x += 1) {
    const i = (y * W + x) * 3;
    const frost = 0.5 + 0.5 * Math.sin(x * 0.9 + Math.sin(y * 0.35) * 2.2) * Math.sin(y * 0.8);
    const mark = Math.exp(-(((x - W / 2) / 34) ** 2 + ((y - H / 2) / 26) ** 2));
    const v = 0.025 + 0.05 * frost + 0.10 * mark;
    blackData[i] = v * 0.9;
    blackData[i + 1] = v * 0.96;
    blackData[i + 2] = v * 1.08;
  }
}
const black = { width: W, height: H, data: blackData };

// 真值计划：区内每个像素固定从“正左 + 正右”两个相邻位置透过（水平双影），
// 比例随磨纹深浅变化；权重和始终满足全白底 ≤1。
const truth = new Map();
for (let y = REGION.top; y <= REGION.bottom; y += 1) {
  for (let x = REGION.left; x <= REGION.right; x += 1) {
    const texture = 0.5 + 0.5 * Math.sin(x * 0.31 + y * 0.17) * Math.cos(y * 0.41 - x * 0.11);
    const wLeft = 0.10 + 0.30 * texture;
    const wRight = 0.08 + 0.26 * (1 - texture * 0.6);
    truth.set(y * W + x, { dirs: [2, 3], weights: [wLeft, wRight] });
  }
}

const sets = bases.map(base => {
  const glassData = Float64Array.from(blackData);
  for (const [index, plan] of truth) {
    const x = index % W;
    const y = (index / W) | 0;
    const o = index * 3;
    for (let slot = 0; slot < 2; slot += 1) {
      const code = plan.dirs[slot];
      const dx = [0, 0, -1, 1][code];
      const dy = [-1, 1, 0, 0][code];
      const bo = ((y + dy) * W + (x + dx)) * 3;
      const w = plan.weights[slot];
      for (let c = 0; c < 3; c += 1) glassData[o + c] += w * base.data[bo + c];
    }
  }
  return { base, glass: { width: W, height: H, data: glassData } };
});

// 新文字海报底图：浅色纸 + 大号标题条与密集文字行 + 两枚印章块。
const posterData = new Float64Array(W * H * 3);
putRect(posterData, 0, 0, W - 1, H - 1, [0.97, 0.95, 0.90]);
putRect(posterData, 10, 10, W - 10, 40, [0.10, 0.12, 0.20]);
for (let i = 0; i < 26; i += 1) {
  const y = 50 + i * 2.2;
  putRect(posterData, 14, Math.round(y), W - 14 - (i % 5) * 18, Math.round(y) + 1, [0.18, 0.18, 0.22]);
}
putRect(posterData, W - 44, H - 40, W - 14, H - 14, [0.72, 0.16, 0.22]);
putRect(posterData, 14, H - 38, 74, H - 16, [0.16, 0.34, 0.52]);
const poster = { width: W, height: H, data: posterData };

// 写出输入 PNG。
writePng('black.png', black);
bases.forEach((b, k) => writePng(`base${k + 1}.png`, b));
sets.forEach((s, k) => writePng(`glass${k + 1}.png`, s.glass));
const posterRgba = writePng('poster.png', poster);

// 标定（直接使用线性无噪声数据，紧容差验收）。
const result = calibrateGlass({ black, sets, region: REGION });
const report = buildGlassReport(result);
writeFileSync(`${OUT}glass-report.json`, `${JSON.stringify(report, null, 2)}\n`);
console.log(formatGlassReport(report));
if (!result.ok) process.exit(1);

const job = createGlassJob(result, { demo: 'glass-demo', note: '水平双影（正左+正右），比例随磨纹变化' });
writeFileSync(`${OUT}glass-job.glass.json`, serializeGlassJob(job));
const reopened = parseGlassJob(readFileSync(`${OUT}glass-job.glass.json`, 'utf8'));

const previewRgba = renderGlassPreviewRgba(reopened, poster);
writeFileSync(`${OUT}preview-on-poster.png`, encodePngRgba(W, H, previewRgba));
writeUpscaled('preview-on-poster-large.png', previewRgba, 4);
const reconRgba = renderGlassPreviewRgba(reopened, sets[0].base);
writeFileSync(`${OUT}reconstruct-glass1.png`, encodePngRgba(W, H, reconRgba));
writeUpscaled('reconstruct-glass1-large.png', reconRgba, 4);
writeUpscaled('poster-large.png', posterRgba, 4);

// 数值核对：恢复权重与真值的最大误差。
let weightError = 0;
for (const [index, plan] of truth) {
  const d0 = reopened.dirs[index * 2];
  const d1 = reopened.dirs[index * 2 + 1];
  if (d0 !== plan.dirs[0] || d1 !== plan.dirs[1]) throw new Error(`像素 ${index} 位置恢复错误`);
  weightError = Math.max(weightError, Math.abs(reopened.weights[index * 2] - plan.weights[0]));
  weightError = Math.max(weightError, Math.abs(reopened.weights[index * 2 + 1] - plan.weights[1]));
}
console.log(`\n演示产物目录：${OUT}`);
console.log(`标定像素 ${result.counts.unique}/${result.counts.total} 全部唯一；权重最大误差 ${weightError.toExponential(2)}`);
console.log('关键文件：glass-job.glass.json（可重新打开交件）、preview-on-poster.png（新海报预演）、reconstruct-glass1.png（标定组1重建）');
