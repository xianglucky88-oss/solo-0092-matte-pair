// 双底台 · 无完整解释时的冲突定位
// 保留上一次可交付结果由调用方（交付存储）处理；本模块只负责指出
// 哪些曝光见证（灰阶块）、空底见证（板位）或商品区域无法同时成立。

import { assignmentMatchDiagnosis } from './stage-assign.js';
import { gainCandidates, correctGain, gainIntervalForConstraints } from './stage-gain.js';
import { explainPixel, pixelFeasible, FAILURE_REASONS } from './stage-pixel.js';

const CHANNEL_NAMES = ['R', 'G', 'B'];

function describeGain(value) {
  if (!Number.isFinite(value)) return '∞';
  return value.toFixed(4);
}

function exposureReport(instance, analysis, photoIndex, lin) {
  const photo = instance.photos[photoIndex];
  const report = {
    photoId: photo.id,
    allowedRange: { ...photo.gainRange },
    grayGainRange: analysis.grayRange ? { min: analysis.grayRange[0], max: analysis.grayRange[1] } : null,
    grayConstraintRange: analysis.grayConstraintRange ? { min: analysis.grayConstraintRange[0], max: Number.isFinite(analysis.grayConstraintRange[1]) ? analysis.grayConstraintRange[1] : null } : null,
    blocks: [],
    conflictingBlocks: [],
    lines: [],
  };
  // 逐灰阶块计算其像素共同要求的增益区间（不含允许范围），定位具体冲突块。
  for (const block of photo.grayBlocks) {
    const constraints = [];
    const r = block.rect;
    for (let y = r.y; y < r.y + r.h; y += 1) {
      for (let x = r.x; x < r.x + r.w; x += 1) {
        const p = (y * instance.width + x) * 3;
        constraints.push({ m: [lin[photoIndex][p], lin[photoIndex][p + 1], lin[photoIndex][p + 2]], c: block.standard, ref: block.id });
      }
    }
    const blockAnalysis = gainIntervalForConstraints(constraints, photo.gainRange, instance.tolerance);
    const entry = {
      blockId: block.id,
      standard: [...block.standard],
      constraintGainRange: blockAnalysis.constraintRange ? [blockAnalysis.constraintRange[0], Number.isFinite(blockAnalysis.constraintRange[1]) ? blockAnalysis.constraintRange[1] : null] : null,
      intersectsAllowed: blockAnalysis.range !== null,
    };
    report.blocks.push(entry);
    if (!entry.intersectsAllowed) report.conflictingBlocks.push(entry);
  }
  if (!analysis.grayRange) {
    const required = report.grayConstraintRange;
    report.lines.push(
      `照片「${photo.id}」的灰阶见证无法共用增益：允许范围 [${photo.gainRange.min}, ${photo.gainRange.max}]，` +
      `灰阶读数本身要求的增益区间为 [${required ? describeGain(required.min) : '?'}${required && required.max != null ? `, ${describeGain(required.max)}` : ', ∞'}]，交集为空；` +
      `冲突灰阶块：${report.conflictingBlocks.map(b => b.blockId).join('、') || '（多块联合）'}。`,
    );
  } else {
    report.lines.push(`照片「${photo.id}」灰阶见证给出可行增益区间 [${analysis.grayRange[0].toFixed(4)}, ${analysis.grayRange[1].toFixed(4)}]。`);
  }
  return report;
}

