import {
  applyBinTuple,
  enumerateBinTuples,
  firstPhotoInterval,
  isIntervalFeasible,
  widestTargetRange,
} from './reshoot-interval.js';

function pixelFromCase(caseRecord, pixelIndex) {
  const offset = pixelIndex * 3;
  return [
    caseRecord.pixels[offset],
    caseRecord.pixels[offset + 1],
    caseRecord.pixels[offset + 2],
  ];
}

// 评估单块候选板：枚举首拍允许解释下所有可能的三通道补拍档号组。
// 每个档号组的误差是补拍后目标底色预览中最宽的通道范围。
export function evaluateCandidate(caseRecord, candidateIndex) {
  const candidate = caseRecord.candidates[candidateIndex];
  if (!candidate) throw new Error('候选底板不存在');
  const tuples = enumerateBinTuples(caseRecord.boundaries);
  const pixelScores = new Array(caseRecord.count).fill(0);
  const worstByPixel = new Array(caseRecord.count).fill(null);
  let score = 0;
  let worst = null;

  for (let pixelIndex = 0; pixelIndex < caseRecord.count; pixelIndex += 1) {
    const pixel = pixelFromCase(caseRecord, pixelIndex);
    const firstInterval = firstPhotoInterval(pixel, caseRecord.originalBackground);
    if (!isIntervalFeasible(firstInterval)) {
      throw new Error(`第 ${pixelIndex + 1} 个首拍像素在给定底色和约束下无解`);
    }

    let pixelScore = 0;
    let pixelWorst = null;
    const possibilities = [];

    for (const bins of tuples) {
      const interval = applyBinTuple(
        firstInterval,
        pixel,
        caseRecord.originalBackground,
        candidate.rgb,
        bins,
        caseRecord.boundaries,
      );
      if (!interval || !isIntervalFeasible(interval)) continue;

      const range = widestTargetRange(
        interval,
        pixel,
        caseRecord.originalBackground,
        caseRecord.targetBackground,
      );
      const possibility = {
        bins: bins.slice(),
        ...range,
      };
      possibilities.push(possibility);

      if (range.width > pixelScore) {
        pixelScore = range.width;
        pixelWorst = possibility;
      }
    }

    if (possibilities.length === 0) {
      throw new Error(`候选“${candidate.name}”对第 ${pixelIndex + 1} 像素没有任何可能档号`);
    }

    pixelScores[pixelIndex] = pixelScore;
    worstByPixel[pixelIndex] = pixelWorst;
    if (pixelScore > score) score = pixelScore;

    if (!worst || pixelScore > worst.width) {
      worst = {
        candidateIndex,
        candidateName: candidate.name,
        pixelIndex,
        ...pixelWorst,
      };
    }
  }

  return {
    candidateIndex,
    candidate,
    score,
    pixelScores,
    worstByPixel,
    worst,
    possibilityCount: caseRecord.count * tuples.length,
  };
}

// 推荐分数最小的板；分数相同时保持登记顺序。
export function recommendBoard(caseRecord) {
  const evaluations = caseRecord.candidates.map((_, index) => evaluateCandidate(caseRecord, index));
  const ranking = evaluations
    .map((evaluation, order) => ({
      candidateIndex: evaluation.candidateIndex,
      candidate: evaluation.candidate,
      score: evaluation.score,
      order,
    }))
    .sort((a, b) => (a.score === b.score ? a.order - b.order : a.score - b.score));

  return {
    recommendedIndex: ranking[0].candidateIndex,
    ranking,
    evaluations,
  };
}

// 兼容更直白的命名。
export const recommendBoards = recommendBoard;
export const scoreCandidate = evaluateCandidate;
