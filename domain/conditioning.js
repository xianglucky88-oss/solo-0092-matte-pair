import { difference, dot, mean } from './vector.js';
export function prepareBackgrounds(first, second) {
  const delta = difference(first, second);
  const power = dot(delta, delta);
  if (power < 0.0025) throw new Error('两张底色在线性光空间中太接近，无法稳定求解');
  return { first, second, delta, power, average: mean(first, second) };
}
