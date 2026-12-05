// 双底台 · 商品像素的双底联合解释
//
// 两张对齐照片对同一商品像素给出增益校正后的线性观测 O1、O2，
// 它在两图中所属板位的色卡线性色为 B1、B2。模型（线性光合成）：
//   O_k = α F + (1-α) B_k,  k=1,2
// 其中 α∈[0,1] 为两图共用覆盖率，F∈[0,1]^3 为一份合法（未预乘）前景色。
// 验收按摄影师给定的线性单通道绝对误差 ε：六个通道各自 |残差| <= ε。
//
// 关键纪律：若解析反解得到的 α 或 F 越界，该候选解释直接不成立；
// 绝不把越界 F 截断回 [0,1] 后冒充通过。

import { dot } from './vector.js';

const EPS_SLACK = 1e-9;

// 计算单通道下「存在合法 F_c」时 α 的可行区间。
// 对固定 α>0，照片 k 对 F_c 的约束为：
//   F_c ∈ [ Bk + (Ek-ε)/α, Bk + (Ek+ε)/α ],  Ek = Ok - Bk
// 再与 F_c∈[0,1] 求交；max(下界) <= min(上界) 等价于所有下界-上界对不等式成立，
// 每个不等式乘 α>0 后都是关于 α 的线性半直线。三通道取交集即全局 α 区间。
function channelAlphaInterval(o1, o2, b1, b2, eps) {
  const e1 = o1 - b1;
  const e2 = o2 - b2;
  let lo = 0;
  let hi = 1;
  let alphaZeroOK = true;

  if (Math.abs(o1 - b1) > eps + EPS_SLACK || Math.abs(o2 - b2) > eps + EPS_SLACK) {
    alphaZeroOK = false;
  }

  // 下界候选 L = p + q/α；上界候选 U = r + s/α。
  const lowers = [
    { p: 0, q: 0 },
    { p: b1, q: e1 - eps },
    { p: b2, q: e2 - eps },
  ];
  const uppers = [
    { r: 1, s: 0 },
    { r: b1, s: e1 + eps },
    { r: b2, s: e2 + eps },
  ];

  for (const lower of lowers) {
    for (const upper of uppers) {
      // L <= U  <=>  (p-r) α + (q-s) <= 0
      const A = lower.p - upper.r;
      const B = lower.q - upper.s;
      if (Math.abs(A) < 1e-14) {
        if (B > EPS_SLACK) return { feasible: false };
        continue;
      }
      const root = -B / A;
      if (A > 0) hi = Math.min(hi, root);
      else lo = Math.max(lo, root);
    }
  }

  const positiveOK = lo <= hi + 1e-10 && hi >= -EPS_SLACK && lo <= 1 + EPS_SLACK;
  return { feasible: alphaZeroOK || positiveOK, alphaLo: Math.max(0, lo), alphaHi: Math.min(1, hi), alphaZeroOK };
}

// 仅判定可行性（供大规模 CSP 扫描，早停由调用方组织）。
export function pixelFeasible(o1, o2, b1, b2, eps) {
  for (let c = 0; c < 3; c += 1) {
    const result = channelAlphaInterval(o1[c], o2[c], b1[c], b2[c], eps);
    if (!result.feasible) return false;
  }
  return true;
}

// 解析双底反解（最小二乘意义）：
//   1-α = dot(O1-O2, B1-B2) / |B1-B2|^2
//   F   = (mean(O1,O2) - (1-α) mean(B1,B2)) / α
export function analyticInversion(o1, o2, b1, b2) {
  const deltaObs = [o1[0] - o2[0], o1[1] - o2[1], o1[2] - o2[2]];
  const deltaBg = [b1[0] - b2[0], b1[1] - b2[1], b1[2] - b2[2]];
  const power = dot(deltaBg, deltaBg);
  let coverage; // α
  if (power < 1e-14) {
    coverage = 0.5; // 两底同色时差异方向无信息，交给容差区间裁定
  } else {
    const backgroundShare = dot(deltaObs, deltaBg) / power; // 1-α
    coverage = 1 - backgroundShare;
  }
  const meanObs = [(o1[0] + o2[0]) / 2, (o1[1] + o2[1]) / 2, (o1[2] + o2[2]) / 2];
  const meanBg = [(b1[0] + b2[0]) / 2, (b1[1] + b2[1]) / 2, (b1[2] + b2[2]) / 2];
  let foreground;
  if (coverage <= 1e-10) {
    foreground = [0, 0, 0]; // 零覆盖约定：透明黑
  } else {
    foreground = meanObs.map((value, c) => (value - (1 - coverage) * meanBg[c]) / coverage);
  }
  return { alpha: coverage, foreground };
}

