import { parseBackground } from '../domain/background.js';
import { filmSampleBackgrounds, filmSamples } from '../domain/film-sample.js';
import { solveFilm } from '../domain/film-solve.js';
import { normalVersion } from '../domain/normal-version.js';
import { elements as e } from './elements.js';
import { paint } from './canvas-view.js';
import { importImage } from './image-import.js';
import { hex, normalPreview, filmPreview } from './film-view.js';

const notify = message => { e.filmStatus.textContent = message; };
const notifyNormal = message => { e.filmNormal.textContent = message; };
const captureRows = [];
const verificationRows = [];
const posterRows = [];
let filmResult = null;
let normal = null;

function makeRow(rows, kind) {
  const block = document.createElement('div');
  block.className = 'film-row';
  const file = document.createElement('input');
  file.type = 'file';
  file.accept = 'image/png,image/jpeg,image/webp';
  const color = document.createElement('input');
  color.type = 'color';
  color.value = '#888888';
  const name = document.createElement('p');
  name.textContent = '未选择文件';
  const canvas = document.createElement('canvas');
  const remove = document.createElement('button');
  remove.type = 'button';
  remove.textContent = '移除';
  block.append(file, color, canvas, remove, name);
  const record = { hash: color.value, image: null };
  const row = { block, record };
  color.addEventListener('input', () => {
    record.hash = color.value;
    invalidate();
  });
  file.addEventListener('change', async () => {
    const selected = file.files[0];
    if (!selected) return;
    file.value = '';
    name.textContent = `读取 ${selected.name}…`;
    record.image = null;
    invalidate();
    try {
      const image = await importImage(selected);
      record.image = image;
      name.textContent = selected.name;
      paint(canvas, image);
    } catch (error) {
      name.textContent = '导入失败';
      record.image = null;
      canvas.width = 0;
      notify(error.message);
    }
    invalidate();
  });
  remove.addEventListener('click', () => {
    const index = rows.indexOf(row);
    if (index >= 0) rows.splice(index, 1);
    block.remove();
    invalidate();
  });
  rows.push(row);
  (kind === 'capture' ? e.captureRows : e.verificationRows).append(block);
  return row;
}

function setRow(row, hash, image, label) {
  row.record.hash = hash;
  row.record.image = image;
  const color = row.block.querySelector('input[type=color]');
  color.value = hash;
  const name = row.block.querySelector('p');
  name.textContent = label;
  const canvas = row.block.querySelector('canvas');
  if (image) paint(canvas, image);
}

function makePosterRow(hash) {
  const block = document.createElement('div');
  block.className = 'film-row';
  const color = document.createElement('input');
  color.type = 'color';
  color.value = hash;
  const label = document.createElement('span');
  label.textContent = hash;
  const remove = document.createElement('button');
  remove.type = 'button';
  remove.textContent = '移除';
  block.append(color, label, remove);
  const row = { block, color };
  color.addEventListener('input', () => {
    label.textContent = color.value;
    invalidate();
  });
  remove.addEventListener('click', () => {
    const index = posterRows.indexOf(row);
    if (index >= 0) posterRows.splice(index, 1);
    block.remove();
    invalidate();
  });
  posterRows.push(row);
  e.posterRows.append(block);
  return row;
}

function collect(rows) {
  return rows.map(row => {
    if (!row.record.image) throw new Error('请为每张照片选择文件');
    return { background: parseBackground(row.record.hash), image: row.record.image };
  });
}

function tolerance(input, label) {
  const value = Number(input.value);
  if (!Number.isFinite(value) || value < 0 || value > 1) throw new Error(`${label}须为 0–1 之间的线性单通道绝对差`);
  return value;
}

function buildModel() {
  if (captureRows.length < 2) throw new Error('至少需要两张采集照片');
  if (verificationRows.length < 1) throw new Error('至少留一张不同底色的留验照片');
  if (posterRows.length < 1) throw new Error('至少填写一个海报底色');
  return {
    captures: collect(captureRows),
    verifications: collect(verificationRows),
    posters: posterRows.map(row => parseBackground(row.color.value)),
    captureTolerance: tolerance(e.captureTolerance, '采集允许误差'),
    deliveryTolerance: tolerance(e.deliveryTolerance, '交件容差'),
  };
}

