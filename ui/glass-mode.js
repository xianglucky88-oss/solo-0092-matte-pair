import { calibrateGlass, buildGlassReport, GLASS_STATUS } from '../domain/glass-model.js';
import {
  createGlassJob,
  serializeGlassJob,
  parseGlassJob,
  renderGlassPreviewRgba,
  jobPlanSummary,
} from '../domain/glass-job.js';
import { formatGlassReport } from '../domain/glass-report.js';
import { importImage } from './image-import.js';
import { paint } from './canvas-view.js';

const $ = id => document.getElementById(id);

export function initGlassMode() {
  const ui = {
    black: $('gBlack'), blackCanvas: $('gBlackCanvas'), blackName: $('gBlackName'),
    pairs: $('gPairs'), addPair: $('gAddPair'),
    regionCanvas: $('gRegionCanvas'), regionText: $('gRegionText'),
    rLeft: $('gRLeft'), rTop: $('gRTop'), rRight: $('gRRight'), rBottom: $('gRBottom'),
    calibrate: $('gCalibrate'), status: $('gStatus'), report: $('gReport'),
    problemCanvas: $('gProblemCanvas'),
    exportJob: $('gExportJob'), openJob: $('gOpenJob'), jobName: $('gJobName'),
    newBase: $('gNewBase'), preview: $('gPreview'), newBaseName: $('gNewBaseName'),
    downloadPreview: $('gDownloadPreview'),
  };

  const state = {
    black: null,
    pairRows: [],
    region: null, // {left,top,right,bottom} 含端点
    regionBackdrop: null,
    job: null,
    newBaseImage: null,
    drag: null,
  };

  function setStatus(message, error = false) {
    ui.status.textContent = message;
    ui.status.style.color = error ? '#a22043' : '#553c67';
  }

  function loadImageFile(file) {
    return importImage(file);
  }

  // ── 标定组动态行 ─────────────────────────────────────────────────────────
  function refreshPairIndexes() {
    state.pairRows.forEach((row, i) => { row.index.textContent = String(i + 1); });
  }

  function createPairRow() {
    const row = document.createElement('div');
    row.className = 'g-pair';
    row.innerHTML = `
      <div class="g-pair-head"><span>标定组 <span class="g-pair-index">1</span></span>
        <button type="button" class="g-remove">移除该组</button></div>
      <label>裸底图（对齐）<input type="file" class="g-base-file" accept="image/png,image/jpeg,image/webp"></label>
      <canvas class="g-canvas g-base-canvas"></canvas><p class="g-name g-base-name">未选择</p>
      <label>带玻璃图（同构图）<input type="file" class="g-glass-file" accept="image/png,image/jpeg,image/webp"></label>
      <canvas class="g-canvas g-glass-canvas"></canvas><p class="g-name g-glass-name">未选择</p>`;
    const refs = {
      row,
      index: row.querySelector('.g-pair-index'),
      remove: row.querySelector('.g-remove'),
      baseInput: row.querySelector('.g-base-file'),
      baseCanvas: row.querySelector('.g-base-canvas'),
      baseName: row.querySelector('.g-base-name'),
      glassInput: row.querySelector('.g-glass-file'),
      glassCanvas: row.querySelector('.g-glass-canvas'),
      glassName: row.querySelector('.g-glass-name'),
      base: null,
      glass: null,
    };
    refs.baseInput.addEventListener('change', async () => {
      const file = refs.baseInput.files[0];
      if (!file) return;
      refs.baseName.textContent = `读取 ${file.name}…`;
      try {
        refs.base = await loadImageFile(file);
        refs.baseName.textContent = `${file.name} · ${refs.base.width}×${refs.base.height}`;
        paint(refs.baseCanvas, refs.base);
        if (state.pairRows[0] === refs) setRegionBackdrop(refs.base);
      } catch (error) {
        refs.baseName.textContent = `导入失败：${error.message}`;
      }
      refs.baseInput.value = '';
    });
    refs.glassInput.addEventListener('change', async () => {
      const file = refs.glassInput.files[0];
      if (!file) return;
      refs.glassName.textContent = `读取 ${file.name}…`;
      try {
        refs.glass = await loadImageFile(file);
        refs.glassName.textContent = `${file.name} · ${refs.glass.width}×${refs.glass.height}`;
        paint(refs.glassCanvas, refs.glass);
      } catch (error) {
        refs.glassName.textContent = `导入失败：${error.message}`;
      }
      refs.glassInput.value = '';
    });
    refs.remove.addEventListener('click', () => {
      const i = state.pairRows.indexOf(refs);
      if (i >= 0) state.pairRows.splice(i, 1);
      row.remove();
      refreshPairIndexes();
      if (state.pairRows[0]) setRegionBackdrop(state.pairRows[0].base);
      else { state.regionBackdrop = null; ui.regionCanvas.width = 0; }
    });
    ui.pairs.appendChild(row);
    state.pairRows.push(refs);
    refreshPairIndexes();
  }

  for (let i = 0; i < 3; i += 1) createPairRow();
  ui.addPair.addEventListener('click', () => createPairRow());

  // ── 黑底玻璃照 ──────────────────────────────────────────────────────────
  ui.black.addEventListener('change', async () => {
    const file = ui.black.files[0];
    if (!file) return;
    ui.blackName.textContent = `读取 ${file.name}…`;
    try {
      state.black = await loadImageFile(file);
      ui.blackName.textContent = `${file.name} · ${state.black.width}×${state.black.height}`;
      paint(ui.blackCanvas, state.black);
    } catch (error) {
      ui.blackName.textContent = `导入失败：${error.message}`;
    }
    ui.black.value = '';
  });

  // ── 标定区圈选 ──────────────────────────────────────────────────────────
  function setRegionBackdrop(image) {
    if (!image) return;
    state.regionBackdrop = image;
    paint(ui.regionCanvas, image);
    drawRegionOverlay();
  }

  function eventPoint(event) {
    const canvas = ui.regionCanvas;
    const box = canvas.getBoundingClientRect();
    return {
      x: ((event.clientX - box.left) / box.width) * canvas.width,
      y: ((event.clientY - box.top) / box.height) * canvas.height,
    };
  }

  function clampCoord(v, max) {
    return Math.max(0, Math.min(max - 1, Math.floor(v)));
  }

  function drawRegionOverlay() {
    const canvas = ui.regionCanvas;
    if (!canvas.width) return;
    const ctx = canvas.getContext('2d');
    const rect = state.drag
      ? normalizeRect(state.drag.start, state.drag.current)
      : state.region;
    if (!rect) return;
    ctx.fillStyle = 'rgba(180,68,99,0.18)';
    ctx.strokeStyle = '#b44463';
    ctx.lineWidth = Math.max(1.5, canvas.width / 220);
    ctx.fillRect(rect.left + 0.5, rect.top + 0.5, rect.right - rect.left + 1, rect.bottom - rect.top + 1);
    ctx.strokeRect(rect.left + 0.5, rect.top + 0.5, rect.right - rect.left + 1, rect.bottom - rect.top + 1);
  }

  function normalizeRect(a, b) {
    return {
      left: clampCoord(Math.min(a.x, b.x), ui.regionCanvas.width),
      right: clampCoord(Math.max(a.x, b.x), ui.regionCanvas.width),
      top: clampCoord(Math.min(a.y, b.y), ui.regionCanvas.height),
      bottom: clampCoord(Math.max(a.y, b.y), ui.regionCanvas.height),
    };
  }

  function syncRegionInputs() {
    if (!state.region) {
      [ui.rLeft, ui.rTop, ui.rRight, ui.rBottom].forEach(i => { i.value = ''; });
      ui.regionText.textContent = '尚未圈定';
      return;
    }
    ui.rLeft.value = state.region.left;
    ui.rTop.value = state.region.top;
    ui.rRight.value = state.region.right;
    ui.rBottom.value = state.region.bottom;
    ui.regionText.textContent = `标定区矩形（含端点）：左 ${state.region.left}，上 ${state.region.top}，右 ${state.region.right}，下 ${state.region.bottom}`;
  }

  ui.regionCanvas.addEventListener('pointerdown', event => {
    if (!state.regionBackdrop) {
      setStatus('请先在第一组标定中导入裸底图，再圈定标定区', true);
      return;
    }
    ui.regionCanvas.setPointerCapture(event.pointerId);
    const point = eventPoint(event);
    state.drag = { start: point, current: point };
    drawRegionOverlay();
  });
  ui.regionCanvas.addEventListener('pointermove', event => {
    if (!state.drag) return;
    state.drag.current = eventPoint(event);
    paint(ui.regionCanvas, state.regionBackdrop);
    drawRegionOverlay();
  });
  function finishDrag() {
    if (!state.drag) return;
    const rect = normalizeRect(state.drag.start, state.drag.current);
    state.drag = null;
    state.region = rect;
    syncRegionInputs();
    paint(ui.regionCanvas, state.regionBackdrop);
    drawRegionOverlay();
  }
  ui.regionCanvas.addEventListener('pointerup', finishDrag);
  ui.regionCanvas.addEventListener('pointercancel', finishDrag);

  for (const [input, key] of [[ui.rLeft, 'left'], [ui.rTop, 'top'], [ui.rRight, 'right'], [ui.rBottom, 'bottom']]) {
    input.addEventListener('change', () => {
      const values = [ui.rLeft, ui.rTop, ui.rRight, ui.rBottom].map(i => Number.parseInt(i.value, 10));
      if (values.some(v => !Number.isInteger(v))) { syncRegionInputs(); return; }
      const [left, top, right, bottom] = values;
      const w = ui.regionCanvas.width;
      const h = ui.regionCanvas.height;
      if (left < 0 || top < 0 || right >= w || bottom >= h || left > right || top > bottom) {
        setStatus(`坐标须在 0..${w - 1} / 0..${h - 1} 且左≤右、上≤下`, true);
        syncRegionInputs();
        return;
      }
      state.region = { left, top, right, bottom };
      ui.regionText.textContent = `标定区矩形（含端点）：左 ${left}，上 ${top}，右 ${right}，下 ${bottom}`;
      paint(ui.regionCanvas, state.regionBackdrop);
      drawRegionOverlay();
    });
  }

  // ── 标定 ─────────────────────────────────────────────────────────────────
  function paintProblems(result) {
    const backdrop = state.pairRows[0]?.base;
    if (!backdrop) return;
    ui.problemCanvas.hidden = false;
    paint(ui.problemCanvas, backdrop);
    const ctx = ui.problemCanvas.getContext('2d');
    const marker = Math.max(1, Math.ceil(result.width / 300));
    const colors = {
      [GLASS_STATUS.INSUFFICIENT]: '#e0a106',
      [GLASS_STATUS.NO_EXPLANATION]: '#d23b3b',
      [GLASS_STATUS.AMBIGUOUS]: '#8a3ffc',
    };
    for (const record of result.details) {
      if (record.status === GLASS_STATUS.UNIQUE) continue;
      ctx.fillStyle = colors[record.status] || '#000';
      ctx.fillRect(record.x - Math.floor(marker / 2), record.y - Math.floor(marker / 2), marker, marker);
    }
  }

  function jobSummaryText(job) {
    const summary = jobPlanSummary(job);
    const lines = [
      `已重新打开玻璃交件：${job.width}×${job.height}，版本 v${job.jobVersion}`,
      `生成时间：${job.createdAt || '未知'}；标定组数：${job.groupCount}`,
      `标定区：${JSON.stringify(job.region)}`,
      `计划像素 ${summary.plannedPixels}（其中双位置 ${summary.doublePixels}）`,
      ...summary.directions.filter(d => d.pixels > 0).map(d => `  ${d.name}：${d.pixels} 槽，权重合计 ${d.totalWeight.toFixed(4)}`),
    ];
    return lines.join('\n');
  }

  function renderPreview() {
    if (!state.job || !state.newBaseImage) return;
    const rgba = renderGlassPreviewRgba(state.job, state.newBaseImage);
    paint(ui.preview, { width: state.job.width, height: state.job.height }, rgba);
    ui.downloadPreview.disabled = false;
    setStatus('预演已生成：区内按恢复出的实际取样位置与比例成像，区外原样显示新底图。');
  }

  ui.calibrate.addEventListener('click', () => {
    try {
      if (!state.black) throw new Error('请先导入黑底玻璃照');
      const completePairs = state.pairRows.filter(row => row.base && row.glass);
      if (completePairs.length < 3) throw new Error(`至少需要三组完整标定数据，当前完整 ${completePairs.length} 组`);
      if (!state.region) throw new Error('请在第一组裸底图上圈出标定区');
      setStatus('标定中（逐像素列秩检验与解释枚举）…');
      const result = calibrateGlass({
        black: state.black,
        sets: completePairs.map(row => ({ base: row.base, glass: row.glass })),
        region: state.region,
        // 网页图像来自 8 位位图解码，线性化后带量化底噪，采用与 CLI PNG 路径一致的容差。
        options: { residualTol: 0.005 },
      });
      state.result = result;
      ui.report.textContent = formatGlassReport(buildGlassReport(result));
      ui.problemCanvas.hidden = true;
      if (result.ok) {
        state.job = createGlassJob(result, { source: 'web-ui' });
        ui.exportJob.disabled = false;
        ui.jobName.textContent = `交件就绪：${result.width}×${result.height} · ${result.counts.unique} 个标定像素全部唯一`;
        setStatus('标定通过：可导出玻璃交件，或选择同尺寸新底图预演。');
        if (state.newBaseImage) renderPreview();
      } else {
        state.job = null;
        ui.exportJob.disabled = true;
        ui.downloadPreview.disabled = true;
        ui.jobName.textContent = '标定未通过，未生成交件';
        paintProblems(result);
        setStatus('标定未通过：存在无法唯一确定的像素，不能交件；请按报告补拍或核对数据。', true);
      }
    } catch (error) {
      state.job = null;
      ui.exportJob.disabled = true;
      ui.report.textContent = `标定未能执行：${error.message}`;
      setStatus(error.message, true);
    }
  });

  // ── 交件导出 / 重新打开 ─────────────────────────────────────────────────
  ui.exportJob.addEventListener('click', () => {
    if (!state.job) return;
    const blob = new Blob([serializeGlassJob(state.job)], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `glass-job-${state.job.width}x${state.job.height}.glass.json`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });

  ui.openJob.addEventListener('change', async () => {
    const file = ui.openJob.files[0];
    if (!file) return;
    try {
      const job = parseGlassJob(await file.text());
      state.job = job;
      state.result = null;
      ui.exportJob.disabled = false;
      ui.jobName.textContent = `已打开：${file.name} · ${job.width}×${job.height}`;
      ui.report.textContent = jobSummaryText(job);
      ui.problemCanvas.hidden = true;
      setStatus('玻璃交件已重新打开，请选择任意同尺寸新底图预演。');
      if (state.newBaseImage) renderPreview();
    } catch (error) {
      setStatus(`打开交件失败：${error.message}`, true);
    }
    ui.openJob.value = '';
  });

  // ── 新底图预演与下载 ────────────────────────────────────────────────────
  ui.newBase.addEventListener('change', async () => {
    const file = ui.newBase.files[0];
    if (!file) return;
    ui.newBaseName.textContent = `读取 ${file.name}…`;
    try {
      state.newBaseImage = await importImage(file);
      ui.newBaseName.textContent = `${file.name} · ${state.newBaseImage.width}×${state.newBaseImage.height}`;
      if (!state.job) {
        setStatus('请先完成标定并导出交件，或通过“重新打开交件”载入 .glass.json', true);
        return;
      }
      renderPreview();
    } catch (error) {
      ui.newBaseName.textContent = `导入失败：${error.message}`;
    }
    ui.newBase.value = '';
  });

  ui.downloadPreview.addEventListener('click', () => {
    if (!state.job || !ui.preview.width) return;
    ui.preview.toBlob(blob => {
      if (!blob) { setStatus('PNG 编码失败', true); return; }
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `glass-preview-${state.job.width}x${state.job.height}.png`;
      anchor.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }, 'image/png');
  });
}
