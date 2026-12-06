import { writeRgba } from './encode.js';
import { clamp } from './bounds.js';
import {
  applyBinTuple,
  firstPhotoInterval,
  intervalMidpoint,
  isIntervalFeasible,
  widestTargetRange,
} from './reshoot-interval.js';
import { normalizeActualBins, resolveCandidateIndex } from './reshoot-case.js';

function buildSolidRgba(previewLinear, width, height) {
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i += 1) {
    const offset = i * 3;
    writeRgba(rgba, i * 4, [
      clamp(previewLinear[offset]),
      clamp(previewLinear[offset + 1]),
      clamp(previewLinear[offset + 2]),
    ], 1);
  }
  return rgba;
}

// 回收实际档号，并用确认底板和首拍精确值缩小每个像素的解释。
// limit 为每个像素在目标底色上允许的最大通道范围宽度。
export function recoverReshoot(caseRecord, selection, actualBins, limit) {
  const candidateIndex = resolveCandidateIndex(caseRecord, selection);
  const candidate = caseRecord.candidates[candidateIndex];
  const binsByPixel = normalizeActualBins(actualBins, caseRecord);
  const tolerance = Number(limit);
  if (!Number.isFinite(tolerance) || tolerance < 0) {
    throw new Error('误差限值须为不小于 0 的有限数字');
  }

  const reports = [];
  const previewLinear = new Float64Array(caseRecord.count * 3);
  let noSolutionCount = 0;
  let uncertainCount = 0;
  let readyCount = 0;

  for (let pixelIndex = 0; pixelIndex < caseRecord.count; pixelIndex += 1) {
    const offset = pixelIndex * 3;
    const pixel = [
      caseRecord.pixels[offset],
      caseRecord.pixels[offset + 1],
      caseRecord.pixels[offset + 2],
    ];
    const bins = binsByPixel[pixelIndex];
    const firstInterval = firstPhotoInterval(pixel, caseRecord.originalBackground);
    const interval = applyBinTuple(
      firstInterval,
      pixel,
      caseRecord.originalBackground,
      candidate.rgb,
      bins,
      caseRecord.boundaries,
    );

    const baseReport = {
      pixelIndex,
      x: pixelIndex % caseRecord.width,
      y: Math.floor(pixelIndex / caseRecord.width),
      bins: bins.slice(),
      candidateIndex,
      candidateName: candidate.name,
    };

    if (!interval || !isIntervalFeasible(interval)) {
      noSolutionCount += 1;
      reports.push({
        ...baseReport,
        status: 'no-solution',
        feasible: false,
        reason: '首拍解释、确认底板和实际档位互不相容',
        tBounds: null,
        range: null,
        previewLinear: null,
      });
      continue;
    }

    const range = widestTargetRange(
      interval,
      pixel,
      caseRecord.originalBackground,
      caseRecord.targetBackground,
    );
    const tMid = intervalMidpoint(interval);
    const preview = [0, 1, 2].map((c) => {
      // G_c = P_c + (T_c-B0_c)*t，等价于 F_c + t*T_c。
      const value = pixel[c] + (caseRecord.targetBackground[c] - caseRecord.originalBackground[c]) * tMid;
      return clamp(value);
    });
    previewLinear.set(preview, offset);

    const ready = range.width <= tolerance + 1e-12;
    if (ready) readyCount += 1;
    else uncertainCount += 1;

    reports.push({
      ...baseReport,
      status: ready ? 'ready' : 'uncertain',
      feasible: true,
      ready,
      tBounds: {
        lower: interval.lower,
        upper: interval.upper,
        lowerInclusive: interval.lowerInclusive,
        upperInclusive: interval.upperInclusive,
        midpoint: tMid,
      },
      range,
      previewLinear: preview,
    });
  }

  const ok = noSolutionCount === 0 && uncertainCount === 0;
  const result = {
    kind: 'reshoot-recovery',
    ok,
    case: caseRecord,
    candidateIndex,
    candidate,
    limit: tolerance,
    reports,
    counts: {
      total: caseRecord.count,
      ready: readyCount,
      uncertain: uncertainCount,
      noSolution: noSolutionCount,
    },
    previewLinear,
    rgba: null,
  };

  if (ok) {
    result.rgba = buildSolidRgba(previewLinear, caseRecord.width, caseRecord.height);
  }
  return result;
}

export function buildReshootPreviewRgba(recovery) {
  if (!recovery.ok) throw new Error('仍有无解或不确定像素，不能生成出稿 PNG');
  return recovery.rgba ?? buildSolidRgba(recovery.previewLinear, recovery.case.width, recovery.case.height);
}

// 验收/脚本常用的一步式推荐与回收。
export function planAndRecover(caseRecord, selection, actualBins, limit) {
  const plan = recommendBoard(caseRecord);
  const recovery = recoverReshoot(caseRecord, selection ?? plan.recommendedIndex, actualBins, limit);
  return { plan, recovery };
}
