// 双底台 · 命令行解算入口
//
// 用法：
//   node tools/stage-cli.js --instance <instance.json> [--out <输出目录>]
//
// instance.json 在 domain/stage-model.js 的 StageInstance 约定上，图像用文件引用：
//   {
//     "width": 220, "height": 160, "tolerance": 0.015,
//     "cards": [{ "id": "K1", "linear": [r,g,b] }, ...],
//     "productMaskFile": "product-mask.png",   // 可选；白色=商品覆盖
//     "photos": [{
//       "id": "P1", "imageFile": "photo-1.png",
//       "gainRange": { "min": 0.9, "max": 1.1 },
//       "slots": [{ "id":"S1", "rect":{...}, "candidates":["K1"], "witnesses":[{x,y}] }],
//       "grayBlocks": [{ "id":"G1", "rect":{...}, "standard":[...]] }]
//     }, ...],
//     "originalRegistration": { ... }          // 可选，仅存档
//   }
// 相对路径相对于 instance.json 所在目录解析。输出 report.json、rehearsal.png，
// 全部确认时额外写 transparent-draft.png 与 preview-on-teal.png；
// 无解时写 conflicts 报告与 fallback 提示（不覆盖任何既有 last-good）。

import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname, resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { decodePng, encodePng } from './png-codec.js';
import { solveStage, buildConfirmedDraft } from '../domain/stage-solve.js';
import { renderRehearsal, renderOnBackground } from '../domain/stage-render.js';
import { parseBackground } from '../domain/background.js';

function parseArgs(argv) {
  const args = { out: null, instance: null };
  for (let i = 2; i < argv.length; i += 1) {
    if (argv[i] === '--instance') args.instance = argv[++i];
    else if (argv[i] === '--out') args.out = argv[++i];
    else if (argv[i] === '--help' || argv[i] === '-h') args.help = true;
  }
  return args;
}

function usage() {
  console.log('用法：node tools/stage-cli.js --instance <instance.json> [--out <dir>]');
}

async function loadInstance(instancePath) {
  const baseDir = dirname(resolve(instancePath));
  const raw = JSON.parse(await readFile(instancePath, 'utf8'));
  const readImageFile = async (relative) => {
    const buffer = await readFile(join(baseDir, relative));
    return decodePng(buffer);
  };
  const instance = { ...raw };
  instance.photos = await Promise.all(raw.photos.map(async photo => {
    const { imageFile, ...photoRest } = photo;
    if (!imageFile) throw new Error(`照片 ${photo.id ?? ''} 缺少 imageFile`);
    const image = await readImageFile(imageFile);
    if (image.width !== raw.width || image.height !== raw.height) {
      throw new Error(`照片 ${photo.id} 尺寸 ${image.width}x${image.height} 与实例 ${raw.width}x${raw.height} 不一致`);
    }
    return { ...photoRest, image };
  }));
  if (raw.productMaskFile) {
    const maskImage = await readImageFile(raw.productMaskFile);
    const mask = new Uint8Array(raw.width * raw.height);
    // 约定：掩码 PNG 中白色（三通道平均亮度 > 127）表示商品覆盖；
    // 若使用透明通道掩码，可在实例中设置 productMaskChannel: 'alpha'。
    const channel = raw.productMaskChannel ?? 'luma';
    for (let i = 0, p = 0; i < maskImage.pixels.length; i += 4, p += 1) {
      const [r, g, b, a] = [maskImage.pixels[i], maskImage.pixels[i + 1], maskImage.pixels[i + 2], maskImage.pixels[i + 3]];
      if (channel === 'alpha') mask[p] = a > 127 ? 1 : 0;
      else mask[p] = ((r + g + b) / 3 > 127) ? 1 : 0;
    }
    instance.productMask = mask;
  }
  if (!instance.productMask) {
    throw new Error('实例缺少 productMask（内联 Uint8Array 不可经 JSON 传递时请提供 productMaskFile）');
  }
  return instance;
}

function jsonSafe(value) {
  return JSON.parse(JSON.stringify(value));
}

export async function runCli(argv = process.argv) {
  const args = parseArgs(argv);
  if (args.help || !args.instance) {
    usage();
    if (args.help) return;
    throw new Error('缺少 --instance 参数');
  }
  const instancePath = resolve(args.instance);
  const outDir = resolve(args.out ?? join(dirname(instancePath), 'stage-out'));
  await mkdir(outDir, { recursive: true });

  const instance = await loadInstance(instancePath);
  const result = solveStage(instance);

  const rehearsal = renderRehearsal(instance, result);
  await writeFile(join(outDir, 'rehearsal.png'), encodePng(rehearsal.pixels, rehearsal.width, rehearsal.height));

  const summary = {
    status: result.status,
    exportAllowed: result.exportAllowed,
    explanationCount: result.explanations.length,
    chosenExplanationId: result.chosenExplanationId,
    product: result.product,
    regions: result.regions.map(region => ({
      id: region.id, slot1Id: region.slot1Id, slot2Id: region.slot2Id,
      productPixelCount: region.productPixelCount, confirmed: region.confirmed,
      pair: region.pair, candidatePairs: region.candidatePairs,
    })),
    explanations: result.explanations,
    conflicts: result.conflicts,
  };
  await writeFile(join(outDir, 'report.json'), `${JSON.stringify(jsonSafe(summary), null, 2)}\n`, 'utf8');

  if (result.status === 'complete' && result.exportAllowed) {
    const draft = buildConfirmedDraft(result);
    await writeFile(join(outDir, 'transparent-draft.png'), encodePng(draft, result.width, result.height));
    const preview = renderOnBackground(draft, result.width, result.height, parseBackground('#426c60'));
    await writeFile(join(outDir, 'preview-on-teal.png'), encodePng(preview.pixels, preview.width, preview.height));
  }

  console.log(JSON.stringify({
    outDir,
    status: result.status,
    exportAllowed: result.exportAllowed,
    explanationCount: result.explanations.length,
    confirmedPixels: result.product.confirmedPixels,
    pendingPixels: result.product.pendingPixels,
    conflictLines: result.conflicts?.lines ?? [],
  }, null, 2));
  return result;
}

const invokedDirectly = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  runCli().catch(error => { console.error('stage-cli 失败：', error); process.exit(1); });
}
