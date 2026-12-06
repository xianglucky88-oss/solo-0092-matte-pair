import { linear8 } from './srgb.js';

// 磨纹玻璃模式：
// 成像像素 i 在标定区内可从底图的正上/正下/正左/正右四个相邻像素取样，
// 每个成像像素最多由两个候选位置叠加，比例非负且在所有标定组与三个通道间共用。
//   G[k,i,c] = A[i,c] + Σ_d w[i,d] · B[k, neighbor(i,d), c]
// 其中 A 是黑底玻璃照在该成像像素的线性颜色。

export const GLASS_DIRECTIONS = [
  { code: 0, id: 'up', name: '正上', dx: 0, dy: -1 },
  { code: 1, id: 'down', name: '正下', dx: 0, dy: 1 },
  { code: 2, id: 'left', name: '正左', dx: -1, dy: 0 },
  { code: 3, id: 'right', name: '正右', dx: 1, dy: 0 },
];
export const DIRECTION_COUNT = GLASS_DIRECTIONS.length;
export const NO_DIRECTION = 255;

// 所有“至多两个候选位置”的支持集合（含空集），顺序确定以便报告稳定。
export const SPARSE_SUPPORTS = [[]];
for (let d = 0; d < DIRECTION_COUNT; d += 1) SPARSE_SUPPORTS.push([d]);
for (let a = 0; a < DIRECTION_COUNT; a += 1) {
  for (let b = a + 1; b < DIRECTION_COUNT; b += 1) SPARSE_SUPPORTS.push([a, b]);
}

export const GLASS_STATUS = {
  UNIQUE: 'unique', // 唯一合格解释，可交件
  INSUFFICIENT: 'insufficient', // 四个候选列中找不到三列线性无关，需补拍
  NO_EXPLANATION: 'noExplanation', // 标定充分但没有合格解释
  AMBIGUOUS: 'ambiguous', // 标定充分且存在多种解释
};

export const GLASS_DEFAULTS = {
  residualTol: 1e-6, // 无噪声线性数据下，重建残差的最大通道绝对值容差
  rankTol: 1e-9, // 列秩判定的相对主元容差
  nonnegTol: 1e-7, // 权重允许的数值负偏差
  weightEps: 1e-9, // 小于该值的权重按零权重处理（零权重位置不区分）
  weightMatchTol: 1e-6, // 同一解释在不同支持枚举下的权重一致容差
  capTol: 1e-6, // 全白底不超过满值的容差
};

/**
 * 把字节 RGBA/RGB 图像（sRGB 编码）转成线性光 Float64Array RGB。
 * 与纯色双底流程共用 domain/srgb.js 的标定线性表。
 */
export function linearImageFromBytes(image) {
  const { width, height } = image;
  const pixels = image.pixels;
  const count = width * height;
  const channels = pixels.length === count * 4 ? 4 : pixels.length === count * 3 ? 3 : 0;
  if (!channels) throw new Error('图像像素数据长度与宽高不匹配（须为 RGB 或 RGBA）');
  const data = new Float64Array(count * 3);
  for (let i = 0, p = 0; i < count; i += 1, p += channels) {
    data[i * 3] = linear8[pixels[p]];
    data[i * 3 + 1] = linear8[pixels[p + 1]];
    data[i * 3 + 2] = linear8[pixels[p + 2]];
  }
  return { width, height, data };
}

/**
 * 归一化线性图像输入：
 *  - { width, height, data }：data 为长度 W*H*3 的线性 RGB（[0,1]）
 *  - { width, height, pixels }：sRGB 字节 RGB/RGBA，自动线性化
 */
export function asLinearImage(image, label = '图像') {
  if (!image || !Number.isInteger(image.width) || !Number.isInteger(image.height)) {
    throw new Error(`${label}缺少有效的宽高`);
  }
  const { width, height } = image;
  if (width < 1 || height < 1 || width > 1024 || height > 1024) {
    throw new Error(`${label}宽高须在 1–1024 像素之间`);
  }
  if (image.data) {
    const data = image.data instanceof Float64Array ? image.data : Float64Array.from(image.data);
    if (data.length !== width * height * 3) throw new Error(`${label}线性数据长度与宽高不匹配`);
    for (let i = 0; i < data.length; i += 1) {
      if (!Number.isFinite(data[i])) throw new Error(`${label}线性颜色含非有限值`);
    }
    // 注：满值约束在解算阶段对“解释”强制（全白底 ≤1）；输入数据本身只要求有限。
    return { width, height, data };
  }
  if (image.pixels) return linearImageFromBytes(image);
  throw new Error(`${label}须提供线性 data 或 sRGB 字节 pixels`);
}

