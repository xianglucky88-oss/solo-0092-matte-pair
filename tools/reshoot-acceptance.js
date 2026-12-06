import assert from 'node:assert/strict';
import {
  registerReshoot,
  recommendBoard,
  recoverReshoot,
} from '../domain/reshoot.js';
import { writeRgbaPng } from './png-writer.js';

const pngArgument = process.argv.indexOf('--png');
const pngPath = pngArgument >= 0 ? process.argv[pngArgument + 1] : null;

const edges = [0, 0.25, 0.5, 0.75, 1];
const acceptanceCase = registerReshoot({
  width: 2,
  height: 1,
  pixels: [
    5 / 8, 3 / 8, 1 / 2,
    5 / 8, 3 / 8, 3 / 8,
  ],
  originalBackground: [1 / 2, 1 / 2, 1 / 2],
  targetBackground: [0, 0, 0],
  boundaries: [edges, edges, edges],
  candidates: [
    { name: '第一板', rgb: [1, 1 / 2, 0] },
    { name: '第二板', rgb: [1 / 4, 7 / 8, 1 / 4] },
  ],
});

const plan = recommendBoard(acceptanceCase);
assert.equal(plan.ranking[0].candidateIndex, 1, '应推荐登记顺序中的第二板');
assert.ok(Math.abs(plan.evaluations[0].score - 1 / 4) < 1e-12, `第一板分数应为 1/4，实际 ${plan.evaluations[0].score}`);
assert.ok(Math.abs(plan.evaluations[1].score - 1 / 6) < 1e-12, `第二板分数应为 1/6，实际 ${plan.evaluations[1].score}`);
assert.deepEqual(plan.ranking.map(item => item.candidateIndex), [1, 0]);
console.log('通过 · 推荐分数：第一板 1/4，第二板 1/6，推荐第二板');

const accepted = recoverReshoot(
  acceptanceCase,
  1,
  [[2, 1, 1], [2, 1, 1]],
  1 / 6,
);
assert.equal(accepted.ok, true, '第二板实际档号在 1/6 限值下应出稿');
assert.equal(accepted.counts.ready, 2);
for (const report of accepted.reports) {
  assert.ok(Math.abs(report.tBounds.lower - 0) < 1e-12);
  assert.ok(Math.abs(report.tBounds.upper - 1 / 3) < 1e-12, `t 上界应为 1/3，实际 ${report.tBounds.upper}`);
  assert.ok(Math.abs(report.range.width - 1 / 6) < 1e-12);
}
assert.deepEqual(
  Array.from(accepted.previewLinear).map(value => Number(value.toFixed(12))),
  [13 / 24, 7 / 24, 5 / 12, 13 / 24, 7 / 24, 7 / 24].map(value => Number(value.toFixed(12))),
);
assert.equal(accepted.rgba.length, 2 * 1 * 4);
assert.equal(accepted.rgba[3], 255);
console.log('通过 · 第二板实际档号 (2,1,1)×2：t∈[0,1/3]，最大范围 1/6，中点预览已生成');

const rejected = recoverReshoot(
  acceptanceCase,
  0,
  [[3, 1, 1], [3, 1, 0]],
  1 / 6,
);
assert.equal(rejected.ok, false, '第一板第二点范围 1/4 应被挡下');
assert.equal(rejected.counts.uncertain, 1);
assert.equal(rejected.counts.ready, 1);
assert.equal(rejected.reports[1].status, 'uncertain');
assert.ok(Math.abs(rejected.reports[1].range.width - 1 / 4) < 1e-12);
assert.equal(rejected.rgba, null);
console.log('通过 · 第一板实际档号：第二点范围宽度 1/4，超过 1/6，拒绝出稿');

const conflict = recoverReshoot(
  acceptanceCase,
  1,
  [[0, 0, 0], [2, 1, 1]],
  1,
);
assert.equal(conflict.ok, false);
assert.equal(conflict.reports[0].status, 'no-solution');
assert.equal(conflict.counts.noSolution, 1);
console.log('通过 · 互不相容档号被标明为无解');

console.log('通过 · 一次补拍选板验收剧情全部符合');

if (pngPath) {
  await writeRgbaPng(pngPath, accepted.rgba, acceptanceCase.width, acceptanceCase.height);
  console.log(`已写出验收实底 PNG：${pngPath}`);
}