function invalidate() {
  filmResult = null;
  normal = null;
  e.filmPreviews.textContent = '';
  e.normalExport.disabled = true;
  notify('');
  notifyNormal('');
}

function posterPreview(result, background) {
  return { width: result.width, height: result.height, pixels: filmPreview(result, background) };
}

function cellFor(background) {
  const cell = document.createElement('div');
  cell.className = 'film-cell';
  const canvas = document.createElement('canvas');
  paint(canvas, posterPreview(filmResult, background));
  const title = document.createElement('p');
  title.textContent = `海报底色 ${hex(background)} · 彩膜版本`;
  cell.append(canvas, title);
  e.filmPreviews.append(cell);
  return cell;
}

function renderNormal(version) {
  normal = version;
  if (!version.exists) {
    e.normalExport.disabled = true;
    notifyNormal(`普通透明 PNG 不存在：${version.failed.toLocaleString()} 个像素无法用同一透明度在三通道上与获准彩膜版本相符。明确只批准彩膜版本；更换底色请用同一份彩膜交件的预演图。`);
    return;
  }
  e.normalExport.disabled = false;
  notifyNormal(`普通透明 PNG 已通过全部海报底色的合成复核，最大线性偏差 ${version.worst.toFixed(4)}，未超过交件容差。`);
  filmResult.posterBackgrounds.forEach((background, index) => {
    const cell = e.filmPreviews.children[index];
    const canvas = document.createElement('canvas');
    paint(canvas, { width: version.width, height: version.height, pixels: normalPreview(version, background) });
    const title = document.createElement('p');
    title.textContent = `海报底色 ${hex(background)} · 普通透明版本`;
    if (cell) cell.append(canvas, title);
    else e.filmPreviews.append(cellOf(canvas, title));
  });
}

function cellOf(canvas, title) {
  const cell = document.createElement('div');
  cell.className = 'film-cell';
  cell.append(canvas, title);
  return cell;
}

function run() {
  invalidate();
  try {
    const result = solveFilm(buildModel());
    filmResult = result;
    notify(result.message);
    if (result.status !== 'approved') return;
    for (const background of result.posterBackgrounds) cellFor(background);
    renderNormal(normalVersion(result, result.posterBackgrounds));
  } catch (error) {
    notify(error.message);
  }
}

e.addCapture.addEventListener('click', () => makeRow(captureRows, 'capture'));
e.addVerification.addEventListener('click', () => makeRow(verificationRows, 'verification'));
e.addPoster.addEventListener('click', () => makePosterRow('#888888'));
e.solveFilm.addEventListener('click', run);
for (const input of [e.captureTolerance, e.deliveryTolerance]) input.addEventListener('input', invalidate);

e.normalExport.addEventListener('click', () => {
  if (!normal || !normal.exists) return;
  const canvas = document.createElement('canvas');
  canvas.width = normal.width;
  canvas.height = normal.height;
  canvas.getContext('2d').putImageData(new ImageData(normal.rgba, normal.width, normal.height), 0, 0);
  canvas.toBlob(blob => {
    if (!blob) {
      notifyNormal('PNG 编码失败');
      return;
    }
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = 'film-normal.png';
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
});

function loadFilmSample() {
  for (const row of [...captureRows, ...verificationRows, ...posterRows]) row.block.remove();
  captureRows.length = 0;
  verificationRows.length = 0;
  posterRows.length = 0;
  const sample = filmSamples();
  sample.captures.forEach((entry, index) => {
    makeRow(captureRows, 'capture');
    const row = captureRows[captureRows.length - 1];
    setRow(row, filmSampleBackgrounds.captures[index], entry.image, `采集 ${index + 1}`);
  });
  sample.verifications.forEach((entry, index) => {
    makeRow(verificationRows, 'verification');
    const row = verificationRows[verificationRows.length - 1];
    setRow(row, filmSampleBackgrounds.verifications[index], entry.image, `留验 ${index + 1}`);
  });
  for (const hash of filmSampleBackgrounds.posters) makePosterRow(hash);
  e.captureTolerance.value = sample.captureTolerance;
  e.deliveryTolerance.value = sample.deliveryTolerance;
  run();
}

loadFilmSample();