/** 标定区：矩形（含端点）或与底图同尺寸的蒙版（非零像素为区内）。 */
export function normalizeRegion(region, width, height) {
  if (!region) throw new Error('请在底图内圈出标定区（矩形区域或蒙版）');
  if (region.mask) {
    const mask = region.mask;
    if (mask.length !== width * height) throw new Error('标定区蒙版尺寸须与底图一致');
    const indices = [];
    let minX = width;
    let minY = height;
    let maxX = -1;
    let maxY = -1;
    for (let i = 0; i < width * height; i += 1) {
      if (mask[i] > 127) {
        indices.push(i);
        const x = i % width;
        const y = (i / width) | 0;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
    if (indices.length === 0) throw new Error('标定区为空，请重新圈定');
    return { kind: 'mask', mask, indices, bounds: { left: minX, top: minY, right: maxX, bottom: maxY } };
  }
  const { left, top, right, bottom } = region;
  if (![left, top, right, bottom].every(Number.isInteger)) {
    throw new Error('标定区坐标须为整数像素');
  }
  if (left < 0 || top < 0 || right >= width || bottom >= height || left > right || top > bottom) {
    throw new Error(`标定区矩形 ${left},${top},${right},${bottom} 超出 ${width}×${height} 底图范围`);
  }
  const indices = [];
  for (let y = top; y <= bottom; y += 1) {
    for (let x = left; x <= right; x += 1) indices.push(y * width + x);
  }
  return { kind: 'rect', left, top, right, bottom, indices, bounds: { left, top, right, bottom } };
}

/** 检查标定区内每个像素的四个候选邻点都在整张裸底图内。 */
function assertNeighborsInBounds(region, width, height) {
  for (const index of region.indices) {
    const x = index % width;
    const y = (index / width) | 0;
    for (const d of GLASS_DIRECTIONS) {
      const nx = x + d.dx;
      const ny = y + d.dy;
      if (nx < 0 || ny < 0 || nx >= width || ny >= height) {
        throw new Error(
          `标定区像素 (${x},${y}) 的${d.name}候选位置 (${nx},${ny}) 超出底图边界；`
          + '圈定区域时请距图像边缘至少留 1 像素，边上仍会读取整张裸底图',
        );
      }
    }
  }
}

/**
 * 列秩：columns 为 4 个等长向量（每个候选位置一列）。
 * 高斯消元（带列/行主元），返回秩与主元列编号。
 */
export function columnRank(columns, relativeTol = GLASS_DEFAULTS.rankTol) {
  const m = columns[0].length;
  const n = columns.length;
  const mat = new Float64Array(m * n);
  let scale = 0;
  for (let c = 0; c < n; c += 1) {
    const col = columns[c];
    if (col.length !== m) throw new Error('候选读数列长度不一致');
    for (let r = 0; r < m; r += 1) {
      const v = col[r];
      mat[r * n + c] = v;
      if (Math.abs(v) > scale) scale = Math.abs(v);
    }
  }
  const eps = relativeTol * Math.max(1, scale);
  let rank = 0;
  const pivots = [];
  for (let c = 0; c < n && rank < m; c += 1) {
    let pivotRow = rank;
    let best = Math.abs(mat[rank * n + c]);
    for (let r = rank + 1; r < m; r += 1) {
      const v = Math.abs(mat[r * n + c]);
      if (v > best) {
        best = v;
        pivotRow = r;
      }
    }
    if (best <= eps) continue;
    if (pivotRow !== rank) {
      for (let cc = c; cc < n; cc += 1) {
        const tmp = mat[rank * n + cc];
        mat[rank * n + cc] = mat[pivotRow * n + cc];
        mat[pivotRow * n + cc] = tmp;
      }
    }
    const pivot = mat[rank * n + c];
    for (let r = rank + 1; r < m; r += 1) {
      const factor = mat[r * n + c] / pivot;
      if (factor === 0) continue;
      mat[r * n + c] = 0;
      for (let cc = c + 1; cc < n; cc += 1) mat[r * n + cc] -= factor * mat[rank * n + cc];
    }
    pivots.push(c);
    rank += 1;
  }
  return { rank, pivots, eps };
}

/**
 * 为单个成像像素组装四列读数与观测向量。
 * q[d] 的第 k*3+c 项 = 第 k 组裸底图在候选位置 d 的通道 c 线性值；
 * y[k*3+c] = 第 k 组带玻璃图该像素值 − 黑底玻璃照该像素值。
 */
export function buildPixelColumns({ x, y: py, width, black, sets }) {
  const kCount = sets.length;
  const m = kCount * 3;
  const q = GLASS_DIRECTIONS.map(() => new Float64Array(m));
  const yv = new Float64Array(m);
  const pixelIndex = py * width + x;
  const aOff = pixelIndex * 3;
  const a = [black.data[aOff], black.data[aOff + 1], black.data[aOff + 2]];
  for (let k = 0; k < kCount; k += 1) {
    const base = sets[k].base.data;
    const glass = sets[k].glass.data;
    for (let d = 0; d < DIRECTION_COUNT; d += 1) {
      const dir = GLASS_DIRECTIONS[d];
      const nx = x + dir.dx;
      const ny = py + dir.dy;
      const baseOff = (ny * width + nx) * 3;
      for (let c = 0; c < 3; c += 1) q[d][k * 3 + c] = base[baseOff + c];
    }
    const gOff = pixelIndex * 3;
    for (let c = 0; c < 3; c += 1) yv[k * 3 + c] = glass[gOff + c] - a[c];
  }
  return { q, y: yv, a };
}

function residualStats(q, y, weightsByCode) {
  const m = y.length;
  let max = 0;
  let sumSq = 0;
  for (let r = 0; r < m; r += 1) {
    let predicted = 0;
    for (let d = 0; d < DIRECTION_COUNT; d += 1) predicted += weightsByCode[d] * q[d][r];
    const e = y[r] - predicted;
    const abs = Math.abs(e);
    if (abs > max) max = abs;
    sumSq += e * e;
  }
  return { max, rms: Math.sqrt(sumSq / m) };
}

/** 对一个支持集合求最小二乘权重（支持≤2，正规方程 + 显式 1/2 元解）。 */
function solveSupport(q, y, support) {
  const weights = new Array(DIRECTION_COUNT).fill(0);
  if (support.length === 0) {
    return { weights, singular: false, residual: residualStats(q, y, weights) };
  }
  if (support.length === 1) {
    const d = support[0];
    const qd = q[d];
    let aa = 0;
    let ay = 0;
    for (let r = 0; r < y.length; r += 1) {
      aa += qd[r] * qd[r];
      ay += qd[r] * y[r];
    }
    if (aa <= 1e-30) return { weights, singular: true, residual: residualStats(q, y, weights) };
    weights[d] = ay / aa;
    return { weights, singular: false, residual: residualStats(q, y, weights) };
  }
  const [aCode, bCode] = support;
  const qa = q[aCode];
  const qb = q[bCode];
  let aa = 0;
  let ab = 0;
  let bb = 0;
  let ay = 0;
  let by = 0;
  for (let r = 0; r < y.length; r += 1) {
    aa += qa[r] * qa[r];
    ab += qa[r] * qb[r];
    bb += qb[r] * qb[r];
    ay += qa[r] * y[r];
    by += qb[r] * y[r];
  }
  const det = aa * bb - ab * ab;
  if (!Number.isFinite(det) || Math.abs(det) <= 1e-12 * Math.max(aa * bb, 1e-30)) {
    return { weights, singular: true, residual: residualStats(q, y, weights) };
  }
  weights[aCode] = (ay * bb - ab * by) / det;
  weights[bCode] = (aa * by - ab * ay) / det;
  return { weights, singular: false, residual: residualStats(q, y, weights) };
}

function sameExplanation(first, second, tol) {
  if (first.dirs.length !== second.dirs.length) return false;
  for (let i = 0; i < first.dirs.length; i += 1) {
    if (first.dirs[i] !== second.dirs[i]) return false;
    if (Math.abs(first.weights[i] - second.weights[i]) > tol) return false;
  }
  return true;
}

/**
 * 标定区内单个像素的完整判定。
 * 返回 status 与全部合格解释（零权重位置已折叠，不参与区分）。
 */
export function analyzePixel({ x, y, width, black, sets, options = {} }) {
  const opts = { ...GLASS_DEFAULTS, ...options };
  const { q, y: obs, a } = buildPixelColumns({ x, y, width, black, sets });
  const rankInfo = columnRank(q, opts.rankTol);
  const baseRecord = { x, y, index: y * width + x, rank: rankInfo.rank, rankPivots: rankInfo.pivots };

  if (rankInfo.rank < 3) {
    return { ...baseRecord, status: GLASS_STATUS.INSUFFICIENT, explanations: [], plan: null };
  }

  const maxBlack = Math.max(a[0], a[1], a[2]);
  const explanations = [];
  for (const support of SPARSE_SUPPORTS) {
    const solved = solveSupport(q, obs, support);
    if (solved.singular) continue;
    if (solved.residual.max > opts.residualTol) continue;

    // 非负比例约束（允许求解级别的微小负偏差）。
    let negative = false;
    for (const d of support) {
      if (solved.weights[d] < -opts.nonnegTol) {
        negative = true;
        break;
      }
    }
    if (negative) continue;

    // 折叠数值零权重，得到“实际有贡献的位置及其比例”。
    const dirs = [];
    const weights = [];
    let sum = 0;
    for (const d of [0, 1, 2, 3]) {
      const w = Math.max(0, solved.weights[d]);
      if (w > opts.weightEps) {
        dirs.push(d);
        weights.push(w);
        sum += w;
      }
    }
    if (dirs.length > 2) continue; // 物理模型：最多两个位置
    // 全白底约束：A_c + Σw ≤ 1 对每个通道成立，等价于 Σw ≤ 1 − max_c A_c。
    const capLimit = 1 - maxBlack;
    if (sum > capLimit + opts.capTol) continue;

    const explanation = {
      dirs,
      weights,
      sum,
      residualMax: solved.residual.max,
      residualRms: solved.residual.rms,
      cap: { blackMax: maxBlack, sum, limit: capLimit },
    };
    if (!explanations.some(existing => sameExplanation(existing, explanation, opts.weightMatchTol))) {
      explanations.push(explanation);
    }
  }

  if (explanations.length === 0) {
    return { ...baseRecord, status: GLASS_STATUS.NO_EXPLANATION, explanations: [], plan: null };
  }
  if (explanations.length === 1) {
    const only = explanations[0];
    return {
      ...baseRecord,
      status: GLASS_STATUS.UNIQUE,
      explanations,
      plan: { dirs: only.dirs.slice(), weights: only.weights.slice() },
    };
  }
  return { ...baseRecord, status: GLASS_STATUS.AMBIGUOUS, explanations, plan: null };
}

/**
 * 执行磨纹玻璃标定。
 *
 * @param {Object} input
 * @param {LinearImage|ByteImage} input.black 黑底玻璃照（同尺寸）
 * @param {Array<{base: LinearImage|ByteImage, glass: LinearImage|ByteImage}>} input.sets
 *        至少三组已对齐标定数据，每组含同尺寸裸底图与带玻璃图
 * @param {{left:number,top:number,right:number,bottom:number}|{mask:ArrayLike<number>}} input.region
 * @param {Object} [input.options] 数值容差覆盖
 * @returns {CalibrationResult}
 */
export function calibrateGlass({ black, sets, region, options = {} }) {
  if (!Array.isArray(sets) || sets.length < 3) {
    throw new Error('磨纹玻璃模式需要至少三组已经对齐的棚拍标定数据（每组含裸底图和带玻璃图）');
  }
  const blackLinear = asLinearImage(black, '黑底玻璃照');
  const { width, height } = blackLinear;
  const normalizedSets = sets.map((pair, k) => {
    if (!pair || !pair.base || !pair.glass) throw new Error(`第 ${k + 1} 组标定数据缺少裸底图或带玻璃图`);
    const base = asLinearImage(pair.base, `第${k + 1}组裸底图`);
    const glass = asLinearImage(pair.glass, `第${k + 1}组带玻璃图`);
    if (base.width !== width || base.height !== height || glass.width !== width || glass.height !== height) {
      throw new Error(`第 ${k + 1} 组标定图与黑底玻璃照尺寸不一致（须全部同尺寸并对齐）`);
    }
    return { base, glass };
  });
  const normalizedRegion = normalizeRegion(region, width, height);
  assertNeighborsInBounds(normalizedRegion, width, height);

  const dirsPlan = new Uint8Array(width * height * 2).fill(NO_DIRECTION);
  const weightsPlan = new Float64Array(width * height * 2);
  const statusMap = new Uint8Array(width * height);
  const details = [];
  const problems = {
    [GLASS_STATUS.INSUFFICIENT]: [],
    [GLASS_STATUS.NO_EXPLANATION]: [],
    [GLASS_STATUS.AMBIGUOUS]: [],
  };
  let maxResidual = 0;

  for (const index of normalizedRegion.indices) {
    const x = index % width;
    const y = (index / width) | 0;
    const record = analyzePixel({ x, y, width, black: blackLinear, sets: normalizedSets, options });
    details.push(record);
    statusMap[index] = statusCode(record.status);
    if (record.status === GLASS_STATUS.UNIQUE) {
      const [d0, d1 = NO_DIRECTION] = record.plan.dirs;
      const [w0 = 0, w1 = 0] = record.plan.weights;
      dirsPlan[index * 2] = d0;
      dirsPlan[index * 2 + 1] = d1;
      weightsPlan[index * 2] = w0;
      weightsPlan[index * 2 + 1] = w1;
      maxResidual = Math.max(maxResidual, record.explanations[0].residualMax);
    } else {
      problems[record.status].push(record);
    }
  }

  const counts = {
    total: details.length,
    unique: details.filter(d => d.status === GLASS_STATUS.UNIQUE).length,
    [GLASS_STATUS.INSUFFICIENT]: problems[GLASS_STATUS.INSUFFICIENT].length,
    [GLASS_STATUS.NO_EXPLANATION]: problems[GLASS_STATUS.NO_EXPLANATION].length,
    [GLASS_STATUS.AMBIGUOUS]: problems[GLASS_STATUS.AMBIGUOUS].length,
  };
  const ok = counts[GLASS_STATUS.INSUFFICIENT] === 0
    && counts[GLASS_STATUS.NO_EXPLANATION] === 0
    && counts[GLASS_STATUS.AMBIGUOUS] === 0;

  return {
    format: 'matte-pair-glass-calibration',
    width,
    height,
    groupCount: normalizedSets.length,
    region: normalizedRegion,
    black: blackLinear,
    sets: normalizedSets,
    options: { ...GLASS_DEFAULTS, ...options },
    details,
    statusMap,
    plan: { dirs: dirsPlan, weights: weightsPlan },
    counts,
    problems,
    maxResidual,
    ok,
  };
}

function statusCode(status) {
  switch (status) {
    case GLASS_STATUS.UNIQUE: return 1;
    case GLASS_STATUS.INSUFFICIENT: return 2;
    case GLASS_STATUS.NO_EXPLANATION: return 3;
    case GLASS_STATUS.AMBIGUOUS: return 4;
    default: return 0;
  }
}

/** 把判定结果整理成可序列化的报告对象（位置 + 分类 + 备选解释）。 */
export function buildGlassReport(result) {
  const point = record => ({
    x: record.x,
    y: record.y,
    rank: record.rank,
  });
  return {
    format: 'matte-pair-glass-report',
    ok: result.ok,
    width: result.width,
    height: result.height,
    groupCount: result.groupCount,
    region: describeRegion(result.region),
    counts: result.counts,
    maxResidual: result.maxResidual,
    insufficient: result.problems[GLASS_STATUS.INSUFFICIENT].map(point),
    noExplanation: result.problems[GLASS_STATUS.NO_EXPLANATION].map(point),
    ambiguous: result.problems[GLASS_STATUS.AMBIGUOUS].map(record => ({
      ...point(record),
      explanations: record.explanations.map(ex => ({
        positions: ex.dirs.map(d => GLASS_DIRECTIONS[d].id),
        names: ex.dirs.map(d => GLASS_DIRECTIONS[d].name),
        weights: ex.weights.map(w => Number(w.toFixed(12))),
        sum: Number(ex.sum.toFixed(12)),
      })),
    })),
  };
}

export function describeRegion(region) {
  if (region.kind === 'rect') {
    return { kind: 'rect', left: region.left, top: region.top, right: region.right, bottom: region.bottom };
  }
  return { kind: 'mask', bounds: region.bounds, pixels: region.indices.length };
}
