// 一次补拍选板的线性区间与分档规则。
// 所有颜色均为同一线性标尺上的归一化 RGB；每像素只有一个透过率 t。

export const RESHOOT_EPS = 1e-12;
export const DEFAULT_BIN_EDGES = [0, 0.25, 0.5, 0.75, 1];

export function defaultBoundaries() {
  return [DEFAULT_BIN_EDGES.slice(), DEFAULT_BIN_EDGES.slice(), DEFAULT_BIN_EDGES.slice()];
}

export function normalizeLinearColor(color, label) {
  if (!Array.isArray(color) || color.length !== 3) {
    throw new Error(`${label}须为包含 R、G、B 三个通道的数组`);
  }
  const rgb = color.map(Number);
  if (rgb.some(value => !Number.isFinite(value) || value < 0 || value > 1)) {
    throw new Error(`${label}的每个线性通道都须在 0 到 1 之间`);
  }
  return rgb;
}

export function normalizeBinEdges(edges, label) {
  if (!Array.isArray(edges) || edges.length < 2) {
    throw new Error(`${label}分档边界至少需要下界和上界两个值`);
  }
  const values = edges.map(Number);
  if (values.some(value => !Number.isFinite(value))) {
    throw new Error(`${label}分档边界必须都是有限数字`);
  }
  if (values[0] !== 0 || values[values.length - 1] !== 1) {
    throw new Error(`${label}分档边界的最小值须为 0、最大值须为 1`);
  }
  for (let i = 1; i < values.length; i += 1) {
    if (!(values[i - 1] < values[i])) {
      throw new Error(`${label}分档边界须严格递增`);
    }
  }
  return values;
}

// 既接受一组三个通道共用的边界，也接受每个通道各自的边界。
export function normalizeBoundaries(boundaries) {
  if (boundaries === undefined || boundaries === null) return defaultBoundaries();
  if (!Array.isArray(boundaries) || boundaries.length === 0) {
    throw new Error('分档边界须为数组');
  }
  const rows = Array.isArray(boundaries[0])
    ? boundaries
    : [boundaries, boundaries, boundaries];
  if (rows.length !== 3) throw new Error('每个通道都需要一组分档边界');
  return rows.map((edges, channel) => normalizeBinEdges(edges, `第 ${channel + 1} 通道`));
}

export function binCount(boundaries, channel) {
  return boundaries[channel].length - 1;
}

export function enumerateBinTuples(boundaries) {
  const counts = [0, 1, 2].map(channel => binCount(boundaries, channel));
  const total = counts[0] * counts[1] * counts[2];
  const tuples = [];
  for (let code = 0; code < total; code += 1) {
    let rest = code;
    const bins = [0, 0, 0];
    for (let channel = 0; channel < 3; channel += 1) {
      bins[channel] = rest % counts[channel];
      rest = Math.floor(rest / counts[channel]);
    }
    tuples.push(bins);
  }
  return tuples;
}

export function createInterval(lower = 0, upper = 1, options = {}) {
  return {
    lower,
    upper,
    lowerInclusive: options.lowerInclusive ?? true,
    upperInclusive: options.upperInclusive ?? true,
  };
}

function setLower(interval, value, inclusive) {
  if (value > interval.lower + RESHOOT_EPS) {
    interval.lower = value;
    interval.lowerInclusive = inclusive;
  } else if (Math.abs(value - interval.lower) <= RESHOOT_EPS) {
    interval.lower = Math.max(interval.lower, value);
    interval.lowerInclusive = interval.lowerInclusive && inclusive;
  } else if (value > interval.lower) {
    // 差异小于数值容差：保留已选边界，同时合并端点开闭语义。
    interval.lowerInclusive = interval.lowerInclusive && inclusive;
  } else if (value === interval.lower) {
    interval.lowerInclusive = interval.lowerInclusive && inclusive;
  }
}

