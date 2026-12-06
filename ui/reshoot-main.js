import {
  registerReshoot,
  recommendBoard,
  recoverReshoot,
} from '../domain/reshoot.js';
import { importImage } from './image-import.js';
import { paint } from './canvas-view.js';
import { readLinear } from '../domain/decode.js';
import { encode8 } from '../domain/srgb.js';
import { parseBackground } from '../domain/background.js';
import { writeRgba } from '../domain/encode.js';

const $ = id => document.getElementById(id);
const state = {
  job: null,
  plan: null,
  selected: 0,
  recovery: null,
  firstImage: null,
  firstLinear: null,
};

function notify(message) {
  $('error').textContent = message ?? '';
}

function linearToHex(rgb) {
  return `#${rgb.map(value => encode8(value).toString(16).padStart(2, '0')).join('')}`;
}

function formatNumber(value, digits = 6) {
  if (!Number.isFinite(value)) return '—';
  return Number(value.toFixed(digits)).toString();
}

function readNumberInput(id, label) {
  const raw = $(id).value.trim();
  if (raw === '') throw new Error(`${label}不能为空`);
  const value = Number(raw);
  if (!Number.isFinite(value)) throw new Error(`${label}须为有限数字`);
  return value;
}

function parseEdgeText(text, label) {
  const edges = text.split(',').map(part => part.trim()).filter(Boolean).map(Number);
  if (edges.length < 2) throw new Error(`${label}至少需要两个分档边界`);
  return edges;
}

function linearRgbToRgba(linear, width, height) {
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i += 1) {
    writeRgba(rgba, i * 4, [linear[i * 3], linear[i * 3 + 1], linear[i * 3 + 2]], 1);
  }
  return rgba;
}

function clearRecoveryOutputs() {
  state.recovery = null;
  $('recover').disabled = !state.plan;
  $('downloadPng').disabled = true;
  $('reportSummary').textContent = '';
  $('pixelReports').replaceChildren();
  const canvas = $('previewCanvas');
  canvas.getContext('2d').clearRect(0, 0, canvas.width, canvas.height);
}

function invalidateRegistration() {
  state.job = null;
  state.plan = null;
  state.recovery = null;
  state.selected = 0;
  $('rankings').innerHTML = '<p class="muted">登记参数已修改，请重新登记并推荐。</p>';
  $('choiceField').disabled = true;
  $('boardChoices').replaceChildren();
  $('recommendDetail').textContent = '';
  $('recover').disabled = true;
  $('downloadPng').disabled = true;
  $('reportSummary').textContent = '';
  $('pixelReports').replaceChildren();
  $('caseStatus').textContent = '';
  notify('');
}

function renderCandidateRows(candidates) {
  const host = $('candidateRows');
  host.replaceChildren();
  candidates.forEach((candidate, index) => {
    const row = document.createElement('div');
    row.className = 'candidate-row';

    const nameLabel = document.createElement('label');
    nameLabel.textContent = '名称';
    const nameInput = document.createElement('input');
    nameInput.type = 'text';
    nameInput.className = 'candidate-name';
    nameInput.value = candidate.name;
    nameInput.addEventListener('input', invalidateRegistration);
    nameLabel.append(nameInput);
    row.append(nameLabel);

    ['r', 'g', 'b'].forEach((channel, channelIndex) => {
      const label = document.createElement('label');
      label.textContent = channel.toUpperCase();
      const input = document.createElement('input');
      input.type = 'number';
      input.min = '0';
      input.max = '1';
      input.step = '0.000001';
      input.className = `candidate-${channel}`;
      input.value = String(candidate.rgb[channelIndex]);
      input.addEventListener('input', () => {
        const values = ['.candidate-r', '.candidate-g', '.candidate-b'].map(selector =>
          Number(row.querySelector(selector).value));
        row.querySelector('.candidate-picker').value = linearToHex(values);
        invalidateRegistration();
      });
      label.append(input);
      row.append(label);
    });

    const picker = document.createElement('input');
    picker.type = 'color';
    picker.className = 'candidate-picker';
    picker.value = linearToHex(candidate.rgb);
    picker.addEventListener('input', () => {
      const rgb = parseBackground(picker.value);
      ['r', 'g', 'b'].forEach((channel, channelIndex) => {
        row.querySelector(`.candidate-${channel}`).value = rgb[channelIndex].toFixed(6);
      });
      invalidateRegistration();
    });
    row.append(picker);

    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'remove-candidate secondary';
    remove.textContent = '移除';
    remove.disabled = candidates.length <= 2;
    remove.addEventListener('click', () => {
      row.remove();
      updateRemoveButtons();
      invalidateRegistration();
    });
    row.append(remove);
    host.append(row);
  });
}

