// 双底台 · 预演渲染
// 用选定的同一份完整解释恢复已确认区域的商品像素，叠到透明棋盘底上预览；
// 未确认区域用琥珀色斜纹标出「待补拍」，并描出两张照片各自圈定的板位边界
// （两套边界错开可见）。导出用的纯透明稿由 stage-solve.buildConfirmedDraft 生成。

function blendOverChecker(rgba, idx4, x, y) {
  const checker = ((Math.floor(x / 8) + Math.floor(y / 8)) % 2 === 0)
    ? [236, 236, 236]
    : [206, 206, 206];
  const a = rgba[idx4 + 3] / 255;
  return [
    Math.round(rgba[idx4] * a + checker[0] * (1 - a)),
    Math.round(rgba[idx4 + 1] * a + checker[1] * (1 - a)),
    Math.round(rgba[idx4 + 2] * a + checker[2] * (1 - a)),
    255,
  ];
}

function setPixel(image, x, y, color) {
  if (x < 0 || y < 0 || x >= image.width || y >= image.height) return;
  const p = (y * image.width + x) * 4;
  image.pixels[p] = color[0];
  image.pixels[p + 1] = color[1];
  image.pixels[p + 2] = color[2];
  image.pixels[p + 3] = color[3] ?? 255;
}

function strokeRect(image, rect, color, thickness = 1) {
  for (let t = 0; t < thickness; t += 1) {
    for (let x = rect.x - t; x < rect.x + rect.w + t; x += 1) {
      setPixel(image, x, rect.y - t, color);
      setPixel(image, x, rect.y + rect.h - 1 + t, color);
    }
    for (let y = rect.y - t; y < rect.y + rect.h + t; y += 1) {
      setPixel(image, rect.x - t, y, color);
      setPixel(image, rect.x + rect.w - 1 + t, y, color);
    }
  }
}

// 区域内斜纹（琥珀色半透明感用双色交替像素模拟）。
function hatchRect(image, rect, color) {
  for (let y = rect.y; y < rect.y + rect.h; y += 1) {
    for (let x = rect.x; x < rect.x + rect.w; x += 1) {
      if (((x - rect.x + (y - rect.y)) % 10 + 10) % 10 < 2) {
        const p = (y * image.width + x) * 4;
        image.pixels[p] = Math.round(image.pixels[p] * 0.35 + color[0] * 0.65);
        image.pixels[p + 1] = Math.round(image.pixels[p + 1] * 0.35 + color[1] * 0.65);
        image.pixels[p + 2] = Math.round(image.pixels[p + 2] * 0.35 + color[2] * 0.65);
      }
    }
  }
}

// result: solveStage 的返回；instance 用于取板位圈选矩形。
export function renderRehearsal(instance, result) {
  const { width, height } = instance;
  const canvas = { width, height, pixels: new Uint8ClampedArray(width * height * 4) };

  // 1) 棋盘底
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const color = ((Math.floor(x / 8) + Math.floor(y / 8)) % 2 === 0)
        ? [238, 238, 238, 255]
        : [205, 205, 205, 255];
      setPixel(canvas, x, y, color);
    }
  }

  // 2) 已确认商品区：把同一份解释恢复的 matte 合成到棋盘上
  if (result.matteRgba) {
    for (let idx = 0; idx < width * height; idx += 1) {
      if (!result.confirmedMask[idx]) continue;
      const x = idx % width;
      const y = Math.floor(idx / width);
      const blended = blendOverChecker(result.matteRgba, idx * 4, x, y);
      setPixel(canvas, x, y, blended);
    }
  }

  // 3) 未确认商品区：琥珀底 + 斜纹（歧义但存在完整解释 -> 待补拍）；
  //    无解时把冲突区域改为红色斜纹（jointProduct 只标诊断出的冲突区域，
  //    曝光/指派类无解则标出全部商品区域）。
  const conflictRegionIds = new Set(
    (result.conflicts?.productRegions ?? [])
      .filter(entry => entry.regionId !== null && entry.regionId !== undefined && entry.dominantReason)
      .map(entry => entry.regionId),
  );
  const jointProductConflict = result.status === 'none' && result.conflicts?.kind === 'jointProduct';
  const noSolution = result.status === 'none';
  for (let idx = 0; idx < width * height; idx += 1) {
    if (!result.pendingMask[idx]) continue;
    const x = idx % width;
    const y = Math.floor(idx / width);
    const p = idx * 4;
    canvas.pixels[p] = Math.round(canvas.pixels[p] * 0.25 + 255 * 0.75);
    canvas.pixels[p + 1] = Math.round(canvas.pixels[p + 1] * 0.25 + 176 * 0.75);
    canvas.pixels[p + 2] = Math.round(canvas.pixels[p + 2] * 0.25 + 32 * 0.75);
    canvas.pixels[p + 3] = 255;
  }
  for (const region of result.regions) {
    if (!(region.productPixelCount > 0 && !region.confirmed && region.rect)) continue;
    const isDiagnosedConflict = conflictRegionIds.has(region.id);
    const markConflict = noSolution && (!jointProductConflict || isDiagnosedConflict);
    if (markConflict) {
      hatchRect(canvas, region.rect, [122, 18, 18, 255]);
      strokeRect(canvas, region.rect, [206, 48, 48, 255], 1);
    } else {
      hatchRect(canvas, region.rect, [120, 64, 0, 255]);
      strokeRect(canvas, region.rect, [214, 122, 0, 255], 1);
    }
  }

  // 4) 板位圈选边界：照片1 青色、照片2 品红（错开的两套摆板边界）
  for (const slot of instance.photos[0].slots) {
    if (slot.rect) strokeRect(canvas, slot.rect, [0, 150, 170, 255], 1);
  }
  for (const slot of instance.photos[1].slots) {
    if (slot.rect) strokeRect(canvas, slot.rect, [200, 40, 160, 255], 1);
  }

  // 5) 灰阶块小框（白色描边，便于在预演图上核对曝光见证位置）
  for (const photo of instance.photos) {
    for (const block of photo.grayBlocks) strokeRect(canvas, block.rect, [255, 255, 255, 255], 1);
  }

  return canvas;
}

// 把纯透明稿合成到指定纯色底上，生成「换底预览」图（RGB 不透明）。
export function renderOnBackground(draftRgba, width, height, backgroundLinear) {
  const bg = backgroundLinear.map(v => Math.round(Math.max(0, Math.min(1, v)) * 255));
  const canvas = { width, height, pixels: new Uint8ClampedArray(width * height * 4) };
  for (let idx = 0; idx < width * height; idx += 1) {
    const p = idx * 4;
    const a = draftRgba[p + 3] / 255;
    canvas.pixels[p] = Math.round(draftRgba[p] * a + bg[0] * (1 - a));
    canvas.pixels[p + 1] = Math.round(draftRgba[p + 1] * a + bg[1] * (1 - a));
    canvas.pixels[p + 2] = Math.round(draftRgba[p + 2] * a + bg[2] * (1 - a));
    canvas.pixels[p + 3] = 255;
  }
  return canvas;
}
