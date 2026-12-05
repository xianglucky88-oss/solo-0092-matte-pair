// 双底台 · 单照片板位 -> 色卡 的合法指派枚举
// 规则：每个板位从候选色卡中选一张；同一色卡在同一张照片里只能占一个板位
// （即板位到色卡的单射）；灰阶见证块与各板位空底见证像素共同把统一增益
// 约束在一个区间内（与照片允许增益范围求交）。

import {
  gainIntervalForConstraints,
  fitGainLeastSquares,
  maxAbsCorrectedError,
} from './stage-gain.js';

function collectGrayConstraints(photo, linear, width) {
  const constraints = [];
  for (const block of photo.grayBlocks) {
    const r = block.rect;
    for (let y = r.y; y < r.y + r.h; y += 1) {
      for (let x = r.x; x < r.x + r.w; x += 1) {
        const p = (y * width + x) * 3;
        constraints.push({
          m: [linear[p], linear[p + 1], linear[p + 2]],
          c: block.standard,
          ref: block.id,
          x, y,
          kind: 'gray',
        });
      }
    }
  }
  return constraints;
}

function collectWitnessConstraints(slot, linear, width, cardLinear) {
  return slot.witnesses.map(point => {
    const p = (point.y * width + point.x) * 3;
    return {
      m: [linear[p], linear[p + 1], linear[p + 2]],
      c: cardLinear,
      ref: `${slot.id}@${point.x},${point.y}`,
      x: point.x,
      y: point.y,
      kind: 'emptyBackground',
      slotId: slot.id,
    };
  });
}

// 枚举一张照片的全部可行指派（含增益区间）。
// 返回 { solutions, grayRange, grayConstraints, slotOptions, conflicts }
export function enumeratePhotoSolutions(photo, linear, width, cardsById, eps, limit = 200000) {
  const grayConstraints = collectGrayConstraints(photo, linear, width);
  const grayAnalysis = gainIntervalForConstraints(grayConstraints, photo.gainRange, eps);
  const grayRange = grayAnalysis.range; // 可能为 null：曝光见证本身矛盾

  // 每个板位的每个候选色卡：其空底见证在「灰阶增益区间 ∩ 允许范围」下是否可行，
  // 以及单独的增益区间。
  const slotOptions = photo.slots.map(slot => ({
    slotId: slot.id,
    candidates: slot.candidates.map(cardId => {
      const card = cardsById.get(cardId);
      const witnessConstraints = collectWitnessConstraints(slot, linear, width, card.linear);
      const witnessAnalysis = gainIntervalForConstraints(witnessConstraints, photo.gainRange, eps);
      const combined = grayRange && witnessAnalysis.range
        ? intersect(grayRange, witnessAnalysis.range)
        : null;
      const fit = fitGainLeastSquares([...grayConstraints, ...witnessConstraints]);
      return {
        cardId,
        cardLinear: card.linear,
        witnessRange: witnessAnalysis.range,
        combinedRange: combined,
        fitGain: fit,
        bestWitnessError: maxAbsCorrectedError(witnessConstraints, clampToRange(fit, combined ?? witnessAnalysis.range ?? photo.gainRange)),
        witnessCount: witnessConstraints.length,
      };
    }),
  }));

  const solutions = [];
  const assignment = {};
  const usedCards = new Set();
  let truncated = false;

  function intervalForAssignment(chosen) {
    // chosen: slotIndex -> option
    let range = grayRange ? [grayRange[0], grayRange[1]] : null;
    if (!range) return null;
    for (const option of chosen) {
      if (!option.combinedRange) return null;
      range = intersect(range, option.combinedRange);
      if (!range) return null;
    }
    return range;
  }

  function backtrack(slotIndex, chosen) {
    if (solutions.length >= limit) { truncated = true; return; }
    if (slotIndex === photo.slots.length) {
      const range = intervalForAssignment(chosen);
      if (!range) return;
      const key = photo.slots.map((slot, i) => `${slot.id}=${chosen[i].cardId}`).join('|');
      const allConstraints = [...grayConstraints];
      chosen.forEach((option, i) => {
        const slot = photo.slots[i];
        allConstraints.push(...collectWitnessConstraints(slot, linear, width, option.cardLinear));
      });
      const gainFit = fitGainLeastSquares(allConstraints);
      const gain = Math.min(range[1], Math.max(range[0], gainFit));
      const assignmentMap = {};
      photo.slots.forEach((slot, i) => { assignmentMap[slot.id] = chosen[i].cardId; });
      solutions.push({
        photoId: photo.id,
        assignment: assignmentMap,
        assignmentKey: key,
        gainLo: range[0],
        gainHi: range[1],
        gainFit: gain,
        witnessMaxError: maxAbsCorrectedError(allConstraints, gain),
      });
      return;
    }
    const slot = photo.slots[slotIndex];
    for (const option of slotOptions[slotIndex].candidates) {
      if (usedCards.has(option.cardId)) continue;
      if (!option.combinedRange) continue;
      usedCards.add(option.cardId);
      assignment[slot.id] = option.cardId;
      chosen.push(option);
      backtrack(slotIndex + 1, chosen);
      chosen.pop();
      usedCards.delete(option.cardId);
      delete assignment[slot.id];
      if (truncated) return;
    }
  }

  backtrack(0, []);

  return {
    photoId: photo.id,
    solutions,
    truncated,
    grayRange,
    grayConstraintRange: grayAnalysis.constraintRange,
    grayConstraints,
    grayViolations: grayAnalysis.violations,
    slotOptions,
    gainRangeAllowed: photo.gainRange,
  };
}

function intersect(a, b) {
  const lo = Math.max(a[0], b[0]);
  const hi = Math.min(a[1], b[1]);
  return lo <= hi + 1e-12 ? [lo, hi] : null;
}

function clampToRange(value, range) {
  if (!range) return value;
  return Math.min(range[1], Math.max(range[0], value));
}

// 指派层面的匹配诊断：在只看单照片见证时，是否存在合法单射指派。
// 返回每个板位仍有希望的候选，以及无法安置的板位。
export function assignmentMatchDiagnosis(analysis) {
  const viableBySlot = analysis.slotOptions.map(option => ({
    slotId: option.slotId,
    viable: option.candidates.filter(candidate => candidate.combinedRange),
  }));
  const unmatchedSlots = viableBySlot
    .filter(entry => entry.viable.length === 0)
    .map(entry => entry.slotId);
  // 简单贪心 + 回溯判断单射匹配是否存在（板位数很小）。
  const matched = new Map();
  function canMatch(index, used) {
    if (index === viableBySlot.length) return true;
    for (const candidate of viableBySlot[index].viable) {
      if (used.has(candidate.cardId)) continue;
      used.add(candidate.cardId);
      matched.set(viableBySlot[index].slotId, candidate.cardId);
      if (canMatch(index + 1, used)) return true;
      used.delete(candidate.cardId);
      matched.delete(viableBySlot[index].slotId);
    }
    return false;
  }
  const hasMatching = analysis.grayRange !== null && canMatch(0, new Set());
  return { viableBySlot, unmatchedSlots, hasMatching, match: Object.fromEntries(matched) };
}