function updateRemoveButtons() {
  const rows = [...$('candidateRows').children];
  rows.forEach((row, index) => {
    row.querySelector('.remove-candidate').disabled = rows.length <= 2;
  });
}

function readCandidatesFromForm() {
  return [...$('candidateRows').children].map((row, index) => {
    const rgb = ['.candidate-r', '.candidate-g', '.candidate-b'].map((selector, channel) => {
      const input = row.querySelector(selector);
      const raw = input.value.trim();
      if (raw === '') throw new Error(`第 ${index + 1} 块候选底板的 ${'RGB'[channel]} 通道不能为空`);
      const value = Number(raw);
      if (!Number.isFinite(value)) throw new Error(`第 ${index + 1} 块候选底板的 ${'RGB'[channel]} 通道须为数字`);
      return value;
    });
    return {
      name: row.querySelector('.candidate-name').value.trim() || `候选底板 ${index + 1}`,
      rgb,
    };
  });
}

function setColorGroup(prefix, rgb) {
  [`${prefix}R`, `${prefix}G`, `${prefix}B`].forEach((id, channel) => {
    $(id).value = String(rgb[channel]);
  });
  $(`${prefix}Picker`).value = linearToHex(rgb);
}

function bindColorGroup(prefix) {
  const inputs = [`${prefix}R`, `${prefix}G`, `${prefix}B`].map($);
  const picker = $(`${prefix}Picker`);
  inputs.forEach(input => input.addEventListener('input', () => {
    picker.value = linearToHex(inputs.map(element => Number(element.value)));
    invalidateRegistration();
  }));
  picker.addEventListener('input', () => {
    const rgb = parseBackground(picker.value);
    inputs.forEach((input, channel) => { input.value = rgb[channel].toFixed(6); });
    invalidateRegistration();
  });
}

function acceptanceInput() {
  const edges = [0, 0.25, 0.5, 0.75, 1];
  return {
    width: 2,
    height: 1,
    pixels: [
      5 / 8, 3 / 8, 1 / 2,
      5 / 8, 3 / 8, 3 / 8,
    ],
    originalBackground: [0.5, 0.5, 0.5],
    targetBackground: [0, 0, 0],
    boundaries: [edges, edges, edges],
    candidates: [
      { name: '第一板', rgb: [1, 0.5, 0] },
      { name: '第二板', rgb: [0.25, 0.875, 0.25] },
    ],
  };
}

function loadAcceptanceCase() {
  const input = acceptanceInput();
  const job = registerReshoot(input);
  state.job = job;
  state.firstLinear = new Float64Array(job.pixels);
  state.firstImage = {
    width: job.width,
    height: job.height,
    pixels: linearRgbToRgba(job.pixels, job.width, job.height),
  };

  setColorGroup('orig', job.originalBackground);
  setColorGroup('target', job.targetBackground);
  job.boundaries.forEach((edges, channel) => {
    $(`edges${channel}`).value = edges.join(',');
  });
  $('limit').value = '0.166667';
  renderCandidateRows(job.candidates.map(candidate => ({ name: candidate.name, rgb: candidate.rgb })));
  paint($('firstCanvas'), state.firstImage, state.firstImage.pixels);
  $('firstName').textContent = '验收样例：2×1 精确线性 RGB，首拍底色 (1/2,1/2,1/2)。';

  const plan = recommendBoard(job);
  state.plan = plan;
  state.selected = plan.recommendedIndex;
  renderPlan(plan);
  clearRecoveryOutputs();
  $('caseStatus').textContent = '验收案件已登记：推荐第二板（最坏误差 1/6，低于第一板 1/4）。';
  notify('');
  return job;
}

