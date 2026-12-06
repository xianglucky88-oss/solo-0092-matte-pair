import { GLASS_DIRECTIONS } from './glass-model.js';

function pointLine(p) {
  return `  · (${p.x}, ${p.y})（候选列秩 ${p.rank}）`;
}

/** 把 buildGlassReport 的结构化报告渲染为中文终端文本。 */
export function formatGlassReport(report) {
  const lines = [];
  lines.push(`磨纹玻璃标定报告 · ${report.width}×${report.height} · ${report.groupCount} 组标定`);
  lines.push(`标定区：${describeRegionText(report.region)}`);
  lines.push(
    `像素合计 ${report.counts.total}：唯一 ${report.counts.unique}，`
    + `标定不足 ${report.counts.insufficient}，无合格解释 ${report.counts.noExplanation}，`
    + `多种解释 ${report.counts.ambiguous}；最大重建残差 ${report.maxResidual.toExponential(2)}`,
  );
  if (report.ok) {
    lines.push('结论：标定区内每个像素均唯一确定，可生成玻璃交件。');
    return lines.join('\n');
  }
  if (report.insufficient.length > 0) {
    lines.push('');
    lines.push(`【需补拍】${report.insufficient.length} 个像素的四个候选读数中找不到三列线性无关：`);
    lines.push(...report.insufficient.slice(0, 50).map(pointLine));
    if (report.insufficient.length > 50) lines.push(`  … 其余 ${report.insufficient.length - 50} 个见报告 JSON`);
    lines.push('请增加构图差异更大的标定组（如不同文字海报/彩色底图）后重新标定。');
  }
  if (report.noExplanation.length > 0) {
    lines.push('');
    lines.push(`【没有合格解释】${report.noExplanation.length} 个像素无法用“至多两个非负位置 + 黑底值 + 全白底满值约束”同时重现所有标定组：`);
    lines.push(...report.noExplanation.slice(0, 50).map(pointLine));
    if (report.noExplanation.length > 50) lines.push(`  … 其余 ${report.noExplanation.length - 50} 个见报告 JSON`);
    lines.push('请核对该像素附近的对齐、黑底玻璃照与标定图是否为同一玻璃、数据是否为线性值。');
  }
  if (report.ambiguous.length > 0) {
    lines.push('');
    lines.push(`【仍有多种解释】${report.ambiguous.length} 个像素存在多组都合格的取样位置与比例：`);
    for (const item of report.ambiguous.slice(0, 20)) {
      lines.push(`  · (${item.x}, ${item.y})（候选列秩 ${item.rank}）`);
      item.explanations.forEach((ex, i) => {
        const parts = ex.positions.map((id, d) => `${ex.names[d]} ${ex.weights[d].toFixed(6)}`);
        lines.push(`      解释 ${i + 1}：${parts.join(' + ')}（权重和 ${ex.sum.toFixed(6)}）`);
      });
    }
    if (report.ambiguous.length > 20) lines.push(`  … 其余 ${report.ambiguous.length - 20} 个见报告 JSON`);
    lines.push('请补拍使四个候选位置的读数线性可分（更多差异标定组），再行交件。');
  }
  lines.push('');
  lines.push('结论：标定区存在无法唯一确定的像素，不能交件；位置与分类见上方及报告 JSON。');
  return lines.join('\n');
}

function describeRegionText(region) {
  if (region.kind === 'rect') {
    return `矩形 左${region.left} 上${region.top} 右${region.right} 下${region.bottom}（含端点）`;
  }
  return `蒙版（包围盒 ${region.bounds.left},${region.bounds.top}–${region.bounds.right},${region.bounds.bottom}，${region.pixels} 像素）`;
}

export function directionName(code) {
  return GLASS_DIRECTIONS[code]?.name ?? `方向${code}`;
}
