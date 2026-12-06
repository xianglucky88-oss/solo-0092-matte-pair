import { validateSize } from './bounds.js';
import { readLinear } from './decode.js';
import { clipAll, extent, mean, startPolygon, triangleConstraints } from './polygon.js';

const BACKGROUND_EPSILON = 1e-9;

function checkImage(image, width, height) {
  if (!image) throw new Error('照片尚未读取完成');
  if (image.width !== width || image.height !== height) throw new Error('采集照片与留验照片须尺寸一致并按像素对齐');
  if (image.pixels.length !== width * height * 4) throw new Error('图像数据长度与尺寸不匹配');
  for (let i = 3; i < image.pixels.length; i += 4) if (image.pixels[i] !== 255) throw new Error('彩膜照片须为叠在已知底色上的不透明图像');
}

function checkBackground(background, label = '底色') {
  if (!Array.isArray(background) || background.length !== 3) throw new Error(`${label}须为线性颜色空间中的三个通道值`);
  for (const value of background) if (!Number.isFinite(value) || value < 0 || value > 1) throw new Error(`${label}须为线性颜色空间中的三个通道值`);
}

function sameBackground(first, second) {
  return first.every((value, index) => Math.abs(value - second[index]) <= BACKGROUND_EPSILON);
}

function checkTolerance(value, label) {
  if (!Number.isFinite(value) || value < 0 || value > 1) throw new Error(`${label}须为 0–1 之间的线性单通道绝对差`);
}

export function validateFilmInput(model) {
  if (!model) throw new Error('缺少彩膜交件数据');
  if (!model.captures || model.captures.length < 2) throw new Error('至少需要两张带底色的采集照片');
  if (!model.verifications || model.verifications.length < 1) throw new Error('至少留一张不同底色的照片作独立复核');
  if (!model.posters || model.posters.length < 1) throw new Error('至少填写一个海报底色供换底预演');
  checkTolerance(model.captureTolerance, '采集允许误差');
  checkTolerance(model.deliveryTolerance, '交件容差');
  const first = model.captures[0].image;
  if (!first) throw new Error('采集照片尚未读取完成');
  for (const entry of [...model.captures, ...model.verifications]) {
    checkImage(entry.image, first.width, first.height);
    checkBackground(entry.background, '照片底色');
  }
  validateSize(first.width, first.height);
  for (let i = 0; i < model.captures.length; i += 1) {
    for (let j = i + 1; j < model.captures.length; j += 1) {
      if (sameBackground(model.captures[i].background, model.captures[j].background)) throw new Error('采集照片的底色须互不相同');
    }
  }
  for (const entry of model.verifications) {
    if (model.captures.some(capture => sameBackground(entry.background, capture.background))) throw new Error('留验照片须使用与全部采集照片都不同的底色');
  }
  for (const background of model.posters) checkBackground(background, '海报底色');
  return first.width * first.height;
}

function linearChannels(image) {
  const values = [new Float32Array(image.width * image.height), new Float32Array(image.width * image.height), new Float32Array(image.width * image.height)];
  for (let i = 0; i < image.width * image.height; i += 1) {
    const linear = readLinear(image, i * 4);
    values[0][i] = linear[0];
    values[1][i] = linear[1];
    values[2][i] = linear[2];
  }
  return values;
}

function series(images) {
  return images.map(entry => ({ background: entry.background, channels: linearChannels(entry.image) }));
}

function observed(item, channel, index) {
  return item.channels[channel][index];
}

function band(background, value, tolerance) {
  return [[background, 1, value + tolerance], [-background, -1, tolerance - value]];
}

function captureRegion(observations, channel, index, tolerance) {
  const constraints = triangleConstraints.slice();
  for (const item of observations) {
    const value = observed(item, channel, index);
    constraints.push(...band(item.background[channel], value, tolerance));
  }
  return clipAll(startPolygon(), constraints);
}

function verificationRegion(region, observations, channel, index, tolerance) {
  const constraints = [];
  for (const item of observations) {
    const value = observed(item, channel, index);
    constraints.push(...band(item.background[channel], value, tolerance));
  }
  return clipAll(region, constraints);
}