function renderPlan(plan) {
  state.plan = plan;
  const host = $('rankings');
  host.replaceChildren();

  plan.ranking.forEach((item) => {
    const evaluation = plan.evaluations[item.candidateIndex];
    const card = document.createElement('div');
    card.className = `rank-card${item.candidateIndex === plan.recommendedIndex ? ' recommended' : ''}`;

    const head = document.createElement('div');
    head.className = 'rank-head';
    const title = document.createElement('strong');
    title.textContent = `${item.candidateIndex + 1}. ${item.candidate.name}`;
    const badge = document.createElement('span');
    badge.className = `badge${item.candidateIndex === plan.recommendedIndex ? ' best' : ''}`;
    badge.textContent = item.candidateIndex === plan.recommendedIndex
      ? `推荐 · 最坏误差 ${formatNumber(item.score)}`
      : `登记第 ${item.order + 1} · 分数 ${formatNumber(item.score)}`;
    head.append(title, badge);
    card.append(head);

    const worst = evaluation.worst;
    if (worst) {
      const detail = document.createElement('div');
      detail.className = 'muted';
      const coords = `(${worst.pixelIndex % state.job.width}, ${Math.floor(worst.pixelIndex / state.job.width)})`;
      detail.textContent = [
        `最坏处像素 ${worst.pixelIndex + 1}${coords}，可能档号 [${worst.bins.join(', ')}]`,
        `透过率边界 [${formatNumber(worst.tBounds.lower, 9)}, ${formatNumber(worst.tBounds.upper, 9)}]`,
        `目标通道范围 [${worst.channelWidths.map(value => formatNumber(value, 9)).join(', ')}]，最宽 ${formatNumber(worst.width, 9)}`,
      ].join('；');
      card.append(detail);
    }
    host.append(card);
  });

  const field = $('choiceField');
  field.disabled = false;
  const choices = $('boardChoices');
  choices.replaceChildren();
  plan.evaluations.forEach((evaluation, index) => {
    const label = document.createElement('label');
    label.className = 'board-choice';
    const radio = document.createElement('input');
    radio.type = 'radio';
    radio.name = 'boardChoice';
    radio.value = String(index);
    radio.checked = index === state.selected;
    radio.addEventListener('change', () => {
      state.selected = index;
      clearRecoveryOutputs();
    });
    const swatch = document.createElement('span');
    swatch.className = 'swatch';
    swatch.style.backgroundColor = linearToHex(evaluation.candidate.rgb);
    const text = document.createElement('span');
    text.textContent = `${index + 1}. ${evaluation.candidate.name}（分数 ${formatNumber(evaluation.score)}）`;
    label.append(radio, swatch, text);
    choices.append(label);
  });

  $('recover').disabled = false;
  const recommended = plan.evaluations[plan.recommendedIndex].candidate;
  $('recommendDetail').textContent =
    `已按“所有像素 × 所有可能档号”的最大误差推荐第 ${plan.recommendedIndex + 1} 块“${recommended.name}”。摄影师可直接采用，也可在上方确认另一块候选板。`;
}

function parseActualBinsText(text, count) {
  const trimmed = text.trim();
  if (!trimmed) throw new Error('请输入补拍相机回收的实际三通道档号');
  if (trimmed.startsWith('[')) {
    try {
      return JSON.parse(trimmed);
    } catch {
      throw new Error('JSON 实际档号无法解析');
    }
  }
  const rows = trimmed.split(/\r?\n/)
    .map(line => line.trim())
    .filter(Boolean)
    .map(line => line.split(/[,\s]+/).filter(Boolean).map(Number));
  if (rows.length === count && rows.every(row => row.length === 3)) return rows;
  const flat = rows.flat();
  if (flat.length === count * 3) return flat;
  throw new Error(`实际档号须覆盖 ${count} 个像素，每像素三个整数档号`);
}

