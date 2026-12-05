// 双底台 · 业务演示素材生成器（纯领域模块，Node 与浏览器均可引用）
// 构造一套完整的「两张已对齐商品照片 + 圈选板位 + 候选色卡 + 见证像素 + 灰阶块」，
// 并按已知真值渲染 8 位 sRGB 照片（含量化），供 solveStage 端到端验证。
//
// 场景布局（W=220,H=160）：
//   底部 y=146..154 为三块灰阶见证；板位带 y=16..144。
//   照片1 四条竖板切分 x: 0|64|128|176|220
//   照片2 四条竖板切分 x: 0|72|136|184|220   （边界错开）
//   商品 = 花瓶主体（跨核心区域）+ 右侧吊牌（落在 R4 叠加区）。

import { writeRgba } from './encode.js';
import { composite } from './composite.js';
import { rasterizeSlots } from './stage-model.js';

export const FIXTURE_WIDTH = 220;
export const FIXTURE_HEIGHT = 160;
export const FIXTURE_EPS = 0.015;

export const STAGE_CARDS = [
  { id: 'K_CREAM', name: 'C01 米白', linear: [0.8, 0.75, 0.64] },
  { id: 'K_NAVY', name: 'C02 靛蓝', linear: [0.045, 0.1, 0.2] },
  { id: 'K_GREEN', name: 'C03 松绿', linear: [0.08, 0.28, 0.18] },
  { id: 'K_GOLD', name: 'C04 明黄', linear: [0.82, 0.58, 0.08] },
  { id: 'K_RED', name: 'C05 绛红', linear: [0.42, 0.05, 0.07] },
  { id: 'K_GRAY', name: 'C06 暖灰', linear: [0.42, 0.4, 0.37] },
  // 与 K_GREEN 仅差 1.5% 的近色卡：在 ε 容差下与正卡不可区分，用于构造真实歧义。
  { id: 'K_NEAR_GREEN', name: 'C07 松绿近卡', linear: [0.08 * 0.985, 0.28 * 0.985, 0.18 * 0.985] },
];

const GRAY_BLOCKS = [
  { id: 'GY_D', rect: { x: 8, y: 146, w: 16, h: 8 }, standard: [0.16, 0.16, 0.16] },
  { id: 'GY_M', rect: { x: 30, y: 146, w: 16, h: 8 }, standard: [0.42, 0.42, 0.42] },
  { id: 'GY_L', rect: { x: 52, y: 146, w: 16, h: 8 }, standard: [0.72, 0.72, 0.72] },
];

// 每个板位需要的空底见证像素数量（坐标由 selectWitnessPoints 确定性挑选，
// 保证落在商品覆盖与灰阶块之外、且在板位内均匀散开）。
const LAYOUT_P1 = [
  { id: 'P1_A', rect: { x: 0, y: 16, w: 64, h: 128 }, trueCard: 'K_CREAM', candidates: ['K_CREAM', 'K_GRAY', 'K_RED'], witnessCount: 8 },
  { id: 'P1_B', rect: { x: 64, y: 16, w: 64, h: 128 }, trueCard: 'K_NAVY', candidates: ['K_NAVY', 'K_GREEN', 'K_RED'], witnessCount: 10 },
  { id: 'P1_C', rect: { x: 128, y: 16, w: 48, h: 128 }, trueCard: 'K_GREEN', candidates: ['K_GREEN', 'K_RED', 'K_GRAY'], witnessCount: 10 },
  { id: 'P1_D', rect: { x: 176, y: 16, w: 44, h: 128 }, trueCard: 'K_GOLD', candidates: ['K_GOLD', 'K_CREAM', 'K_NAVY'], witnessCount: 6 },
];
const LAYOUT_P2 = [
  { id: 'P2_A', rect: { x: 0, y: 16, w: 72, h: 128 }, trueCard: 'K_RED', candidates: ['K_RED', 'K_CREAM', 'K_GRAY'], witnessCount: 8 },
  { id: 'P2_B', rect: { x: 72, y: 16, w: 64, h: 128 }, trueCard: 'K_GOLD', candidates: ['K_GOLD', 'K_GRAY', 'K_RED'], witnessCount: 10 },
  { id: 'P2_C', rect: { x: 136, y: 16, w: 48, h: 128 }, trueCard: 'K_GRAY', candidates: ['K_GRAY', 'K_GREEN', 'K_CREAM'], witnessCount: 10 },
  { id: 'P2_D', rect: { x: 184, y: 16, w: 36, h: 128 }, trueCard: 'K_CREAM', candidates: ['K_CREAM', 'K_GOLD', 'K_GREEN'], witnessCount: 6 },
];

export const TAG_TRAP_COORD = { x: 153, y: 91 }; // 吊牌内部、R4 叠加区（P1_C/P2_C）

function clamp01(v) { return Math.max(0, Math.min(1, v)); }

