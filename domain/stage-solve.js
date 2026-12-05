// 双底台 · 完整解释求解与区域确认
//
// 完整解释 = 两张照片各自的板位->色卡单射指派 + 两个统一正增益，
// 且同时满足：灰阶见证、空底见证（在指派与增益区间内）以及全部商品像素的
// 双底共享 α/F 容差条件。
//
// 确认规则：对每个叠加区域，若所有完整解释在该区域给出的色卡对 (P1卡, P2卡)
// 完全相同，则确认该区域底色归属；否则列为待补拍。只有商品覆盖范围内所有
// 像素所在区域均确认，才允许导出透明稿。

import { validateInstance, cardsById, rasterizeSlots, buildOverlayRegions, groupProductPixels } from './stage-model.js';
import { linearizeImage, correctGain, gainCandidates } from './stage-gain.js';
import { enumeratePhotoSolutions } from './stage-assign.js';
import { pixelFeasible, explainPixel, FAILURE_REASONS } from './stage-pixel.js';
import { diagnoseStage } from './stage-diagnose.js';
import { writeRgba } from './encode.js';

function cardColorMap(instance, analysis) {
  const byPhoto = analysis.map((entry, photoIndex) => {
    const map = new Map();
    for (const solution of entry.solutions) {
      for (const [slotId, cardId] of Object.entries(solution.assignment)) {
        map.set(`${photoIndex}:${slotId}`, cardId);
      }
    }
    return map;
  });
  return byPhoto;
}

// 在给定增益下扫描某指派对的全部商品像素；earlyExit 用于可行性判定。
function scanProduct(instance, overlay, productGroups, lin, pair, gains, eps, options = {}) {
  const { regionIndexToCards } = pair;
  const failures = [];
  let checked = 0;
  for (const [regionId, indices] of productGroups.byRegion) {
    const cards = regionIndexToCards.get(regionId);
    if (!cards) {
      failures.push({ regionId, reason: 'regionWithoutCards', count: indices.length });
      if (options.earlyExit) return { ok: false, checked, failures };
      continue;
    }
    const b1 = cards.b1.linear;
    const b2 = cards.b2.linear;
    for (let i = 0; i < indices.length; i += 1) {
      const idx = indices[i];
      const x = idx % instance.width;
      const y = Math.floor(idx / instance.width);
      const o1 = correctGain([lin[0][idx * 3], lin[0][idx * 3 + 1], lin[0][idx * 3 + 2]], gains.g1);
      const o2 = correctGain([lin[1][idx * 3], lin[1][idx * 3 + 1], lin[1][idx * 3 + 2]], gains.g2);
      checked += 1;
      if (!pixelFeasible(o1, o2, b1, b2, eps)) {
        const detail = explainPixel(o1, o2, b1, b2, eps);
        failures.push({
          regionId,
          index: idx, x, y,
          reason: detail.ok ? 'toleranceExceeded' : detail.reason,
          reasonText: FAILURE_REASONS[detail.reason] ?? detail.reason,
        });
        if (options.earlyExit) return { ok: false, checked, failures };
      }
    }
  }
  return { ok: failures.length === 0, checked, failures };
}

// 为一个指派对寻找可行的增益对：先试见证最小二乘锚点，再做确定性网格。
function findJointGains(instance, overlay, productGroups, lin, pair, eps) {
  const { ps1, ps2 } = pair;
  const grid1 = gainCandidates([ps1.gainLo, ps1.gainHi], ps1.gainFit);
  const grid2 = gainCandidates([ps2.gainLo, ps2.gainHi], ps2.gainFit);
  const combos = [];
  const seen = new Set();
  const push = (g1, g2) => {
    const key = `${g1.toFixed(8)}|${g2.toFixed(8)}`;
    if (!seen.has(key)) { seen.add(key); combos.push({ g1, g2 }); }
  };
  push(ps1.gainFit, ps2.gainFit);
  for (const g1 of grid1) for (const g2 of grid2) push(g1, g2);

  let best = null;
  for (const gains of combos) {
    const verdict = scanProduct(instance, overlay, productGroups, lin, pair, gains, eps, { earlyExit: true });
    if (verdict.ok) return { gains, verdict };
    if (!best || verdict.failures.length < best.verdict.failures.length) {
      best = { gains, verdict };
    }
  }
  return { gains: null, verdict: best?.verdict ?? { ok: false, failures: [] }, bestGains: best?.gains ?? null };
}

