import { validateSize } from './bounds.js';
import {
  normalizeBoundaries,
  normalizeLinearColor,
} from './reshoot-interval.js';

function normalizeCandidate(candidate, index) {
  const source = Array.isArray(candidate)
    ? candidate
    : candidate?.rgb ?? candidate?.color ?? candidate?.background;
  const rgb = normalizeLinearColor(source, `候选底板 ${index + 1}`);
  const name = Array.isArray(candidate)
    ? `候选底板 ${index + 1}`
    : String(candidate?.name ?? candidate?.label ?? `候选底板 ${index + 1}`);
  const id = Array.isArray(candidate)
    ? `candidate-${index}`
    : String(candidate?.id ?? `candidate-${index}`);
  return { index, id, name, rgb };
}

// 登记一次“首拍 + 候选板 + 目标底色 + 分档规则”的补拍案件。
// pixels 为长度 width*height*3 的扁平线性 RGB，或 [[r,g,b], ...]。
export function registerReshoot(input = {}) {
  if (typeof input !== 'object' || input === null) throw new Error('补拍案件须为对象');

  const firstPhoto = input.firstPhoto ?? input.photo ?? null;
  const width = Number(input.width ?? firstPhoto?.width);
  const height = Number(input.height ?? firstPhoto?.height);
  validateSize(width, height);

  const pixelSource = input.pixels ?? input.rgb ?? firstPhoto?.pixels ?? firstPhoto?.rgb;
  if (pixelSource === undefined || pixelSource === null) {
    throw new Error('请登记第一张精确 RGB 照片的线性像素');
  }

  const count = width * height;
  let pixels;
  if (Array.isArray(pixelSource) && Array.isArray(pixelSource[0])) {
    if (pixelSource.length !== count) throw new Error('首拍像素数量与宽高不一致');
    pixels = new Float64Array(count * 3);
    pixelSource.forEach((pixel, i) => {
      const rgb = normalizeLinearColor(pixel, `第 ${i + 1} 个首拍像素`);
      pixels.set(rgb, i * 3);
    });
  } else {
    const values = Array.from(pixelSource);
    if (values.length !== count * 3) {
      throw new Error('首拍扁平 RGB 数据长度须等于 width*height*3');
    }
    pixels = new Float64Array(count * 3);
    for (let i = 0; i < values.length; i += 1) {
      const value = Number(values[i]);
      if (!Number.isFinite(value) || value < 0 || value > 1) {
        throw new Error(`首拍第 ${i + 1} 个线性通道须在 0 到 1 之间`);
      }
      pixels[i] = value;
    }
  }

  const originalBackground = normalizeLinearColor(
    input.originalBackground ?? input.firstBackground ?? input.originalColor ?? input.background,
    '首拍纯底色',
  );
  const targetBackground = normalizeLinearColor(
    input.targetBackground ?? input.previewBackground ?? input.targetColor ?? input.outputBackground,
    '最终预览底色',
  );

  const candidateSource = input.candidates ?? input.boards ?? input.candidateBoards;
  if (!Array.isArray(candidateSource) || candidateSource.length < 2) {
    throw new Error('至少需要登记两块候选底板');
  }
  const candidates = candidateSource.map(normalizeCandidate);
  const boundaries = normalizeBoundaries(input.boundaries ?? input.binBoundaries ?? input.edges);

  return {
    kind: 'reshoot-case',
    width,
    height,
    count,
    pixels,
    rgb: pixels,
    originalBackground,
    targetBackground,
    candidates,
    boundaries,
    binCounts: [0, 1, 2].map(c => boundaries[c].length - 1),
  };
}

export function resolveCandidateIndex(caseRecord, selection) {
  if (typeof selection === 'number' && Number.isInteger(selection)) {
    if (selection < 0 || selection >= caseRecord.candidates.length) {
      throw new Error('确认的候选底板顺序无效');
    }
    return selection;
  }
  if (typeof selection === 'string') {
    const byId = caseRecord.candidates.findIndex(candidate => candidate.id === selection);
    if (byId >= 0) return byId;
    const byName = caseRecord.candidates.findIndex(candidate => candidate.name === selection);
    if (byName >= 0) return byName;
    const asNumber = Number(selection);
    if (Number.isInteger(asNumber) && asNumber >= 0 && asNumber < caseRecord.candidates.length) {
      return asNumber;
    }
  }
  if (selection && typeof selection === 'object') {
    if (Number.isInteger(selection.index)) return resolveCandidateIndex(caseRecord, selection.index);
    if (typeof selection.id === 'string') return resolveCandidateIndex(caseRecord, selection.id);
  }
  throw new Error('请确认使用哪一块候选底板');
}

export function normalizeActualBins(actualBins, caseRecord) {
  const count = caseRecord.count;
  let rows;
  if (Array.isArray(actualBins) && Array.isArray(actualBins[0])) {
    rows = actualBins.map(row => Array.from(row).map(Number));
    if (rows.length !== count) throw new Error('实际档号的像素数量与案件不一致');
  } else {
    const flat = Array.from(actualBins).map(Number);
    if (flat.length !== count * 3) {
      throw new Error(`实际档号须为 ${count} 个像素 × 3 通道，或每像素一组三通道档号`);
    }
    rows = [];
    for (let i = 0; i < count; i += 1) rows.push(flat.slice(i * 3, (i + 1) * 3));
  }

  return rows.map((bins, pixelIndex) => {
    if (bins.length !== 3) throw new Error(`第 ${pixelIndex + 1} 个像素必须给出三个通道档号`);
    return bins.map((q, channel) => {
      const max = caseRecord.binCounts[channel] - 1;
      if (!Number.isInteger(q) || q < 0 || q > max) {
        throw new Error(`第 ${pixelIndex + 1} 像素第 ${channel + 1} 通道档号超出 0–${max}`);
      }
      return q;
    });
  });
}

export function pixelCoordinates(caseRecord, pixelIndex) {
  return {
    x: pixelIndex % caseRecord.width,
    y: Math.floor(pixelIndex / caseRecord.width),
  };
}