function rectCoverage(cx, cy, x0, y0, x1, y1) {
  const dx = Math.max(x0 - cx, 0, cx - x1);
  const dy = Math.max(y0 - cy, 0, cy - y1);
  const distance = Math.hypot(dx, dy);
  return clamp01(1 - distance / 1.2);
}

// 商品覆盖率（含 1px 抗锯齿边），返回 0..1。
export function productCoverage(x, y) {
  const cx = x + 0.5;
  const cy = y + 0.5;
  const er = Math.hypot((cx - 100) / 30, (cy - 88) / 44);
  const body = clamp01((1.06 - er) / 0.12);
  const neck = rectCoverage(cx, cy, 92, 30, 108, 48);
  const cap = rectCoverage(cx, cy, 90, 24, 110, 34);
  const tag = rectCoverage(cx, cy, 140, 78, 166, 104);
  return Math.max(body, neck, cap, tag);
}

// 商品前景色：确定性的釉面渐变 + 波纹，通道始终合法且留有余量。
export function productForeground(x, y) {
  const wave = Math.sin(x * 0.11 + y * 0.07) ** 2;
  return [
    clamp01(0.18 + 0.5 * wave + 0.08 * (y / FIXTURE_HEIGHT)),
    clamp01(0.1 + 0.28 * (0.5 + 0.5 * Math.sin(x * 0.09)) + 0.12 * wave),
    clamp01(0.35 + 0.42 * (0.5 + 0.5 * Math.cos(y * 0.13 + x * 0.05))),
  ];
}

function makeImage(width, height) {
  return { width, height, pixels: new Uint8ClampedArray(width * height * 4) };
}

function paintLinear(image, index, colorLinear, gain) {
  const captured = [colorLinear[0] * gain, colorLinear[1] * gain, colorLinear[2] * gain];
  writeRgba(image.pixels, index * 4, captured, 1);
}

function selectWitnessPoints(rect, count, width, height) {
  const candidates = [];
  for (let y = rect.y + 4; y < rect.y + rect.h - 4; y += 2) {
    for (let x = rect.x + 4; x < rect.x + rect.w - 4; x += 2) {
      if (productCoverage(x, y) > 0.001) continue;
      if (GRAY_BLOCKS.some(block => {
        const r = block.rect;
        return x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h;
      })) continue;
      candidates.push({ x, y });
    }
  }
  if (candidates.length < count) throw new Error(`板位 ${rect.x},${rect.y} 可用空底见证点不足`);
  const centerX = rect.x + rect.w / 2;
  const centerY = rect.y + rect.h / 2;
  candidates.sort((a, b) => Math.hypot(a.x - centerX, a.y - centerY) - Math.hypot(b.x - centerX, b.y - centerY));
  const chosen = [candidates.shift()];
  while (chosen.length < count) {
    let bestIndex = 0;
    let bestDistance = -1;
    for (let i = 0; i < candidates.length; i += 1) {
      let nearest = Infinity;
      for (const point of chosen) nearest = Math.min(nearest, Math.hypot(candidates[i].x - point.x, candidates[i].y - point.y));
      if (nearest > bestDistance) { bestDistance = nearest; bestIndex = i; }
    }
    chosen.push(candidates.splice(bestIndex, 1)[0]);
  }
  return chosen;
}

function buildPhoto(layout, gain, cardsById, width, height, productMask) {
  const image = makeImage(width, height);
  // 未标注的舞台边底（不参与任何验收）。
  for (let idx = 0; idx < width * height; idx += 1) paintLinear(image, idx, [0.025, 0.025, 0.03], gain);

  const slots = layout.map(entry => ({
    id: entry.id,
    label: entry.id,
    rect: { ...entry.rect },
    candidates: [...entry.candidates],
    witnesses: selectWitnessPoints(entry.rect, entry.witnessCount, width, height),
  }));

  // 先铺板位实底色。
  for (const entry of layout) {
    const card = cardsById.get(entry.trueCard);
    const r = entry.rect;
    for (let y = r.y; y < r.y + r.h; y += 1) {
      for (let x = r.x; x < r.x + r.w; x += 1) {
        paintLinear(image, y * width + x, card.linear, gain);
      }
    }
  }

  // 再合成商品像素（两图共用同一覆盖/前景，仅板色与增益不同）。
  const labels = rasterizeSlots({ slots }, width, height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const idx = y * width + x;
      const alpha = productMask[idx] ? productCoverage(x, y) : 0;
      if (alpha <= 0) continue;
      const label = labels[idx];
      const entry = layout[label - 1];
      const background = cardsById.get(entry.trueCard).linear;
      const foreground = productForeground(x, y);
      const scene = composite(foreground, background, alpha);
      paintLinear(image, idx, scene, gain);
    }
  }

  // 灰阶见证块。
  for (const block of GRAY_BLOCKS) {
    const r = block.rect;
    for (let y = r.y; y < r.y + r.h; y += 1) {
      for (let x = r.x; x < r.x + r.w; x += 1) {
        paintLinear(image, y * width + x, block.standard, gain);
      }
    }
  }

  return { image, slots, grayBlocks: GRAY_BLOCKS.map(b => ({ ...b, rect: { ...b.rect }, standard: [...b.standard] })) };
}