function buildRegionCardIndex(instance, overlay, ps1, ps2, cardsById) {
  const map = new Map();
  for (const region of overlay.regions) {
    const card1 = region.slot1Id ? cardsById.get(ps1.assignment[region.slot1Id]) : null;
    const card2 = region.slot2Id ? cardsById.get(ps2.assignment[region.slot2Id]) : null;
    map.set(region.id, { card1, card2, b1: card1, b2: card2 });
  }
  return map;
}

export function solveStage(inputInstance, options = {}) {
  const instance = validateInstance(inputInstance);
  const eps = options.tolerance ?? instance.tolerance ?? 0.015;
  const cardIndex = cardsById(instance);
  const width = instance.width;
  const height = instance.height;

  const lin = instance.photos.map(photo => linearizeImage(photo.image));
  const labels = instance.photos.map(photo => rasterizeSlots(photo, width, height));
  const overlay = buildOverlayRegions(instance, labels);
  const productGroups = groupProductPixels(instance, overlay);

  const photoAnalysis = instance.photos.map((photo, photoIndex) =>
    enumeratePhotoSolutions(photo, lin[photoIndex], width, cardIndex, eps, options.limit ?? 200000));

  const result = {
    status: 'none',
    width, height,
    tolerance: eps,
    photoAnalysis: photoAnalysis.map(analysis => ({
      photoId: analysis.photoId,
      solutionCount: analysis.solutions.length,
      truncated: analysis.truncated,
      grayGainRange: analysis.grayRange ? { min: analysis.grayRange[0], max: analysis.grayRange[1] } : null,
      grayConstraintGainRange: analysis.grayConstraintRange ? { min: analysis.grayConstraintRange[0], max: analysis.grayConstraintRange[1] } : null,
      grayViolationCount: analysis.grayViolations.length,
      slotOptions: analysis.slotOptions.map(option => ({
        slotId: option.slotId,
        candidates: option.candidates.map(c => ({
          cardId: c.cardId,
          viable: c.combinedRange !== null,
          gainRange: c.combinedRange ? { min: c.combinedRange[0], max: c.combinedRange[1] } : null,
          bestWitnessError: c.bestWitnessError,
        })),
      })),
    })),
    regions: overlay.regions.map(region => ({
      id: region.id,
      key: region.key,
      slot1Id: region.slot1Id,
      slot2Id: region.slot2Id,
      rect: region.rect,
      bothBoards: region.bothBoards,
      pixelCount: region.count,
      productPixelCount: productGroups.byRegion.get(region.id)?.length ?? 0,
      confirmed: false,
      pair: null,
      candidatePairs: [],
    })),
    product: {
      total: productGroups.total,
      outsideSlotCount: productGroups.outside.length,
      outsideSamples: Array.from(productGroups.outside.slice(0, 12)).map(idx => ({ x: idx % width, y: Math.floor(idx / width) })),
      confirmedPixels: 0,
      pendingPixels: 0,
    },
    explanations: [],
    exportAllowed: false,
    chosenExplanationId: null,
    matteRgba: null,
    confirmedMask: new Uint8Array(width * height),
    pendingMask: new Uint8Array(width * height),
    conflicts: null,
    originalRegistration: instance.originalRegistration ?? null,
    retainedRegistrationNote: '原登记记录仅作存档保留；区域确认只依据全部完整解释的色卡对交集。',
  };

  // 商品像素落在板位圈选之外：任何解释都缺少板位色卡。
  if (productGroups.outside.length > 0) {
    result.conflicts = diagnoseStage(instance, lin, photoAnalysis, overlay, productGroups, eps, { reason: 'productOutsideSlots' });
    return result;
  }
  if (photoAnalysis.some(a => a.solutions.length === 0)) {
    result.conflicts = diagnoseStage(instance, lin, photoAnalysis, overlay, productGroups, eps, { reason: 'photoAssignment' });
    return result;
  }

  // 枚举两张照片可行指派的笛卡尔积，并为每对寻找可行增益。
  const completePairs = [];
  let explanationId = 0;
  for (const ps1 of photoAnalysis[0].solutions) {
    for (const ps2 of photoAnalysis[1].solutions) {
      const regionIndexToCards = buildRegionCardIndex(instance, overlay, ps1, ps2, cardIndex);
      const pair = { ps1, ps2, regionIndexToCards };
      const found = findJointGains(instance, overlay, productGroups, lin, pair, eps);
      if (!found.gains) continue;
      const explanation = {
        id: explanationId += 1,
        assignment1: { ...ps1.assignment },
        assignment2: { ...ps2.assignment },
        assignmentKey1: ps1.assignmentKey,
        assignmentKey2: ps2.assignmentKey,
        gains: { photo1: found.gains.g1, photo2: found.gains.g2 },
        gainRanges: {
          photo1: { min: ps1.gainLo, max: ps1.gainHi },
          photo2: { min: ps2.gainLo, max: ps2.gainHi },
        },
        regionPairs: {},
        productMaxResidual: 0,
      };
      for (const region of overlay.regions) {
        const cards = regionIndexToCards.get(region.id);
        explanation.regionPairs[region.id] = {
          card1: cards.card1?.id ?? null,
          card2: cards.card2?.id ?? null,
        };
      }
      completePairs.push({ explanation, pair, gains: found.gains });
    }
  }

  if (completePairs.length === 0) {
    result.conflicts = diagnoseStage(instance, lin, photoAnalysis, overlay, productGroups, eps, { reason: 'jointProduct' });
    return result;
  }

  result.status = 'complete';
  result.explanations = completePairs.map(({ explanation }) => explanation);

  // 逐区域统计全部完整解释给出的色卡对集合。
  const pairSets = overlay.regions.map(() => new Map()); // regionId -> key -> [explanationIds]
  for (const { explanation } of completePairs) {
    for (const region of overlay.regions) {
      const rp = explanation.regionPairs[region.id];
      const key = `${rp.card1 ?? '∅'}|${rp.card2 ?? '∅'}`;
      const map = pairSets[region.id];
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(explanation.id);
    }
  }

  let chosen = completePairs[0];
  let chosenBestResidual = Infinity;
  // 选残差最小的完整解释作为预演统一解释（同一份解释恢复所有已确认区）。
  for (const candidate of completePairs) {
    const stats = measureExplanation(instance, overlay, productGroups, lin, candidate.pair, candidate.gains, eps);
    candidate.explanation.productMaxResidual = stats.maxResidual;
    if (stats.maxResidual < chosenBestResidual) {
      chosenBestResidual = stats.maxResidual;
      chosen = candidate;
    }
  }
  result.chosenExplanationId = chosen.explanation.id;

  // 用选定的同一份完整解释恢复全部商品像素的 α/F（供已确认区使用）。
  const matteRgba = new Uint8ClampedArray(width * height * 4);
  const restoreStats = restoreWithExplanation(instance, overlay, productGroups, lin, chosen.pair, chosen.gains, eps, matteRgba);
  chosen.explanation.productMaxResidual = restoreStats.maxResidual;
  result.restoreStats = restoreStats;
  result.matteRgba = matteRgba;

  let confirmedPixels = 0;
  let pendingPixels = 0;
  for (const region of overlay.regions) {
    const verdict = result.regions[region.id];
    const pairMap = pairSets[region.id];
    verdict.candidatePairs = Array.from(pairMap.entries()).map(([key, ids]) => {
      const [card1, card2] = key.split('|').map(value => value === '∅' ? null : value);
      return { card1, card2, explanationIds: ids };
    });
    if (pairMap.size === 1 && region.bothBoards) {
      const [key] = Array.from(pairMap.keys());
      const [card1, card2] = key.split('|').map(value => value === '∅' ? null : value);
      verdict.confirmed = true;
      verdict.pair = { card1, card2 };
    }
    const indices = productGroups.byRegion.get(region.id);
    if (indices) {
      for (let i = 0; i < indices.length; i += 1) {
        const idx = indices[i];
        if (verdict.confirmed) {
          result.confirmedMask[idx] = 1;
          confirmedPixels += 1;
        } else {
          result.pendingMask[idx] = 1;
          pendingPixels += 1;
        }
      }
    }
  }
  result.product.confirmedPixels = confirmedPixels;
  result.product.pendingPixels = pendingPixels;
  result.exportAllowed = pendingPixels === 0 && productGroups.outside.length === 0 &&
    [...overlay.regions].every(r => !productGroups.byRegion.has(r.id) || result.regions[r.id].confirmed);

  return result;
}

