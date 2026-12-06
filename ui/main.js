import { parseBackground } from '../domain/background.js';
import { recover } from '../domain/solve.js';
import { samplePair, sampleBackgrounds } from '../domain/sample.js';
import { elements as e } from './elements.js';
import { inputSlot } from './inputs.js';
import { renderResult } from './render-view.js';
import { clearResult, configureProbe } from './result-state.js';
import { showProbe } from './probe-view.js';
import { samplePosition } from './pointer.js';
import { downloadMatte } from './export.js';
import { initGlassMode } from './glass-mode.js';

const images = [null, null];
let result = null;
const notify = message => { e.error.textContent = message; };
function invalidate() {
  result = null;
  clearResult(e);
  notify('');
  e.solve.disabled = images.some(image => !image);
}
function setImage(index, image) {
  images[index] = image;
  invalidate();
}
const setA = inputSlot(e.fileA, e.inputA, e.nameA, image => setImage(0, image), notify);
const setB = inputSlot(e.fileB, e.inputB, e.nameB, image => setImage(1, image), notify);
function updateProbe() {
  if (result) showProbe(e.probe, result, e.x.valueAsNumber, e.y.valueAsNumber);
}
function solve() {
  invalidate();
  try {
    result = recover(images[0], images[1], [e.colorA.value, e.colorB.value].map(parseBackground));
    renderResult(e, result);
    configureProbe(e, result);
    e.export.disabled = false;
    updateProbe();
  } catch (error) { notify(error.message); }
}
function loadSample() {
  const [first, second] = samplePair();
  [e.colorA.value, e.colorB.value] = sampleBackgrounds;
  setA(first, '织带 · 深底');
  setB(second, '织带 · 浅底');
  solve();
}
for (const input of [e.colorA, e.colorB]) input.addEventListener('input', invalidate);
for (const input of [e.mode, e.replacement, e.limit]) input.addEventListener('input', () => { if (result) renderResult(e, result); });
for (const input of [e.x, e.y]) input.addEventListener('input', updateProbe);
for (const canvas of [e.output, e.diagnostic]) canvas.addEventListener('click', event => {
  if (!result) return;
  const point = samplePosition(event, canvas);
  e.x.value = point.x;
  e.y.value = point.y;
  updateProbe();
});
e.solve.addEventListener('click', solve);
e.sample.addEventListener('click', loadSample);
e.export.addEventListener('click', () => { if (result) downloadMatte(result, notify); });

// 模式切换：纯色双底流程保持原有行为；磨纹玻璃模式为独立标定/交件流程。
const tabSolid = document.getElementById('tabSolid');
const tabGlass = document.getElementById('tabGlass');
const solidMode = document.getElementById('solidMode');
const glassMode = document.getElementById('glassMode');
function showMode(mode) {
  const glass = mode === 'glass';
  solidMode.hidden = glass;
  glassMode.hidden = !glass;
  tabSolid.classList.toggle('active', !glass);
  tabGlass.classList.toggle('active', glass);
  tabSolid.setAttribute('aria-selected', String(!glass));
  tabGlass.setAttribute('aria-selected', String(glass));
}
tabSolid.addEventListener('click', () => showMode('solid'));
tabGlass.addEventListener('click', () => showMode('glass'));
initGlassMode();

loadSample();
