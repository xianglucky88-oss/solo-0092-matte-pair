// 双底台 · 多板位编排解算 —— 实例模型与区域划分
// 纯领域模块：不依赖 Node API，可同时被 Node 演示脚本与浏览器页面引用。
//
// 实例（StageInstance）约定：
// {
//   width, height,                 // 两张照片同尺寸、像素对齐
//   tolerance,                     // 摄影师给的线性单通道绝对误差 ε
//   cards: [{ id, name, linear:[r,g,b] }],      // 色卡目录（已知线性色值）
//   photos: [{
//     id, image: { width, height, pixels: Uint8ClampedArray }, // 不透明 sRGB RGBA 字节图
//     gainRange: { min, max },     // 该照片允许的正曝光增益范围
//     slots: [{                    // 摄影师圈出的互不重叠板位
//       id, label, rect:{x,y,w,h}, // 轴对齐圈选（也支持 polygon）
//       polygon:[[x,y],...],
//       candidates: [cardId...],  // 该板位的候选色卡编号
//       witnesses: [{x,y}...]      // 确实露出空底的见证像素
//     }],
//     grayBlocks: [{ id, rect:{x,y,w,h}, standard:[r,g,b] }] // 灰阶见证块（已知标准线性值）
//   }],
//   productMask: Uint8Array(width*height), // 商品覆盖范围（1=商品像素），两图共用同一对齐掩码
//   originalRegistration: { ... }  // 原登记记录（可保留，但不参与定案）
// }

export const STAGE_DEFAULTS = {
  tolerance: 0.015,
  maxEnumeratedExplanations: 200000,
};

export function assert(condition, message) {
  if (!condition) throw new Error(`双底台实例无效：${message}`);
}

export function validateInstance(instance) {
  assert(instance && typeof instance === 'object', '缺少实例对象');
  const { width, height } = instance;
  assert(Number.isInteger(width) && Number.isInteger(height) && width > 0 && height > 0, '图像尺寸须为正整数');
  assert(width <= 1024 && height <= 1024, '图像各边不得超过 1024 像素');
  assert(Array.isArray(instance.cards) && instance.cards.length > 0, '缺少色卡目录');
  const cardIds = new Set();
  for (const card of instance.cards) {
    assert(typeof card.id === 'string' && card.id.length > 0, '色卡编号须为非空字符串');
    assert(!cardIds.has(card.id), `色卡编号重复：${card.id}`);
    cardIds.add(card.id);
    assert(Array.isArray(card.linear) && card.linear.length === 3, `色卡 ${card.id} 须有三个线性通道`);
    for (const value of card.linear) assert(Number.isFinite(value) && value >= 0 && value <= 1, `色卡 ${card.id} 线性色值须在 [0,1]`);
  }
  assert(Array.isArray(instance.photos) && instance.photos.length === 2, '须有两张已对齐照片');
  instance.photos.forEach((photo, photoIndex) => {
    const tag = `照片${photoIndex + 1}`;
    assert(photo.id, `${tag} 缺少 id`);
    assert(photo.image && photo.image.width === width && photo.image.height === height, `${tag} 尺寸与基准不一致`);
    assert(photo.image.pixels.length === width * height * 4, `${tag} 像素数据长度不匹配`);
    for (let i = 3; i < photo.image.pixels.length; i += 4) {
      assert(photo.image.pixels[i] === 255, `${tag} 须为不透明图像（alpha=255）`);
    }
    const range = photo.gainRange;
    assert(range && Number.isFinite(range.min) && Number.isFinite(range.max), `${tag} 缺少增益范围`);
    assert(range.min > 0 && range.max >= range.min, `${tag} 增益范围须为正值且 min<=max`);
    assert(Array.isArray(photo.slots) && photo.slots.length > 0, `${tag} 缺少圈出板位`);
    const slotIds = new Set();
    for (const slot of photo.slots) {
      assert(slot.id && !slotIds.has(slot.id), `${tag} 板位 id 重复或缺失`);
      slotIds.add(slot.id);
      assert(Array.isArray(slot.candidates) && slot.candidates.length > 0, `板位 ${slot.id} 缺少候选色卡`);
      for (const cardId of slot.candidates) assert(cardIds.has(cardId), `板位 ${slot.id} 候选色卡 ${cardId} 不在色卡目录`);
      assert(Array.isArray(slot.witnesses) && slot.witnesses.length > 0, `板位 ${slot.id} 缺少空底见证像素`);
      for (const point of slot.witnesses) {
        assert(Number.isInteger(point.x) && Number.isInteger(point.y) && point.x >= 0 && point.x < width && point.y >= 0 && point.y < height, `板位 ${slot.id} 见证像素坐标越界`);
      }
      assert(slot.rect || slot.polygon, `板位 ${slot.id} 缺少圈选区域`);
    }
    assert(Array.isArray(photo.grayBlocks) && photo.grayBlocks.length > 0, `${tag} 缺少灰阶见证块`);
    for (const block of photo.grayBlocks) {
      assert(block.rect, `灰阶块 ${block.id} 缺少 rect`);
      assert(Array.isArray(block.standard) && block.standard.length === 3, `灰阶块 ${block.id} 缺少标准线性值`);
      for (const value of block.standard) assert(Number.isFinite(value) && value >= 0 && value <= 1, `灰阶块 ${block.id} 标准值须在 [0,1]`);
    }
  });
  assert(instance.productMask instanceof Uint8Array && instance.productMask.length === width * height, '商品掩码长度不匹配');
  return instance;
}

