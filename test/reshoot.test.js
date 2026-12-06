import test from 'node:test';
import assert from 'node:assert/strict';
import {
  registerReshoot,
  recommendBoard,
  recoverReshoot,
  enumerateBinTuples,
} from '../domain/reshoot.js';

const edges4 = [0, 0.25, 0.5, 0.75, 1];

function acceptanceCase(overrides = {}) {
  return registerReshoot({
    width: 2,
    height: 1,
    pixels: [5 / 8, 3 / 8, 1 / 2, 5 / 8, 3 / 8, 3 / 8],
    originalBackground: [0.5, 0.5, 0.5],
    targetBackground: [0, 0, 0],
    boundaries: [edges4, edges4, edges4],
    candidates: [
      { name: '第一板', rgb: [1, 0.5, 0] },
      { name: '第二板', rgb: [0.25, 0.875, 0.25] },
    ],
    ...overrides,
  });
}

test('验收样例的推荐分数与顺序完全符合题目', () => {
  const plan = recommendBoard(acceptanceCase());
  assert.equal(plan.recommendedIndex, 1);
  assert.ok(Math.abs(plan.evaluations[0].score - 0.25) < 1e-12);
  assert.ok(Math.abs(plan.evaluations[1].score - 1 / 6) < 1e-12);
  assert.deepEqual(plan.ranking.map(item => item.candidateIndex), [1, 0]);
});

test('第二板实际档位在限值上出稿并使用区间中点', () => {
  const recovery = recoverReshoot(acceptanceCase(), 1, [[2, 1, 1], [2, 1, 1]], 1 / 6);
  assert.equal(recovery.ok, true);
  assert.equal(recovery.rgba.length, 8);
  assert.deepEqual(recovery.reports.map(report => report.status), ['ready', 'ready']);
  for (const report of recovery.reports) {
    assert.ok(Math.abs(report.tBounds.lower) < 1e-12);
    assert.ok(Math.abs(report.tBounds.upper - 1 / 3) < 1e-12);
    assert.ok(Math.abs(report.range.width - 1 / 6) < 1e-12);
    assert.ok(Math.abs(report.tBounds.midpoint - 1 / 6) < 1e-12);
    assert.equal(recovery.rgba[report.pixelIndex * 4 + 3], 255);
  }
});

test('第一板第二点范围四分之一时被限值挡下', () => {
  const recovery = recoverReshoot(acceptanceCase(), 0, [[3, 1, 1], [3, 1, 0]], 1 / 6);
  assert.equal(recovery.ok, false);
  assert.equal(recovery.rgba, null);
  assert.deepEqual(recovery.reports.map(report => report.status), ['ready', 'uncertain']);
  assert.ok(Math.abs(recovery.reports[1].range.width - 0.25) < 1e-12);
});

test('互斥档位被标记为无解且不出稿', () => {
  const recovery = recoverReshoot(acceptanceCase(), 1, [[0, 0, 0], [2, 1, 1]], 1);
  assert.equal(recovery.ok, false);
  assert.equal(recovery.reports[0].status, 'no-solution');
  assert.equal(recovery.counts.noSolution, 1);
});

test('分数相同时候选板保持登记顺序', () => {
  const job = acceptanceCase({
    width: 1,
    height: 1,
    pixels: [0.5, 0.5, 0.5],
    boundaries: [[0, 1], [0, 1], [0, 1]],
    candidates: [
      { name: '同色板 A', rgb: [0.5, 0.5, 0.5] },
      { name: '同色板 B', rgb: [0.5, 0.5, 0.5] },
    ],
  });
  const plan = recommendBoard(job);
  assert.equal(plan.recommendedIndex, 0);
  assert.equal(plan.evaluations[0].score, plan.evaluations[1].score);
});

test('支持每个通道不同的边界并枚举全部档号组', () => {
  const job = acceptanceCase({
    boundaries: [
      [0, 1],
      [0, 0.5, 1],
      [0, 0.25, 0.5, 0.75, 1],
    ],
  });
  assert.equal(enumerateBinTuples(job.boundaries).length, 1 * 2 * 4);
  assert.doesNotThrow(() => recommendBoard(job));
});

test('登记时拒绝少于两块板和非法边界', () => {
  assert.throws(() => acceptanceCase({ candidates: [{ rgb: [1, 1, 1] }] }), /至少需要.*两块/);
  assert.throws(() => acceptanceCase({ boundaries: [edges4, edges4, [0, 0.5, 0.25, 1]] }), /严格递增/);
  assert.throws(() => acceptanceCase({ boundaries: [edges4, edges4, [0.1, 0.5, 1]] }), /最小值/);
});
