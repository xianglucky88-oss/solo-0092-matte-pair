import { linear8 } from './srgb.js';

const EPS = 1e-10;

function firstByteAbove(value) {
  if (value <= 0) return 0;
  let low = 0;
  let high = 255;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (linear8[middle] < value) low = middle + 1;
    else high = middle;
  }
  return low;
}

function zeroAlphaWorks(transmission, color, posters, tolerance) {
  for (let channel = 0; channel < 3; channel += 1) {
    for (const poster of posters) {
      const expected = poster[channel] * (transmission[channel] - 1) + color[channel];
      if (Math.abs(expected) > tolerance + EPS) return false;
    }
  }
  return true;
}

function solveChannel(transmission, color, posters, ratio, channel, tolerance) {
  let low = -Infinity;
  let high = Infinity;
  for (const poster of posters) {
    const base = poster[channel] * (transmission + ratio - 1) + color;
    low = Math.max(low, (base - tolerance) / ratio);
    high = Math.min(high, (base + tolerance) / ratio);
  }
  if (low > high + EPS || low > 1 + EPS || high < -EPS) return null;
  const lower = Math.max(0, low);
  const upper = Math.min(1, high);
  const byte = firstByteAbove(lower);
  if (byte > 255 || linear8[byte] > upper + EPS) return null;
  return byte;
}

function attempt(transmission, color, posters, alpha, tolerance, output) {
  if (alpha === 0) {
    if (!zeroAlphaWorks(transmission, color, posters, tolerance)) return null;
    output[0] = 0;
    output[1] = 0;
    output[2] = 0;
    return { alpha: 0, color: [0, 0, 0] };
  }
  const ratio = alpha / 255;
  for (let channel = 0; channel < 3; channel += 1) {
    const byte = solveChannel(transmission[channel], color[channel], posters, ratio, channel, tolerance);
    if (byte === null) return null;
    output[channel] = byte;
  }
  return { alpha, color: output.slice() };
}

function lowerBound(transmission, color, posters, tolerance) {
  let low = 0;
  for (let channel = 0; channel < 3; channel += 1) {
    for (const poster of posters) {
      const background = poster[channel];
      const base = background * (transmission[channel] - 1) + color[channel];
      if (background < 1 - EPS) low = Math.max(low, (base - tolerance) / (1 - background));
      if (background > EPS) low = Math.max(low, -(base + tolerance) / background);
    }
  }
  return Math.max(0, low);
}

function attemptsAt(transmission, color, posters, tolerance) {
  const candidates = [255, 254, 252, 248, 240, 224, 208, 192, 176, 160, 144, 128, 112, 96, 80, 64, 48, 32, 16, 0];
  const start = lowerBound(transmission, color, posters, tolerance);
  const low = Math.max(0, Math.ceil(255 * start - EPS));
  for (const alpha of candidates) if (alpha >= low) return alpha;
  return low;
}

export function solveNormalPixel(transmission, color, posters, tolerance) {
  const output = [0, 0, 0];
  const zero = attempt(transmission, color, posters, 0, tolerance, output);
  if (zero) return zero;
  const start = Math.max(0, Math.ceil(255 * lowerBound(transmission, color, posters, tolerance) - EPS));
  for (let alpha = 255; alpha >= start; alpha -= 1) {
    const solution = attempt(transmission, color, posters, alpha, tolerance, output);
    if (solution) return solution;
  }
  return null;
}

export function normalVersion(result, posters) {
  if (!Number.isFinite(result.deliveryTolerance) || result.deliveryTolerance < 0 || result.deliveryTolerance > 1) throw new Error('交件容差须为 0–1 之间的线性单通道绝对差');
  if (!posters.length) throw new Error('至少需要一个海报底色');
  const rgba = new Uint8ClampedArray(result.count * 4);
  let failed = 0;
  let worst = 0;
  for (let index = 0; index < result.count; index += 1) {
    const transmission = [result.transmission[index * 3], result.transmission[index * 3 + 1], result.transmission[index * 3 + 2]];
    const color = [result.color[index * 3], result.color[index * 3 + 1], result.color[index * 3 + 2]];
    const solution = solveNormalPixel(transmission, color, posters, result.deliveryTolerance);
    if (!solution) {
      failed += 1;
      continue;
    }
    let error = 0;
    if (solution.alpha === 0) {
      for (let channel = 0; channel < 3; channel += 1) {
        for (const poster of posters) error = Math.max(error, Math.abs(poster[channel] * (transmission[channel] - 1) + color[channel]));
      }
    } else {
      const ratio = solution.alpha / 255;
      for (let channel = 0; channel < 3; channel += 1) {
        for (const poster of posters) {
          const composed = poster[channel] * (transmission[channel] + ratio - 1) + color[channel];
          error = Math.max(error, Math.abs(composed - linear8[solution.color[channel]] * ratio));
        }
      }
    }
    if (error > worst) worst = error;
    rgba[index * 4] = solution.color[0];
    rgba[index * 4 + 1] = solution.color[1];
    rgba[index * 4 + 2] = solution.color[2];
    rgba[index * 4 + 3] = solution.alpha;
  }
  return { exists: failed === 0, failed, worst, rgba, width: result.width, height: result.height };
}

export function normalComposite(version, index, background) {
  const alpha = version.rgba[index * 4 + 3] / 255;
  return [0, 1, 2].map(channel => linear8[version.rgba[index * 4 + channel]] * alpha + background[channel] * (1 - alpha));
}
