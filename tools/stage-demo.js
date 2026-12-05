// 双底台 · 业务演示与端到端验收
//
// 用同一份领域实现（domain/stage-*.js）跑通题目要求的完整闭环：
//   01-confirmed       唯一完整解释 -> 全部区域确认 -> 导出透明稿并登记为上一次可交付结果
//   02-ambiguous       两份完整解释在 P1_C 相关区域给出不同色卡对 -> 这些区域待补拍、禁止导出
//   03-infeasible-gain 灰阶见证与允许增益范围矛盾 -> 无完整解释，保留 last-good，定位曝光见证
//   04-infeasible-assign 空底见证与候选色卡/单射指派矛盾 -> 定位板位见证
//   05-infeasible-gamut 商品像素反解出越界前景色（禁止截回）-> 定位商品区域
//
// 运行：node tools/stage-demo.js   （或 npm run stage；npm run demo 末尾也会调用）
import assert from 'node:assert/strict';
import { mkdir, writeFile, copyFile, rm, readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { encodePng } from './png-codec.js';
import { buildStageFixture, cloneStageInstance, contaminateGamutTrap } from '../domain/stage-fixture.js';
import { solveStage, buildConfirmedDraft } from '../domain/stage-solve.js';
import { renderRehearsal, renderOnBackground } from '../domain/stage-render.js';
import { parseBackground } from '../domain/background.js';

const ROOT = new URL('../out/stage/', import.meta.url);
const TEAL = parseBackground('#426c60');

async function writePng(relativePath, image) {
  const target = new URL(relativePath, ROOT);
  await mkdir(new URL('.', target), { recursive: true });
  await writeFile(target, encodePng(image.pixels, image.width, image.height));
  return target;
}

async function writeJson(relativePath, data) {
  const target = new URL(relativePath, ROOT);
  await mkdir(new URL('.', target), { recursive: true });
  await writeFile(target, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
  return target;
}

function sha256(buffer) {
  return createHash('sha256').update(buffer).digest('hex');
}

// 把求解结果整理成可归档的纯 JSON 报告（不含像素字节数组）。
function buildReport(scenario, instance, result, extra = {}) {
  return {
    scenario,
    generatedAt: new Date().toISOString(),
    spec: '双底台多板位编排：全部板位编号、统一增益与像素条件同时成立才算完整解释；区域色卡对在所有完整解释中一致才确认。',
    tolerance: result.tolerance,
    dimensions: { width: result.width, height: result.height },
    cards: instance.cards,
    photos: instance.photos.map(photo => ({
      id: photo.id,
      gainRange: photo.gainRange,
      grayBlocks: photo.grayBlocks.map(block => ({ id: block.id, rect: block.rect, standard: block.standard })),
      slots: photo.slots.map(slot => ({
        id: slot.id,
        rect: slot.rect,
        polygon: slot.polygon ?? null,
        candidates: slot.candidates,
        witnesses: slot.witnesses,
      })),
    })),
    originalRegistration: instance.originalRegistration ?? null,
    status: result.status,
    exportAllowed: result.exportAllowed,
    chosenExplanationId: result.chosenExplanationId,
    explanationCount: result.explanations.length,
    explanations: result.explanations,
    photoAnalysis: result.photoAnalysis,
    regions: result.regions,
    product: result.product,
    restoreStats: result.restoreStats
      ? { maxResidual: result.restoreStats.maxResidual, restored: result.restoreStats.restored, failures: result.restoreStats.failures, failureSamples: result.restoreStats.failureSamples }
      : null,
    conflicts: result.conflicts ?? null,
    ...extra,
  };
}

async function runScenario(dirName, scenarioName, instance) {
  const dir = `${dirName}/`;
  await mkdir(new URL(dir, ROOT), { recursive: true });
  await writePng(`${dir}photo-1.png`, instance.photos[0].image);
  await writePng(`${dir}photo-2.png`, instance.photos[1].image);

  const result = solveStage(instance);
  const rehearsal = renderRehearsal(instance, result);
  await writePng(`${dir}rehearsal.png`, rehearsal);

  const artifacts = {
    sourcePhotos: [`${dir}photo-1.png`, `${dir}photo-2.png`],
    rehearsal: `${dir}rehearsal.png`,
  };

  let draftBuffer = null;
  if (result.status === 'complete') {
    const draft = buildConfirmedDraft(result);
    if (result.exportAllowed) {
      const draftPath = await writePng(`${dir}transparent-draft.png`, { width: result.width, height: result.height, pixels: draft });
      draftBuffer = await readFile(draftPath);
      const preview = renderOnBackground(draft, result.width, result.height, TEAL);
      await writePng(`${dir}preview-on-teal.png`, preview);
      artifacts.transparentDraft = `${dir}transparent-draft.png`;
      artifacts.previewOnTeal = `${dir}preview-on-teal.png`;
    } else {
      // 未全部确认时只归档已确认区的部分恢复稿，绝不作为可下载透明稿交付。
      await writePng(`${dir}confirmed-partial.png`, { width: result.width, height: result.height, pixels: draft });
      artifacts.confirmedPartial = `${dir}confirmed-partial.png`;
    }
  }

  await writeJson(`${dir}report.json`, buildReport(scenarioName, instance, result, { artifacts }));
  return { result, dir, artifacts, draftBuffer };
}

function findRegion(result, slot1Id, slot2Id) {
  return result.regions.find(region => region.slot1Id === slot1Id && region.slot2Id === slot2Id);
}

async function writeFallbackRecord(dirName, scenarioName, conflict, retainedDraftHash) {
  await writeJson(`${dirName}/fallback.json`, {
    scenario: scenarioName,
    status: 'no-complete-explanation',
    action: '保留上一次可交付结果，不用原登记替未确认区定案',
    retainedDeliverable: 'last-good/transparent-draft.png',
    retainedDraftSha256: retainedDraftHash,
    conflictSummary: conflict.lines,
    conflictKind: conflict.kind,
  });
}

export async function runStageScenarios() {
  await rm(ROOT, { recursive: true, force: true });
  await mkdir(ROOT, { recursive: true });
  const log = [];
  const say = message => { console.log(message); log.push(message); };

  // ---------- 场景 1：唯一完整解释，全部确认并交付 ----------
  const confirmedFixture = buildStageFixture({ ambiguous: false });
  const confirmed = await runScenario('01-confirmed', '唯一解·全部确认', confirmedFixture.instance);
  const r1 = confirmed.result;
  assert.equal(r1.status, 'complete', '场景1 应有完整解释');
  assert.equal(r1.explanations.length, 1, '场景1 应只有一份完整解释');
  assert.equal(r1.exportAllowed, true, '场景1 应允许导出透明稿');
  assert.equal(r1.product.confirmedPixels, r1.product.total, '场景1 全部商品像素应确认');
  assert.equal(r1.product.pendingPixels, 0);
  assert.deepEqual(r1.explanations[0].assignment1, confirmedFixture.truth.assignments[0], '场景1 照片1 指派应等于真值');
  assert.deepEqual(r1.explanations[0].assignment2, confirmedFixture.truth.assignments[1], '场景1 照片2 指派应等于真值');
  assert.ok(Math.abs(r1.explanations[0].gains.photo1 - 1.0) < 0.02, '场景1 增益1 应恢复到 1.0 附近');
  assert.ok(Math.abs(r1.explanations[0].gains.photo2 - 0.97) < 0.02, '场景1 增益2 应恢复到 0.97 附近');
  assert.ok(r1.restoreStats.failures === 0 && r1.restoreStats.maxResidual < confirmedFixture.instance.tolerance, '场景1 恢复残差应全部在容差内');
  assert.ok(confirmed.draftBuffer && confirmed.draftBuffer.length > 0, '场景1 应写出透明 PNG');

  // 登记为「上一次可交付结果」
  await mkdir(new URL('last-good/', ROOT), { recursive: true });
  await copyFile(new URL('01-confirmed/transparent-draft.png', ROOT), new URL('last-good/transparent-draft.png', ROOT));
  await copyFile(new URL('01-confirmed/report.json', ROOT), new URL('last-good/report.json', ROOT));
  await writeJson('last-good/DELIVERABLE.json', {
    kind: 'last-deliverable',
    sourceScenario: '01-confirmed',
    exportedAt: new Date().toISOString(),
    transparentDraft: 'last-good/transparent-draft.png',
    note: '唯一完整解释且商品覆盖全部确认时导出的透明稿；后续无解场景保留此件。',
  });
  const lastGoodPath = new URL('last-good/transparent-draft.png', ROOT);
  const lastGoodHashBefore = sha256(await readFile(lastGoodPath));
  say(`通过 · 场景1 唯一完整解释（增益 ${r1.explanations[0].gains.photo1.toFixed(4)}/${r1.explanations[0].gains.photo2.toFixed(4)}，最大通道残差 ${r1.restoreStats.maxResidual.toFixed(5)} ≤ ε=${r1.tolerance}），8 个叠加区域色卡对全部一致，透明稿已导出并登记为 last-good`);

  // ---------- 场景 2：近色卡造成两份完整解释，部分区域待补拍 ----------
  const ambiguousFixture = buildStageFixture({ ambiguous: true });
  const ambiguous = await runScenario('02-ambiguous', '歧义·部分确认', ambiguousFixture.instance);
  const r2 = ambiguous.result;
  assert.equal(r2.status, 'complete', '场景2 仍应有完整解释');
  assert.equal(r2.explanations.length, 2, '场景2 应有正卡/近卡两份完整解释');
  assert.equal(r2.exportAllowed, false, '场景2 商品覆盖未全部确认，必须禁止导出');
  assert.equal(r2.product.pendingPixels, 896, '场景2 P1_C 相关两区域 896 个商品像素应待补拍');
  assert.equal(r2.product.confirmedPixels, 4928, '场景2 其余 4928 个商品像素应确认并恢复');
  const coreRegion = findRegion(r2, 'P1_B', 'P2_B');
  assert.equal(coreRegion.confirmed, true, '核心商品区 R3 色卡对应一致，应确认');
  assert.deepEqual(coreRegion.pair, { card1: 'K_NAVY', card2: 'K_GOLD' });
  const tagRegion = findRegion(r2, 'P1_C', 'P2_C');
  assert.equal(tagRegion.confirmed, false, '吊牌区 R5 存在两个色卡对，不应确认');
  assert.ok(tagRegion.candidatePairs.some(p => p.card1 === 'K_GREEN'), '歧义候选应含正卡对');
  assert.ok(tagRegion.candidatePairs.some(p => p.card1 === 'K_NEAR_GREEN'), '歧义候选应含近卡对');
  const edgeRegion = findRegion(r2, 'P1_C', 'P2_B');
  assert.equal(edgeRegion.confirmed, false, 'P1_C 另一侧叠加区 R4 同样不能确认');
  assert.ok(r2.restoreStats.failures === 0, '场景2 选定的统一解释应能恢复全部像素（仅已确认区入稿）');
  assert.ok(r2.originalRegistration?.priorGuess?.P1_C === 'K_NEAR_GREEN', '原登记猜测应原样保留在记录中');
  say('通过 · 场景2 两份完整解释在 P1_C 的 R4/R5 区域给出 K_GREEN 与 K_NEAR_GREEN 两对色卡 -> 896 像素标记待补拍、导出被禁用；核心 4928 像素用同一份解释恢复，原登记猜测未参与定案');

  // ---------- 场景 3：灰阶曝光见证与允许增益范围矛盾 ----------
  const gainInstance = cloneStageInstance(confirmedFixture.instance);
  gainInstance.photos[0].gainRange = { min: 1.3, max: 1.5 };
  const gainScenario = await runScenario('03-infeasible-gain', '无解·曝光见证冲突', gainInstance);
  const r3 = gainScenario.result;
  assert.equal(r3.status, 'none', '场景3 应无完整解释');
  assert.equal(r3.exportAllowed, false);
  assert.equal(r3.conflicts.kind, 'photoAssignment');
  const exposure1 = r3.conflicts.exposure[0];
  assert.equal(exposure1.grayGainRange, null, '照片1 灰阶增益与允许范围交集应为空');
  assert.equal(exposure1.conflictingBlocks.length, 3, '三个灰阶块都应被列为冲突见证');
  await writeFallbackRecord('03-infeasible-gain', '曝光增益范围矛盾', r3.conflicts, lastGoodHashBefore);
  const hashAfterGain = sha256(await readFile(lastGoodPath));
  assert.equal(hashAfterGain, lastGoodHashBefore, '无解场景不得改动上一次可交付结果');
  say(`通过 · 场景3 无完整解释：照片1 灰阶块要求增益区间 [${exposure1.conflictingBlocks[2].constraintGainRange[0].toFixed(3)}, ${exposure1.conflictingBlocks[2].constraintGainRange[1].toFixed(3)}] 与允许 [1.3,1.5] 不交；已保留 last-good 透明稿（sha256 ${lastGoodHashBefore.slice(0, 12)}…）`);

  // ---------- 场景 4：空底见证无法匹配任何候选/单射 ----------
  const assignInstance = cloneStageInstance(confirmedFixture.instance);
  const slotA = assignInstance.photos[0].slots.find(slot => slot.id === 'P1_A');
  slotA.candidates = ['K_GRAY', 'K_RED']; // 真实米白卡被撤下，其余候选颜色差异远超 ε
  const assignScenario = await runScenario('04-infeasible-assign', '无解·空底见证冲突', assignInstance);
  const r4 = assignScenario.result;
  assert.equal(r4.status, 'none');
  assert.equal(r4.conflicts.kind, 'photoAssignment');
  const eb1 = r4.conflicts.emptyBackground[0];
  const slotAReport = eb1.slots.find(slot => slot.slotId === 'P1_A');
  assert.ok(slotAReport.candidates.every(candidate => candidate.viable === false), 'P1_A 全部候选都应不可行');
  assert.ok(r4.conflicts.lines.some(line => line.includes('P1_A') && line.includes('空底见证')), '诊断应点名 P1_A 空底见证');
  await writeFallbackRecord('04-infeasible-assign', '板位候选/单射冲突', r4.conflicts, lastGoodHashBefore);
  assert.equal(sha256(await readFile(lastGoodPath)), lastGoodHashBefore, 'last-good 仍须保持不变');
  say('通过 · 场景4 无完整解释：板位 P1_A 的 8 个空底见证对 K_GRAY/K_RED 均超容差，单射指派不存在；冲突已定位到具体板位见证，last-good 继续保留');

  // ---------- 场景 5：商品像素反解越界前景色（禁止截回） ----------
  const gamutInstance = cloneStageInstance(confirmedFixture.instance);
  const trap = contaminateGamutTrap(gamutInstance);
  const gamutScenario = await runScenario('05-infeasible-gamut', '无解·商品越界色陷阱', gamutInstance);
  const r5 = gamutScenario.result;
  assert.equal(r5.status, 'none', '场景5 不应存在完整解释');
  assert.equal(r5.conflicts.kind, 'jointProduct');
  const region5 = r5.conflicts.productRegions.find(region => region.regionId === 5);
  assert.ok(region5, '应定位到 R5 吊牌商品区域');
  assert.equal(region5.dominantReason, 'foregroundOutOfRange', '主冲突应为前景色越界');
  const sample = region5.failingSamples.find(point => point.x === trap.x && point.y === trap.y);
  assert.ok(sample, '应采集到陷阱像素样例');
  assert.ok(sample.foregroundStar[0] > 1, '解析前景 R 通道应确实越界（约 2.4）');
  assert.equal(gamutScenario.artifacts.transparentDraft, undefined, '无解时不得产出透明稿');
  await writeFallbackRecord('05-infeasible-gamut', '商品区域越界色', r5.conflicts, lastGoodHashBefore);
  assert.equal(sha256(await readFile(lastGoodPath)), lastGoodHashBefore, 'last-good 仍须保持不变');
  say(`通过 · 场景5 无完整解释：R5 吊牌区像素 (${trap.x},${trap.y}) 反解前景 F_R≈${sample.foregroundStar[0].toFixed(2)} 越出 [0,1]，求解器拒绝截回；诊断点名商品区域并保留 last-good`);

  // ---------- 汇总报告 ----------
  const markdown = buildMarkdownReport({ r1, r2, r3, r4, r5, lastGoodHash: lastGoodHashBefore });
  await writeFile(new URL('报告.md', ROOT), markdown, 'utf8');
  say('');
  say('全部双底台场景断言通过；产物写入 out/stage/（报告.md、各场景 report.json、rehearsal.png、透明稿与 fallback.json）。');
  return { root: ROOT.pathname, scenarios: ['01-confirmed', '02-ambiguous', '03-infeasible-gain', '04-infeasible-assign', '05-infeasible-gamut'] };
}

function buildMarkdownReport({ r1, r2, r3, r4, r5, lastGoodHash }) {
  const fmtPair = pair => pair ? `${pair.card1} / ${pair.card2}` : '—';
  const regionTable = r2.regions
    .filter(region => region.slot1Id && region.slot2Id)
    .map(region => `| R${region.id} | ${region.slot1Id} | ${region.slot2Id} | ${region.productPixelCount} | ${region.confirmed ? '已确认' : '待补拍'} | ${fmtPair(region.pair)} | ${region.candidatePairs.map(p => fmtPair(p)).join('；')} |`)
    .join('\n');
  const conflictLines = r5.conflicts.lines.map(line => `- ${line}`).join('\n');
  return `# 双底台多板位解算 · 预演报告

生成时间：${new Date().toISOString()}

## 规则执行口径

- 两张 220×160 对齐照片，各含 4 个互不重叠板位（两图边界错开）、3 块灰阶见证块与每板位 6–10 个空底见证像素。
- 线性化后全图共用一个正增益（照片1 允许 [0.90,1.10]、照片2 允许 [0.88,1.05]）；所有约束按线性单通道绝对误差 ε=${r1.tolerance} 验收。
- 同一色卡在同一照片至多占一个板位；商品像素用其在两图各自所在板位的色卡，联合反解共用 α 与一份合法 F∈[0,1]³；越界不截回。
- 区域色卡对在**所有完整解释**中一致才确认；商品覆盖全部确认才允许下载透明稿；无解时保留 last-good 并给出冲突定位。

## 场景结果

| 场景 | 完整解释数 | 状态 | 商品确认/待补拍 | 透明稿 |
| --- | --- | --- | --- | --- |
| 01 唯一解 | ${r1.explanations.length} | ${r1.status} | ${r1.product.confirmedPixels}/${r1.product.pendingPixels} | 已导出 last-good |
| 02 近色卡歧义 | ${r2.explanations.length} | ${r2.status} | ${r2.product.confirmedPixels}/${r2.product.pendingPixels} | 禁止导出 |
| 03 增益范围矛盾 | 0 | ${r3.status} | 0/0（未进入恢复） | 保留 last-good |
| 04 空底见证冲突 | 0 | ${r4.status} | 0/0 | 保留 last-good |
| 05 越界色陷阱 | 0 | ${r5.status} | 0/0 | 保留 last-good |

## 场景 02 的区域确认明细（歧义预演）

| 区域 | 照片1板位 | 照片2板位 | 商品像素 | 结论 | 一致色卡对 | 全部候选色卡对 |
| --- | --- | --- | --- | --- | --- | --- |
${regionTable}

预演图 \`02-ambiguous/rehearsal.png\` 中：棋盘底上恢复的主体（青色/品红框为两套错开的板位边界）为已确认区；琥珀斜纹为待补拍的 P1_C 相关区域（吊牌与右缘）。

## 无解场景的冲突定位（场景 05 示例）

${conflictLines}

场景 03 定位到灰阶块 GY_D/GY_M/GY_L 要求的增益区间与允许范围 [1.3,1.5] 不交；场景 04 定位到板位 P1_A 的空底见证对全部候选色卡超差且无合法单射。三个无解场景均写入各自 \`fallback.json\`，并校验 \`last-good/transparent-draft.png\` 哈希不变（sha256 ${lastGoodHash.slice(0, 24)}…）。

## 产物清单

- \`01-confirmed/\`：两张来源照片、report.json、rehearsal.png、transparent-draft.png（可下载透明稿）、preview-on-teal.png。
- \`02-ambiguous/\`：report.json、rehearsal.png（含待补拍标记）、confirmed-partial.png（仅已确认区，非交付稿）。
- \`03-infeasible-gain/\`、\`04-infeasible-assign/\`、\`05-infeasible-gamut/\`：report.json（含结构化冲突）与 fallback.json。
- \`last-good/\`：上一次可交付透明稿与报告（无解时继续保留）。

复现：\`npm run stage\` 或 \`npm run demo\`（末尾自动执行本套断言）。
`;
}

const invokedDirectly = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  runStageScenarios().catch(error => {
    console.error('双底台场景演示失败：', error);
    process.exit(1);
  });
}
