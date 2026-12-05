// 双底台 · 多板位编排页面入口
// 与 tools/stage-demo.js、tools/stage-cli.js 使用完全相同的 domain/stage-* 实现。
import { buildStageFixture, cloneStageInstance, contaminateGamutTrap } from '../domain/stage-fixture.js';
import { solveStage, buildConfirmedDraft } from '../domain/stage-solve.js';
import { renderRehearsal } from '../domain/stage-render.js';

const $ = id => document.getElementById(id);
const reportEl = $('report');
const tableWrap = $('tableWrap');
const downloadBtn = $('download');
let lastDraft = null;
let lastSize = null;

function drawImage(canvas, image) {
  canvas.width = image.width;
  canvas.height = image.height;
  const ctx = canvas.getContext('2d');
  ctx.putImageData(new ImageData(new Uint8ClampedArray(image.pixels), image.width, image.height), 0, 0);
}

function buildScenario(name) {
  if (name === 'confirmed') return buildStageFixture({ ambiguous: false });
  if (name === 'ambiguous') return buildStageFixture({ ambiguous: true });
  if (name === 'gain') {
    const fixture = buildStageFixture({ ambiguous: false });
    const instance = cloneStageInstance(fixture.instance);
    instance.photos[0].gainRange = { min: 1.3, max: 1.5 };
    return { instance, truth: fixture.truth };
  }
  if (name === 'assign') {
    const fixture = buildStageFixture({ ambiguous: false });
    const instance = cloneStageInstance(fixture.instance);
    instance.photos[0].slots.find(slot => slot.id === 'P1_A').candidates = ['K_GRAY', 'K_RED'];
    return { instance, truth: fixture.truth };
  }
  if (name === 'gamut') {
    const fixture = buildStageFixture({ ambiguous: false });
    const instance = cloneStageInstance(fixture.instance);
    contaminateGamutTrap(instance);
    return { instance, truth: fixture.truth };
  }
  throw new Error(`未知场景 ${name}`);
}

function badge(confirmed, hasProduct) {
  if (!hasProduct) return '<span class="badge">无商品</span>';
  return confirmed ? '<span class="badge ok">已确认</span>' : '<span class="badge wait">待补拍</span>';
}

function renderTable(result) {
  const rows = result.regions
    .filter(region => region.slot1Id && region.slot2Id)
    .map(region => {
      const pair = region.pair ? `${region.pair.card1} / ${region.pair.card2}` : '—';
      const candidates = region.candidatePairs
        .map(candidate => `${candidate.card1 ?? '∅'} / ${candidate.card2 ?? '∅'}（解释 ${candidate.explanationIds.join(',')}）`)
        .join('；');
      return `<tr><td>R${region.id}</td><td>${region.slot1Id}</td><td>${region.slot2Id}</td><td>${region.productPixelCount}</td><td>${badge(region.confirmed, region.productPixelCount > 0)}</td><td>${pair}</td><td>${candidates}</td></tr>`;
    }).join('');
  tableWrap.innerHTML = `<table class="stage-table"><thead><tr><th>区域</th><th>照片1板位</th><th>照片2板位</th><th>商品像素</th><th>结论</th><th>确认色卡对</th><th>全部候选色卡对</th></tr></thead><tbody>${rows}</tbody></table>`;
}

function renderReport(name, instance, result) {
  const lines = [];
  lines.push(`场景：${name}`);
  lines.push(`求解状态：${result.status}（完整解释 ${result.explanations.length} 份）`);
  lines.push(`验收容差 ε（线性单通道绝对误差）：${result.tolerance}`);
  if (result.explanations.length) {
    const chosen = result.explanations.find(e => e.id === result.chosenExplanationId) ?? result.explanations[0];
    lines.push(`预演统一采用解释 #${chosen.id}：增益 照片1=${chosen.gains.photo1.toFixed(4)} 照片2=${chosen.gains.photo2.toFixed(4)}，最大通道残差=${chosen.productMaxResidual.toFixed(5)}`);
  }
  lines.push(`商品覆盖：共 ${result.product.total} 像素；已确认 ${result.product.confirmedPixels}；待补拍 ${result.product.pendingPixels}；板位之外 ${result.product.outsideSlotCount}`);
  lines.push(`透明稿下载：${result.exportAllowed ? '允许（商品覆盖全部确认）' : '禁止（仍有未确认商品区域或无解）'}`);
  if (result.originalRegistration) lines.push(`原登记记录已保留：${result.originalRegistration.note ?? ''}`);
  if (result.conflicts) {
    lines.push('');
    lines.push('冲突定位：');
    lines.push(...result.conflicts.lines.map(line => `  · ${line}`));
  }
  reportEl.textContent = lines.join('\n');
  renderTable(result);
}

function run(name) {
  document.querySelectorAll('#scenarioBar button').forEach(button => {
    button.classList.toggle('active', button.dataset.scenario === name);
  });
  downloadBtn.disabled = true;
  lastDraft = null;
  try {
    const { instance } = buildScenario(name);
    const result = solveStage(instance);
    drawImage($('photo1'), instance.photos[0].image);
    drawImage($('photo2'), instance.photos[1].image);
    const rehearsal = renderRehearsal(instance, result);
    drawImage($('rehearsal'), rehearsal);
    $('meta1').textContent = `增益允许 [${instance.photos[0].gainRange.min}, ${instance.photos[0].gainRange.max}]；板位 ${instance.photos[0].slots.length} 个；灰阶块 ${instance.photos[0].grayBlocks.length} 块。`;
    $('meta2').textContent = `增益允许 [${instance.photos[1].gainRange.min}, ${instance.photos[1].gainRange.max}]；板位 ${instance.photos[1].slots.length} 个；灰阶块 ${instance.photos[1].grayBlocks.length} 块。`;
    $('metaRehearsal').textContent = result.exportAllowed
      ? '全部商品区域色卡对一致：棋盘底上为同一份完整解释恢复的透明前景。'
      : result.status === 'complete'
        ? `已恢复 ${result.product.confirmedPixels} 个已确认像素；${result.product.pendingPixels} 个像素所在区域存在色卡对分歧（琥珀斜纹），需补拍。`
        : '无完整解释：未生成恢复稿，详见报告中的曝光/空底/商品冲突定位；应保留上一次可交付结果。';
    renderReport(name, instance, result);
    if (result.exportAllowed) {
      lastDraft = buildConfirmedDraft(result);
      lastSize = { width: result.width, height: result.height };
      downloadBtn.disabled = false;
    }
  } catch (error) {
    reportEl.textContent = `运行失败：${error.message}\n${error.stack ?? ''}`;
    tableWrap.innerHTML = '';
  }
}

downloadBtn.addEventListener('click', () => {
  if (!lastDraft || !lastSize) return;
  const canvas = document.createElement('canvas');
  canvas.width = lastSize.width;
  canvas.height = lastSize.height;
  canvas.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(lastDraft), lastSize.width, lastSize.height), 0, 0);
  canvas.toBlob(blob => {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = '双底台-透明稿.png';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  }, 'image/png');
});

document.querySelectorAll('#scenarioBar button').forEach(button => {
  button.addEventListener('click', () => run(button.dataset.scenario));
});
run('confirmed');