function renderRecovery(recovery) {
  const summary = $('reportSummary');
  if (recovery.ok) {
    summary.textContent = `全部 ${recovery.counts.total} 个点的最宽通道范围均不超过 ${formatNumber(recovery.limit, 9)}，可以出稿。`;
  } else {
    summary.textContent = `未达到出稿条件：就绪 ${recovery.counts.ready} 点，仍不确定 ${recovery.counts.uncertain} 点，无解 ${recovery.counts.noSolution} 点。`;
  }

  const canvas = $('previewCanvas');
  if (recovery.ok) {
    paint(canvas, { width: recovery.case.width, height: recovery.case.height }, recovery.rgba);
    $('downloadPng').disabled = false;
  } else {
    canvas.width = recovery.case.width;
    canvas.height = recovery.case.height;
    canvas.getContext('2d').clearRect(0, 0, canvas.width, canvas.height);
    $('downloadPng').disabled = true;
  }

  const host = $('pixelReports');
  host.replaceChildren();
  recovery.reports.forEach((report) => {
    const card = document.createElement('div');
    card.className = `pixel-report ${report.status}`;
    const title = document.createElement('strong');
    title.textContent = `像素 (${report.x}, ${report.y}) · 档号 [${report.bins.join(', ')}]`;
    card.append(title);

    const status = document.createElement('span');
    if (report.status === 'ready') status.textContent = '通过：可用于中点出稿';
    if (report.status === 'uncertain') status.textContent = `仍不够确定：最宽范围 ${formatNumber(report.range.width, 9)} > 限值`;
    if (report.status === 'no-solution') status.textContent = '无解：现有解释与实际档位冲突';
    card.append(status);

    if (report.tBounds) {
      const t = document.createElement('code');
      t.textContent = `t 上下界：[${formatNumber(report.tBounds.lower, 9)}, ${formatNumber(report.tBounds.upper, 9)}]；中点 ${formatNumber(report.tBounds.midpoint, 9)}`;
      card.append(t);
      const ranges = document.createElement('code');
      ranges.textContent = `目标通道范围：[${report.range.channelWidths.map(value => formatNumber(value, 9)).join(', ')}]`;
      card.append(ranges);
      const preview = document.createElement('code');
      preview.textContent = `中点线性 RGB：[${report.previewLinear.map(value => formatNumber(value, 9)).join(', ')}]`;
      card.append(preview);
    }
    if (report.reason) {
      const reason = document.createElement('span');
      reason.textContent = report.reason;
      card.append(reason);
    }
    host.append(card);
  });
}

function runRecoveryFromForm() {
  if (!state.job || !state.plan) {
    notify('请先登记案件并获得推荐');
    return;
  }
  clearRecoveryOutputs();
  let bins;
  try {
    bins = parseActualBinsText($('actualBins').value, state.job.count);
  } catch (error) {
    notify(error.message);
    return;
  }
  let limit;
  try {
    limit = readNumberInput('limit', '误差限值');
  } catch (error) {
    notify(error.message);
    return;
  }
  try {
    const recovery = recoverReshoot(state.job, state.selected, bins, limit);
    state.recovery = recovery;
    renderRecovery(recovery);
    notify('');
  } catch (error) {
    notify(error.message);
  }
}

function runAcceptancePlot(candidateIndex, bins, limit) {
  const job = loadAcceptanceCase();
  state.selected = candidateIndex;
  document.querySelectorAll('input[name="boardChoice"]').forEach((radio) => {
    radio.checked = Number(radio.value) === candidateIndex;
  });
  $('actualBins').value = JSON.stringify(bins);
  $('limit').value = String(limit);
  const recovery = recoverReshoot(job, candidateIndex, bins, limit);
  state.recovery = recovery;
  renderRecovery(recovery);
  $('caseStatus').textContent = candidateIndex === 1
    ? '验收剧情：确认第二板，实际档号 (2,1,1)×2；两点 t 界均为 [0,1/3]，最大范围 1/6，允许出稿。'
    : '验收剧情：改用第一板，实际档号为 (3,1,1) 与 (3,1,0)；第二点范围宽度 1/4，超过 1/6，已挡下。';
}

