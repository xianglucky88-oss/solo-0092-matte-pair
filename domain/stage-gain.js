// 双底台 · 线性化读数与统一增益校正
import { linear8 } from './srgb.js';

// sRGB 字节图 -> 线性光读数（每像素 3 通道，Float32）。
export function linearizeImage(image) {
  const { pixels } = image;
  const count = pixels.length / 4;
  const linear = new Float32Array(count * 3);
  for (let i = 0, p = 0; i < pixels.length; i += 4, p += 3) {
    linear[p] = linear8[pixels[i]];
    linear[p + 1] = linear8[pixels[i + 1]];
    linear[p + 2] = linear8[pixels[i + 2]];
  }
  return linear;
}

export function readLinearAt(linear, width, x, y) {
  const p = (y * width + x) * 3;
  return [linear[p], linear[p + 1], linear[p + 2]];
}

// 校正后的线性读数：O = M / g（M 为线性化后读数，g 为该照片统一正增益）。
export function correctGain(measurement, gain) {
  return [measurement[0] / gain, measurement[1] / gain, measurement[2] / gain];
}

const INF = Number.POSITIVE_INFINITY;

// 单个通道在「线性单通道绝对误差 ε」下对增益 g 的可行区间。
// 约束：|m/g - c| <= ε，g > 0。
//   m/g <= c+ε  -> g >= m/(c+ε)
//   m/g >= c-ε  -> 当 c-ε>0 时 g <= m/(c-ε)
export function gainChannelInterval(m, c, eps) {
  const low = m / Math.max(c + eps, 1e-12);
  if (c - eps > 0) return [low, m / (c - eps)];
  return [low, INF];
}

export function intersectIntervals(intervals) {
  let lo = 0;
  let hi = INF;
  for (const [a, b] of intervals) {
    if (a > lo) lo = a;
    if (b < hi) hi = b;
  }
  if (!(lo <= hi + 1e-12)) return null;
  return [lo, hi];
}

// constraints: [{ m:[r,g,b] 线性化读数, c:[r,g,b] 已知标准线性值, ref?, x?, y? }]
// 与照片允许增益范围求交，返回 { range(含允许范围)|null, constraintRange(仅见证约束)|null, perChannel, violations }。
export function gainIntervalForConstraints(constraints, allowedRange, eps) {
  const intervals = [[allowedRange.min, allowedRange.max]];
  const constraintIntervals = [];
  const perChannel = [];
  const violations = [];
  for (const constraint of constraints) {
    for (let channel = 0; channel < 3; channel += 1) {
      const m = constraint.m[channel];
      const c = constraint.c[channel];
      const interval = gainChannelInterval(m, c, eps);
      intervals.push(interval);
      constraintIntervals.push(interval);
      perChannel.push({ ref: constraint.ref ?? null, channel, m, c, interval });
      if (interval[0] > interval[1] + 1e-12) {
        violations.push({ ...constraint, channel, interval });
      }
    }
  }
  return {
    range: intersectIntervals(intervals),
    constraintRange: intersectIntervals(constraintIntervals),
    perChannel,
    violations,
  };
}

// 最小二乘意义下最贴合全部见证读数的增益：
// min_g Σ_channels (m_c/g - c_c)^2 的闭式解 g = Σ m_c^2 / Σ m_c c_c。
// （读数 m 是「增益 × 标准线性值」的线性化结果，故 m≈g_true·c。）
export function fitGainLeastSquares(constraints) {
  let cross = 0;
  let energy = 0;
  for (const constraint of constraints) {
    for (let c = 0; c < 3; c += 1) {
      cross += constraint.m[c] * constraint.c[c];
      energy += constraint.m[c] * constraint.m[c];
    }
  }
  if (cross < 1e-18) return 1;
  return energy / cross;
}

export function maxAbsCorrectedError(constraints, gain) {
  let worst = 0;
  for (const constraint of constraints) {
    for (let c = 0; c < 3; c += 1) {
      const error = Math.abs(constraint.m[c] / gain - constraint.c[c]);
      if (error > worst) worst = error;
    }
  }
  return worst;
}

export function clampGain(gain, range) {
  return Math.min(range[1], Math.max(range[0], gain));
}

// 在可行区间内挑选若干确定性候选增益（最小二乘锚点 + 等分网格 + 端点）。
export function gainCandidates(range, fit) {
  const [lo, hi] = range;
  const candidates = [];
  const push = value => {
    const g = Math.min(hi, Math.max(lo, value));
    if (!candidates.some(existing => Math.abs(existing - g) < 1e-9)) candidates.push(g);
  };
  push(fit);
  for (let i = 0; i <= 6; i += 1) push(lo + ((hi - lo) * i) / 6);
  return candidates.sort((a, b) => a - b);
}