function emptyBackgroundReport(instance, analysis) {
  const match = assignmentMatchDiagnosis(analysis);
  const report = {
    photoId: analysis.photoId,
    hasMatchingAssignment: match.hasMatching,
    unmatchedSlots: match.unmatchedSlots,
    slots: [],
    lines: [],
  };
  const photo = instance.photos.find(p => p.id === analysis.photoId);
  for (const option of analysis.slotOptions) {
    const slot = photo.slots.find(s => s.id === option.slotId);
    const candidates = option.candidates.map(c => ({
      cardId: c.cardId,
      viable: c.combinedRange !== null,
      gainRange: c.combinedRange ? { min: c.combinedRange[0], max: c.combinedRange[1] } : null,
      bestWitnessError: c.bestWitnessError,
    }));
    report.slots.push({ slotId: option.slotId, witnessCount: slot.witnesses.length, candidates });
    const viable = candidates.filter(c => c.viable);
    if (viable.length === 0) {
      const best = candidates.slice().sort((a, b) => a.bestWitnessError - b.bestWitnessError)[0];
      report.lines.push(
        `板位「${option.slotId}」的 ${slot.witnesses.length} 个空底见证与全部候选色卡都不能在同一增益下满足 ε=${instance.tolerance}；` +
        `最接近的候选 ${best?.cardId ?? '?'} 仍有线性通道误差 ${best?.bestWitnessError?.toFixed(4) ?? '?'}（容差 ${instance.tolerance}）。`,
      );
    }
  }
  if (!match.hasMatching) {
    report.lines.push(
      `照片「${analysis.photoId}」不存在满足「同一色卡只占一个板位」的合法单射指派` +
      (match.unmatchedSlots.length ? `；无法安置的板位：${match.unmatchedSlots.join('、')}` : '；候选色卡被板位争抢或增益区间不交。') +
      '。',
    );
  }
  return report;
}

