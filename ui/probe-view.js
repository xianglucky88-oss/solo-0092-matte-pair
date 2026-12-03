import { inspectPixel } from '../domain/probe.js';
export function showProbe(element, result, x, y) {
  const pixel = inspectPixel(result, x, y);
  element.textContent = `(${x}, ${y}) · α ${pixel.alpha.toFixed(3)} · RGB ${pixel.rgb.join(' / ')} · 残差 ${pixel.error.toFixed(4)}`;
}