function intervalForegroundAtAlpha(o1, o2, b1, b2, eps, alpha) {
  const result = [];
  for (let c = 0; c < 3; c += 1) {
    if (alpha <= 1e-10) {
      // α=0 时前景不参与合成，取合法黑；背景是否吻合由可行性保证。
      result.push(0);
      continue;
    }
    const e1 = o1[c] - b1[c];
    const e2 = o2[c] - b2[c];
    let lo = Math.max(0, b1[c] + (e1 - eps) / alpha, b2[c] + (e2 - eps) / alpha);
    let hi = Math.min(1, b1[c] + (e1 + eps) / alpha, b2[c] + (e2 + eps) / alpha);
    if (lo > hi + 1e-10) {
      // 数值边界抖动：取解析值并在下一步验证
      const f = ((o1[c] + o2[c]) / 2 - (1 - alpha) * (b1[c] + b2[c]) / 2) / alpha;
      result.push(f);
    } else {
      result.push((lo + hi) / 2);
    }
  }
  return result;
}

function maxChannelResidual(o1, o2, b1, b2, foreground, alpha) {
  let worst = 0;
  for (let c = 0; c < 3; c += 1) {
    const pred1 = alpha * foreground[c] + (1 - alpha) * b1[c];
    const pred2 = alpha * foreground[c] + (1 - alpha) * b2[c];
    worst = Math.max(worst, Math.abs(o1[c] - pred1), Math.abs(o2[c] - pred2));
  }
  return worst;
}

// 完整解释一个商品像素：可行则给出可用于恢复的 α、F 与实际最大通道残差；
// 不可行时给出分类原因，供冲突诊断（绝不截断越界色）。
export function explainPixel(o1, o2, b1, b2, eps) {
  const channelIntervals = [];
  for (let c = 0; c < 3; c += 1) {
    const interval = channelAlphaInterval(o1[c], o2[c], b1[c], b2[c], eps);
    if (!interval.feasible) {
      const analytic = analyticInversion(o1, o2, b1, b2);
      const reason = classifyFailure(o1, o2, b1, b2, analytic, eps);
      return { ok: false, reason, analytic };
    }
    channelIntervals.push(interval);
  }
  const alphaLo = Math.max(...channelIntervals.map(i => i.alphaLo ?? 0));
  const alphaHi = Math.min(...channelIntervals.map(i => i.alphaHi ?? 1));
  const alphaZeroOK = channelIntervals.every(i => i.alphaZeroOK);

  const analytic = analyticInversion(o1, o2, b1, b2);
  let alpha;
  if (alphaZeroOK && analytic.alpha <= 0) {
    alpha = 0;
  } else if (alphaLo <= alphaHi + 1e-10) {
    alpha = Math.min(alphaHi, Math.max(alphaLo, analytic.alpha));
  } else if (alphaZeroOK) {
    alpha = 0;
  } else {
    return { ok: false, reason: classifyFailure(o1, o2, b1, b2, analytic, eps), analytic };
  }

  let foreground = analytic.foreground;
  const analyticLegal = alpha > 1e-10 &&
    analytic.foreground.every(f => Number.isFinite(f) && f >= -1e-9 && f <= 1 + 1e-9) &&
    analytic.alpha >= -1e-9 && analytic.alpha <= 1 + 1e-9;
  let residual = maxChannelResidual(o1, o2, b1, b2, foreground, alpha);
  if (!analyticLegal || residual > eps + 1e-9) {
    // 解析解落在容差/边界外：在容差可行区间内选合法 F（这是容差验收允许的恢复）。
    foreground = intervalForegroundAtAlpha(o1, o2, b1, b2, eps, alpha);
    residual = maxChannelResidual(o1, o2, b1, b2, foreground, alpha);
  }
  const legal = foreground.every(f => Number.isFinite(f) && f >= 0 && f <= 1) && alpha >= 0 && alpha <= 1;
  if (!legal || residual > eps + 1e-8) {
    return { ok: false, reason: classifyFailure(o1, o2, b1, b2, analytic, eps), analytic, alpha, foreground, residual };
  }
  return { ok: true, alpha, foreground, residual, analytic };
}

// 失败分类：优先报告「算出的覆盖率/前景色越界」这类被明令禁止截回的情形。
function classifyFailure(o1, o2, b1, b2, analytic, eps) {
  const { alpha, foreground } = analytic;
  if (!Number.isFinite(alpha) || alpha < -1e-6 || alpha > 1 + 1e-6) return 'coverageOutOfRange';
  if (alpha <= 1e-10) {
    const bgError = Math.max(
      ...[0, 1, 2].map(c => Math.max(Math.abs(o1[c] - b1[c]), Math.abs(o2[c] - b2[c]))),
    );
    return bgError > eps + 1e-9 ? 'backgroundMismatch' : 'toleranceExceeded';
  }
  const outOfRange = foreground.some(f => !Number.isFinite(f) || f < -1e-6 || f > 1 + 1e-6);
  if (outOfRange) return 'foregroundOutOfRange';
  const residual = maxChannelResidual(o1, o2, b1, b2, foreground, Math.min(1, Math.max(0, alpha)));
  return residual > eps + 1e-9 ? 'toleranceExceeded' : 'toleranceExceeded';
}

export const FAILURE_REASONS = {
  coverageOutOfRange: '反解覆盖率 α 超出 [0,1]',
  foregroundOutOfRange: '反解前景色越出合法线性范围 [0,1]（不得截回）',
  backgroundMismatch: '零覆盖像素与两板色均不吻合',
  toleranceExceeded: '六通道残差超过摄影师给定绝对误差',
};