// 正式诊断入口。lin 为两图线性化数组（与 solveStage 中相同）。
export function diagnoseStage(instance, lin, photoAnalysis, overlay, productGroups, eps, context = {}) {
  const reports = {
    kind: context.reason ?? 'unknown',
    tolerance: eps,
    exposure: [],
    emptyBackground: [],
    productRegions: [],
    lines: [],
  };

  for (let k = 0; k < 2; k += 1) {
    const exposure = exposureReport(instance, photoAnalysis[k], k, lin);
    const emptyBackground = emptyBackgroundReport(instance, photoAnalysis[k]);
    reports.exposure.push(exposure);
    reports.emptyBackground.push(emptyBackground);
    reports.lines.push(...exposure.lines, ...emptyBackground.lines);
  }

  if (context.reason === 'productOutsideSlots') {
    reports.productRegions.push({
      regionId: null,
      reason: 'productOutsideSlots',
      count: productGroups.outside.length,
      samples: productGroups.outside.slice(0, 20).map(idx => ({ x: idx % instance.width, y: Math.floor(idx / instance.width) })),
    });
    reports.lines.push(`有 ${productGroups.outside.length} 个商品像素落在两张照片圈定的板位之外，无法用任何板位色卡解释。`);
  }

  if (context.reason === 'photoAssignment') {
    const dead = photoAnalysis.map((a, k) => ({ a, k })).filter(({ a }) => a.solutions.length === 0);
    for (const { a, k } of dead) {
      reports.lines.push(`照片${k + 1}（${a.photoId}）没有任何完整的板位指派方案，问题见曝光/空底见证报告。`);
    }
  }

  if (context.reason === 'jointProduct') {
    const cardsById = new Map(instance.cards.map(card => [card.id, card]));
    for (const region of overlay.regions) {
      const indices = productGroups.byRegion.get(region.id);
      if (!indices || indices.length === 0) continue;
      const regionReport = {
        regionId: region.id,
        rect: region.rect,
        slot1Id: region.slot1Id,
        slot2Id: region.slot2Id,
        productPixels: indices.length,
        pairAttempts: [],
        failingSamples: [],
        dominantReason: null,
      };
      for (const ps1 of photoAnalysis[0].solutions) {
        for (const ps2 of photoAnalysis[1].solutions) {
          const card1 = cardsById.get(ps1.assignment[region.slot1Id]);
          const card2 = cardsById.get(ps2.assignment[region.slot2Id]);
          const b1 = card1.linear;
          const b2 = card2.linear;
          const grid1 = gainCandidates([ps1.gainLo, ps1.gainHi], ps1.gainFit);
          const grid2 = gainCandidates([ps2.gainLo, ps2.gainHi], ps2.gainFit);
          let pairBest = null;
          for (const g1 of grid1) {
            for (const g2 of grid2) {
              let failures = 0;
              for (let i = 0; i < indices.length; i += 1) {
                const idx = indices[i];
                const o1 = correctGain([lin[0][idx * 3], lin[0][idx * 3 + 1], lin[0][idx * 3 + 2]], g1);
                const o2 = correctGain([lin[1][idx * 3], lin[1][idx * 3 + 1], lin[1][idx * 3 + 2]], g2);
                if (!pixelFeasible(o1, o2, b1, b2, eps)) failures += 1;
              }
              const attempt = { g1, g2, failures, total: indices.length };
              if (!pairBest || failures < pairBest.failures) pairBest = attempt;
              if (failures === 0) break;
            }
            if (pairBest.failures === 0) break;
          }
          regionReport.pairAttempts.push({
            assignment1: ps1.assignment[region.slot1Id],
            assignment2: ps2.assignment[region.slot2Id],
            bestGains: pairBest ? { g1: pairBest.g1, g2: pairBest.g2 } : null,
            failures: pairBest?.failures ?? indices.length,
            total: indices.length,
          });
        }
      }
      // 取该区域冲突最轻的指派对+增益，逐像素分类并采集样例。
      const bestAttempt = regionReport.pairAttempts.slice().sort((a, b) => a.failures - b.failures)[0];
      if (bestAttempt && bestAttempt.failures > 0 && bestAttempt.bestGains) {
        const ps1 = photoAnalysis[0].solutions.find(s => s.assignment[region.slot1Id] === bestAttempt.assignment1);
        const ps2 = photoAnalysis[1].solutions.find(s => s.assignment[region.slot2Id] === bestAttempt.assignment2);
        if (ps1 && ps2) {
          const card1 = cardsById.get(ps1.assignment[region.slot1Id]);
          const card2 = cardsById.get(ps2.assignment[region.slot2Id]);
          const reasonCounts = {};
          for (let i = 0; i < indices.length; i += 1) {
            const idx = indices[i];
            const o1 = correctGain([lin[0][idx * 3], lin[0][idx * 3 + 1], lin[0][idx * 3 + 2]], bestAttempt.bestGains.g1);
            const o2 = correctGain([lin[1][idx * 3], lin[1][idx * 3 + 1], lin[1][idx * 3 + 2]], bestAttempt.bestGains.g2);
            const explained = explainPixel(o1, o2, card1.linear, card2.linear, eps);
            if (!explained.ok) {
              reasonCounts[explained.reason] = (reasonCounts[explained.reason] ?? 0) + 1;
              if (regionReport.failingSamples.length < 12) {
                regionReport.failingSamples.push({
                  x: idx % instance.width, y: Math.floor(idx / instance.width),
                  reason: explained.reason, reasonText: FAILURE_REASONS[explained.reason] ?? explained.reason,
                  alphaStar: explained.analytic?.alpha ?? null,
                  foregroundStar: explained.analytic?.foreground ?? null,
                });
              }
            }
          }
          regionReport.dominantReason = Object.entries(reasonCounts).sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
        }
      }
      reports.productRegions.push(regionReport);
      if (regionReport.dominantReason) {
        reports.lines.push(
          `商品区域 R${region.id}（板位对 ${region.slot1Id}/${region.slot2Id}，${indices.length} 个商品像素）无法在任何完整指派+增益下同时成立；` +
          `主要冲突：${FAILURE_REASONS[regionReport.dominantReason] ?? regionReport.dominantReason}。`,
        );
      }
    }
  }

  if (reports.lines.length === 0) reports.lines.push('未定位到具体冲突来源。');
  return reports;
}

export function formatDiagnosisSummary(conflicts) {
  if (!conflicts) return '存在一份或多份完整解释。';
  return conflicts.lines.join('\n');
}