function deliveryWindows(region, posters, tolerance, channel) {
  const windows = [];
  for (const poster of posters) {
    const { min, max } = extent(region, poster[channel], 1);
    if (max - min > 2 * tolerance + 1e-12) return null;
    windows.push([poster[channel], 1, min + tolerance]);
    windows.push([-poster[channel], -1, tolerance - max]);
  }
  return windows;
}

function channelDecision(observations, verifications, posters, captureTolerance, deliveryTolerance, channel, index) {
  const region = captureRegion(observations, channel, index, captureTolerance);
  if (region.length === 0) return { status: 'capture' };
  const qualified = verificationRegion(region, verifications, channel, index, deliveryTolerance);
  if (qualified.length === 0) return { status: 'verification' };
  const windows = deliveryWindows(region, posters, deliveryTolerance, channel);
  if (!windows) return { status: 'delivery' };
  const delivery = clipAll(qualified, windows);
  if (delivery.length === 0) return { status: 'delivery' };
  const point = mean(delivery);
  return { status: 'approved', transmission: point[0], color: point[1] };
}

const RANK = { approved: 0, delivery: 1, verification: 2, capture: 3 };

const MESSAGES = {
  approved: '彩膜交件已批准：可用同一份交件在海报底色上重新换底预演。',
  capture: '采集照片无法支持任何合格解释，请复拍。',
  verification: '没有任何合格解释能同时满足全部留验照片，请复拍。',
  delivery: '有解释能同时通过留验但仍无法满足交件条件，请补更多底色。',
};

export function solveFilm(model) {
  const count = validateFilmInput(model);
  const captures = series(model.captures);
  const verifications = series(model.verifications);
  const transmission = new Float32Array(count * 3);
  const color = new Float32Array(count * 3);
  const counts = { approved: 0, capture: 0, verification: 0, delivery: 0 };
  for (let index = 0; index < count; index += 1) {
    let status = 'approved';
    for (let channel = 0; channel < 3; channel += 1) {
      const decision = channelDecision(captures, verifications, model.posters, model.captureTolerance, model.deliveryTolerance, channel, index);
      if (RANK[decision.status] > RANK[status]) status = decision.status;
      if (decision.status === 'approved') {
        transmission[index * 3 + channel] = decision.transmission;
        color[index * 3 + channel] = decision.color;
      }
    }
    counts[status] += 1;
  }
  const status = counts.capture > 0 || counts.verification > 0 ? 'reshoot'
    : counts.delivery > 0 ? 'more-backgrounds' : 'approved';
  const message = status === 'approved' ? MESSAGES.approved
    : counts.capture > 0 ? `${MESSAGES.capture}（${counts.capture.toLocaleString()} 个像素无合格解释）`
      : counts.verification > 0 ? `${MESSAGES.verification}（${counts.verification.toLocaleString()} 个像素留验不符）`
        : `${MESSAGES.delivery}（${counts.delivery.toLocaleString()} 个像素交件条件不足）`;
  return {
    width: model.captures[0].image.width,
    height: model.captures[0].image.height,
    count,
    transmission,
    color,
    posterBackgrounds: model.posters,
    captureBackgrounds: model.captures.map(entry => entry.background),
    verificationBackgrounds: model.verifications.map(entry => entry.background),
    captureTolerance: model.captureTolerance,
    deliveryTolerance: model.deliveryTolerance,
    counts,
    status,
    message,
  };
}

export function filmComposite(result, index, background) {
  return [0, 1, 2].map(channel => background[channel] * result.transmission[index * 3 + channel] + result.color[index * 3 + channel]);
}

export function filmPixel(result, index) {
  return {
    x: index % result.width,
    y: Math.floor(index / result.width),
    transmission: Array.from(result.transmission.subarray(index * 3, index * 3 + 3)),
    color: Array.from(result.color.subarray(index * 3, index * 3 + 3)),
  };
}