// 构造演示实例。ambiguous=true 时给照片1 的 P1_C 增加近色候选卡，
// 使「正卡 vs 近卡」两份完整解释并存（对应区域不能确认）。
export function buildStageFixture({ ambiguous = false } = {}) {
  const width = FIXTURE_WIDTH;
  const height = FIXTURE_HEIGHT;
  const cards = STAGE_CARDS.map(card => ({ ...card, linear: [...card.linear] }));
  const cardsById = new Map(cards.map(card => [card.id, card]));

  const productMask = new Uint8Array(width * height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (productCoverage(x, y) > 0.02) productMask[y * width + x] = 1;
    }
  }

  const layout1 = LAYOUT_P1.map(entry => ({
    ...entry,
    candidates: entry.id === 'P1_C' && ambiguous
      ? ['K_GREEN', 'K_NEAR_GREEN', 'K_RED', 'K_GRAY']
      : [...entry.candidates],
  }));
  const layout2 = LAYOUT_P2.map(entry => ({ ...entry, candidates: [...entry.candidates] }));

  const photo1 = buildPhoto(layout1, 1.0, cardsById, width, height, productMask);
  const photo2 = buildPhoto(layout2, 0.97, cardsById, width, height, productMask);

  const instance = {
    width,
    height,
    tolerance: FIXTURE_EPS,
    cards,
    photos: [
      {
        id: 'P1-摆板甲',
        image: photo1.image,
        gainRange: { min: 0.9, max: 1.1 },
        slots: photo1.slots,
        grayBlocks: photo1.grayBlocks,
      },
      {
        id: 'P2-摆板乙',
        image: photo2.image,
        gainRange: { min: 0.88, max: 1.05 },
        slots: photo2.slots,
        grayBlocks: photo2.grayBlocks,
      },
    ],
    productMask,
    originalRegistration: {
      kind: 'photographer-circled-registration',
      retained: true,
      note: '摄影师原圈板位、候选编号与见证像素原样存档；任何旧登记猜测均不用于替未确认区定案。',
      priorGuess: { 'P1_C': ambiguous ? 'K_NEAR_GREEN' : 'K_GREEN' },
    },
  };

  const truth = {
    gains: [1.0, 0.97],
    assignments: [
      Object.fromEntries(LAYOUT_P1.map(e => [e.id, e.trueCard])),
      Object.fromEntries(LAYOUT_P2.map(e => [e.id, e.trueCard])),
    ],
    tagCoord: TAG_TRAP_COORD,
    ambiguousNearCard: 'K_NEAR_GREEN',
  };
  return { instance, truth };
}

// 深拷贝实例（图像字节与掩码复制），用于构造冲突变体而不污染主素材。
export function cloneStageInstance(instance) {
  return {
    ...instance,
    cards: instance.cards.map(c => ({ ...c, linear: [...c.linear] })),
    productMask: new Uint8Array(instance.productMask),
    photos: instance.photos.map(photo => ({
      ...photo,
      gainRange: { ...photo.gainRange },
      image: { width: photo.image.width, height: photo.image.height, pixels: new Uint8ClampedArray(photo.image.pixels) },
      slots: photo.slots.map(slot => ({
        ...slot,
        rect: slot.rect ? { ...slot.rect } : undefined,
        candidates: [...slot.candidates],
        witnesses: slot.witnesses.map(p => ({ ...p })),
      })),
      grayBlocks: photo.grayBlocks.map(b => ({ ...b, rect: { ...b.rect }, standard: [...b.standard] })),
    })),
    originalRegistration: instance.originalRegistration ? { ...instance.originalRegistration } : undefined,
  };
}

// 越界色陷阱：在吊牌内部同一对齐像素上写入一对互相矛盾、
// 解析反解会得到合法 α≈0.25 但前景 R≈2.4（远超合法线性范围 [0,1]）的观测。
// 该越界幅度无法被见证增益区间的微小摆动或 ε 容差吸收，求解器必须拒绝，
// 而不是把 F_R 截回 1 后判为通过。
export function contaminateGamutTrap(instance, coord = TAG_TRAP_COORD) {
  const { x, y } = coord;
  const idx = y * instance.width + x;
  // 由 α=0.25、F_big=[2.4,0.5,0.4] 与 R5 板色 B1=K_GREEN、B2=K_GRAY 正算得到。
  const o1Target = [0.66, 0.335, 0.235];
  const o2Target = [0.915, 0.425, 0.3775];
  const g1 = 1.0;
  const g2 = 0.97;
  writeRgba(instance.photos[0].image.pixels, idx * 4, o1Target.map(v => v * g1), 1);
  writeRgba(instance.photos[1].image.pixels, idx * 4, o2Target.map(v => v * g2), 1);
  return { index: idx, x, y, intendedAlpha: 0.25, intendedForeground: [2.4, 0.5, 0.4] };
}