$('firstFile').addEventListener('change', async (event) => {
  const file = event.target.files?.[0];
  if (!file) return;
  try {
    const image = await importImage(file);
    const linear = new Float64Array(image.width * image.height * 3);
    for (let i = 0; i < image.width * image.height; i += 1) {
      linear.set(readLinear(image.pixels, i * 4), i * 3);
    }
    state.firstImage = image;
    state.firstLinear = linear;
    paint($('firstCanvas'), image, image.pixels);
    $('firstName').textContent = `${file.name} · ${image.width}×${image.height}，已从 sRGB 字节转换到线性标尺`;
    invalidateRegistration();
  } catch (error) {
    notify(error.message);
  }
});

$('addCandidate').addEventListener('click', () => {
  try {
    const count = $('candidateRows').children.length;
    renderCandidateRows([
      ...readCandidatesFromForm(),
      { name: `候选底板 ${count + 1}`, rgb: [0.5, 0.5, 0.5] },
    ]);
    invalidateRegistration();
  } catch (error) {
    notify(error.message);
  }
});

$('registerRecommend').addEventListener('click', () => {
  notify('');
  try {
    if (!state.firstLinear || !state.firstImage) {
      throw new Error('请先选择第一张精确 RGB 照片，或载入验收两像素样例');
    }
    const candidates = readCandidatesFromForm();
    if (candidates.length < 2) throw new Error('至少需要两块候选底板');
    const boundaries = [0, 1, 2].map(channel =>
      parseEdgeText($(`edges${channel}`).value, `第 ${channel + 1} 通道`));
    const job = registerReshoot({
      width: state.firstImage.width,
      height: state.firstImage.height,
      pixels: state.firstLinear,
      originalBackground: [
        readNumberInput('origR', '首拍底色 R'),
        readNumberInput('origG', '首拍底色 G'),
        readNumberInput('origB', '首拍底色 B'),
      ],
      targetBackground: [
        readNumberInput('targetR', '目标底色 R'),
        readNumberInput('targetG', '目标底色 G'),
        readNumberInput('targetB', '目标底色 B'),
      ],
      candidates,
      boundaries,
    });
    state.job = job;
    state.selected = 0;
    const plan = recommendBoard(job);
    state.selected = plan.recommendedIndex;
    renderPlan(plan);
    clearRecoveryOutputs();
    $('caseStatus').textContent = `已登记 ${job.count} 个像素、${job.candidates.length} 块候选板；推荐第 ${plan.recommendedIndex + 1} 块。`;
  } catch (error) {
    state.job = null;
    state.plan = null;
    notify(error.message);
  }
});

$('recover').addEventListener('click', runRecoveryFromForm);
$('actualBins').addEventListener('input', clearRecoveryOutputs);
$('limit').addEventListener('input', clearRecoveryOutputs);
$('loadAcceptance').addEventListener('click', () => loadAcceptanceCase());
$('acceptSecond').addEventListener('click', () => runAcceptancePlot(1, [[2, 1, 1], [2, 1, 1]], 1 / 6));
$('acceptFirst').addEventListener('click', () => runAcceptancePlot(0, [[3, 1, 1], [3, 1, 0]], 1 / 6));

$('downloadPng').addEventListener('click', () => {
  if (!state.recovery?.ok) {
    notify('只有全部像素通过限值后才能下载实底 PNG');
    return;
  }
  const canvas = $('previewCanvas');
  canvas.toBlob((blob) => {
    if (!blob) {
      notify('PNG 编码失败');
      return;
    }
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = 'reshoot-target-preview.png';
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }, 'image/png');
});

bindColorGroup('orig');
bindColorGroup('target');
renderCandidateRows(acceptanceInput().candidates);