function measureExplanation(instance, overlay, productGroups, lin, pair, gains, eps) {
  let maxResidual = 0;
  let count = 0;
  for (const [regionId, indices] of productGroups.byRegion) {
    const cards = pair.regionIndexToCards.get(regionId);
    const b1 = cards.b1.linear;
    const b2 = cards.b2.linear;
    for (let i = 0; i < indices.length; i += 1) {
      const idx = indices[i];
      const o1 = correctGain([lin[0][idx * 3], lin[0][idx * 3 + 1], lin[0][idx * 3 + 2]], gains.g1);
      const o2 = correctGain([lin[1][idx * 3], lin[1][idx * 3 + 1], lin[1][idx * 3 + 2]], gains.g2);
      const explained = explainPixel(o1, o2, b1, b2, eps);
      count += 1;
      if (explained.ok) maxResidual = Math.max(maxResidual, explained.residual);
    }
  }
  return { maxResidual, count };
}

function restoreWithExplanation(instance, overlay, productGroups, lin, pair, gains, eps, matteRgba) {
  let maxResidual = 0;
  let restored = 0;
  let failures = 0;
  const failureSamples = [];
  for (const [regionId, indices] of productGroups.byRegion) {
    const cards = pair.regionIndexToCards.get(regionId);
    const b1 = cards.b1.linear;
    const b2 = cards.b2.linear;
    for (let i = 0; i < indices.length; i += 1) {
      const idx = indices[i];
      const x = idx % instance.width;
      const y = Math.floor(idx / instance.width);
      const o1 = correctGain([lin[0][idx * 3], lin[0][idx * 3 + 1], lin[0][idx * 3 + 2]], gains.g1);
      const o2 = correctGain([lin[1][idx * 3], lin[1][idx * 3 + 1], lin[1][idx * 3 + 2]], gains.g2);
      const explained = explainPixel(o1, o2, b1, b2, eps);
      if (!explained.ok) {
        failures += 1;
        if (failureSamples.length < 10) failureSamples.push({ x, y, reason: explained.reason });
        continue;
      }
      writeRgba(matteRgba, idx * 4, explained.foreground, explained.alpha);
      maxResidual = Math.max(maxResidual, explained.residual);
      restored += 1;
    }
  }
  return { maxResidual, restored, failures, failureSamples };
}

// 导出用透明 RGBA：只保留已确认商品区的恢复结果，其余全透明。
export function buildConfirmedDraft(result) {
  const draft = new Uint8ClampedArray(result.width * result.height * 4);
  if (!result.matteRgba) return draft;
  for (let idx = 0; idx < result.width * result.height; idx += 1) {
    if (!result.confirmedMask[idx]) continue;
    draft[idx * 4] = result.matteRgba[idx * 4];
    draft[idx * 4 + 1] = result.matteRgba[idx * 4 + 1];
    draft[idx * 4 + 2] = result.matteRgba[idx * 4 + 2];
    draft[idx * 4 + 3] = result.matteRgba[idx * 4 + 3];
  }
  return draft;
}
