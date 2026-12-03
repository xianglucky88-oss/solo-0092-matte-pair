import { summarize } from '../domain/diagnostics.js';
export function showStats(element, result, limit) {
  const stats = summarize(result.errors, limit);
  element.textContent = `${result.width} × ${result.height} · 底色间距 ${result.separation.toFixed(3)} · 平均残差 ${stats.average.toFixed(4)} · 超阈值 ${stats.flagged.toLocaleString()} / ${stats.total.toLocaleString()}`;
}