export function cardsById(instance) {
  return new Map(instance.cards.map(card => [card.id, card]));
}

function pointInPolygon(x, y, polygon) {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const [xi, yi] = polygon[i];
    const [xj, yj] = polygon[j];
    const intersect = ((yi > y) !== (yj > y)) && (x < ((xj - xi) * (y - yi)) / ((yj - yi) || 1e-12) + xi);
    if (intersect) inside = !inside;
  }
  return inside;
}

export function slotContains(slot, x, y) {
  if (slot.polygon) return pointInPolygon(x + 0.5, y + 0.5, slot.polygon);
  const r = slot.rect;
  return x >= r.x && y >= r.y && x < r.x + r.w && y < r.y + r.h;
}

// 把一张照片的板位圈选光栅化为标签图：值为 slot 下标 +1，圈外为 0。
// 板位互不重叠；若出现重叠（数据错误），后圈的板位覆盖并由调用方按实例规则拒绝。
export function rasterizeSlots(photo, width, height) {
  const labels = new Int16Array(width * height);
  photo.slots.forEach((slot, slotIndex) => {
    const value = slotIndex + 1;
    if (slot.polygon) {
      for (let y = 0; y < height; y += 1) {
        for (let x = 0; x < width; x += 1) {
          if (pointInPolygon(x + 0.5, y + 0.5, slot.polygon)) labels[y * width + x] = value;
        }
      }
    } else {
      const r = slot.rect;
      const x0 = Math.max(0, r.x);
      const y0 = Math.max(0, r.y);
      const x1 = Math.min(width, r.x + r.w);
      const y1 = Math.min(height, r.y + r.h);
      for (let y = y0; y < y1; y += 1) {
        const row = y * width;
        for (let x = x0; x < x1; x += 1) labels[row + x] = value;
      }
    }
  });
  return labels;
}

export function rectsOverlap(a, b) {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

// 校验同一照片内圈选板位互不重叠（题目保证；这里显式检查以便给出诊断）。
export function findOverlappingSlots(photo) {
  const overlaps = [];
  for (let i = 0; i < photo.slots.length; i += 1) {
    for (let j = i + 1; j < photo.slots.length; j += 1) {
      const a = photo.slots[i];
      const b = photo.slots[j];
      const overlap = a.rect && b.rect ? rectsOverlap(a.rect, b.rect)
        : (() => {
          for (const p of a.polygon ?? []) { /* 多边形情形在光栅化层面检测 */ }
          return null;
        })();
      if (overlap) overlaps.push([a.id, b.id]);
    }
  }
  return overlaps;
}

// 叠加两张照片的板位划分，得到原子区域（同一区域内像素在两图中所属板位对恒定）。
// 轴对齐矩形情形下区域也是矩形；通用情形按像素扫描。
export function buildOverlayRegions(instance, labelsByPhoto) {
  const { width, height } = instance;
  const [labels1, labels2] = labelsByPhoto;
  const regionOf = new Int32Array(width * height).fill(-1);
  const buckets = new Map();
  const regions = [];
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const idx = y * width + x;
      const l1 = labels1[idx];
      const l2 = labels2[idx];
      const key = `${l1}|${l2}`;
      let regionId = buckets.get(key);
      if (regionId === undefined) {
        regionId = regions.length;
        buckets.set(key, regionId);
        const slot1 = l1 > 0 ? instance.photos[0].slots[l1 - 1] : null;
        const slot2 = l2 > 0 ? instance.photos[1].slots[l2 - 1] : null;
        regions.push({
          id: regionId,
          key,
          slot1Id: slot1 ? slot1.id : null,
          slot2Id: slot2 ? slot2.id : null,
          slot1Index: l1 - 1,
          slot2Index: l2 - 1,
          bothBoards: l1 > 0 && l2 > 0,
          minX: x, minY: y, maxX: x, maxY: y,
          count: 0,
        });
      }
      regionOf[idx] = regionId;
      const region = regions[regionId];
      region.count += 1;
      if (x < region.minX) region.minX = x;
      if (y < region.minY) region.minY = y;
      if (x > region.maxX) region.maxX = x;
      if (y > region.maxY) region.maxY = y;
    }
  }
  for (const region of regions) {
    region.rect = { x: region.minX, y: region.minY, w: region.maxX - region.minX + 1, h: region.maxY - region.minY + 1 };
    region.indices = new Int32Array(region.count);
    region.count = 0;
  }
  for (let idx = 0; idx < width * height; idx += 1) {
    const region = regions[regionOf[idx]];
    region.indices[region.count += 1] = idx;
  }
  return { regionOf, regions };
}

// 商品像素按叠加区域分组；返回 { byRegion: Map(regionId -> Int32Array), outside: Int32Array, total }
export function groupProductPixels(instance, overlay) {
  const { productMask, width, height } = instance;
  const buckets = new Map();
  const outside = [];
  let total = 0;
  for (let idx = 0; idx < width * height; idx += 1) {
    if (!productMask[idx]) continue;
    total += 1;
    const regionId = overlay.regionOf[idx];
    if (regionId < 0 || !overlay.regions[regionId].bothBoards) {
      outside.push(idx);
      continue;
    }
    let list = buckets.get(regionId);
    if (!list) { list = []; buckets.set(regionId, list); }
    list.push(idx);
  }
  const byRegion = new Map();
  for (const [regionId, list] of buckets) byRegion.set(regionId, Int32Array.from(list));
  return { byRegion, outside: Int32Array.from(outside), total };
}

export function pixelXY(index, width) {
  return { x: index % width, y: Math.floor(index / width) };
}