function setUpper(interval, value, inclusive) {
  if (value < interval.upper - RESHOOT_EPS) {
    interval.upper = value;
    interval.upperInclusive = inclusive;
  } else if (Math.abs(value - interval.upper) <= RESHOOT_EPS) {
    interval.upper = Math.min(interval.upper, value);
    interval.upperInclusive = interval.upperInclusive && inclusive;
  } else if (value < interval.upper) {
    interval.upperInclusive = interval.upperInclusive && inclusive;
  } else if (value === interval.upper) {
    interval.upperInclusive = interval.upperInclusive && inclusive;
  }
}

export function intervalWidth(interval) {
  return Math.max(0, interval.upper - interval.lower);
}

export function isIntervalFeasible(interval) {
  if (interval.lower > interval.upper + RESHOOT_EPS) return false;
  if (Math.abs(interval.lower - interval.upper) <= RESHOOT_EPS) {
    return interval.lowerInclusive && interval.upperInclusive;
  }
  return true;
}

export function intervalMidpoint(interval) {
  return (interval.lower + interval.upper) / 2;
}

// 第一张精确照片给出的全部 t 解释。
// P_c = F_c + B0_c*t，且 0 <= F_c <= 1-t。
export function firstPhotoInterval(pixel, originalBackground) {
  const interval = createInterval(0, 1);
  for (let c = 0; c < 3; c += 1) {
    const p = pixel[c];
    const b = originalBackground[c];
    if (b > 0) setUpper(interval, p / b, true); // F_c >= 0
    if (b < 1) setUpper(interval, (1 - p) / (1 - b), true); // F_c <= 1-t
  }
  return interval;
}

// 将一个三通道档号组施加到由第一张照片确定的 t 区间上。
// 档位规则：[edges[q], edges[q+1})，最后一档 [edges[last], 1]。
export function applyBinTuple(initial, pixel, originalBackground, candidateBackground, bins, boundaries) {
  const interval = { ...initial };
  for (let c = 0; c < 3; c += 1) {
    const edges = boundaries[c];
    const q = bins[c];
    if (!Number.isInteger(q) || q < 0 || q >= edges.length - 1) {
      throw new Error(`第 ${c + 1} 通道档号超出边界范围`);
    }
    const lowEdge = edges[q];
    const highEdge = edges[q + 1];
    const isLastBin = q === edges.length - 2;
    const slope = candidateBackground[c] - originalBackground[c];
    const p = pixel[c];

    if (slope === 0) {
      const inside = isLastBin
        ? p >= lowEdge && p <= highEdge
        : p >= lowEdge && p < highEdge;
      if (!inside) return null;
      continue;
    }

    if (slope > 0) {
      // p + slope*t >= lowEdge
      setLower(interval, (lowEdge - p) / slope, true);
      // 上界档位：非末档为严格小于，末档含一。
      setUpper(interval, (highEdge - p) / slope, isLastBin);
    } else {
      // 斜率为负时，p + slope*t >= lowEdge 给出 t 的上界。
      setUpper(interval, (lowEdge - p) / slope, true);
      // p + slope*t < highEdge（或末档 <=）给出 t 的下界。
      setLower(interval, (highEdge - p) / slope, !isLastBin);
    }
  }
  return interval;
}

// 固定目标底色 T 时，G_c = P_c + (T_c-B0_c)*t。
export function targetChannelWidths(interval, pixel, originalBackground, targetBackground) {
  const span = intervalWidth(interval);
  return [0, 1, 2].map(c => Math.abs(targetBackground[c] - originalBackground[c]) * span);
}

export function widestTargetRange(interval, pixel, originalBackground, targetBackground) {
  const channelWidths = targetChannelWidths(interval, pixel, originalBackground, targetBackground);
  return {
    width: Math.max(...channelWidths),
    channelWidths,
    tBounds: {
      lower: interval.lower,
      upper: interval.upper,
      lowerInclusive: interval.lowerInclusive,
      upperInclusive: interval.upperInclusive,
    },
  };
}
