import { encode8 } from './srgb.js';
import {
  GLASS_DIRECTIONS,
  NO_DIRECTION,
  asLinearImage,
  describeRegion,
} from './glass-model.js';

// 可重新打开的磨纹玻璃交件：
// 单个 .glass.json 文件，内含尺寸、标定区、黑底玻璃照线性值，
// 以及每个像素恢复出的实际取样方向（最多两个）与共用比例。
// 重新打开后可在任意同尺寸新底图上按恢复计划成像；区外原样显示新底图。

export const GLASS_JOB_FORMAT = 'matte-pair-glass-job';
export const GLASS_JOB_VERSION = 1;

function bytesToBase64(bytes) {
  if (typeof btoa === 'function') {
    let binary = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
    }
    return btoa(binary);
  }
  return Buffer.from(bytes).toString('base64');
}

function base64ToBytes(base64) {
  if (typeof atob === 'function') {
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    return bytes;
  }
  return new Uint8Array(Buffer.from(base64, 'base64'));
}

function encodeTypedArray(array, dtype) {
  const bytes = new Uint8Array(array.buffer, array.byteOffset, array.byteLength);
  return { dtype, b64: bytesToBase64(bytes) };
}

function decodeTypedArray(field) {
  const bytes = base64ToBytes(field.b64);
  if (field.dtype === 'uint8') return new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.length);
  if (field.dtype === 'float32') {
    // base64 解出的字节可能不是 4 字节对齐，复制到新的 ArrayBuffer。
    const copy = new Uint8Array(bytes.length);
    copy.set(bytes);
    return new Float32Array(copy.buffer);
  }
  throw new Error(`不支持的交件数据类型：${field.dtype}`);
}

/**
 * 由标定结果（必须 ok）构造交件对象。
 * @param {Object} calibration calibrateGlass 的返回值
 * @param {Object} [meta] 附加元信息（如原始文件名、备注）
 */
export function createGlassJob(calibration, meta = {}) {
  if (!calibration.ok) {
    throw new Error('标定区仍有像素无法唯一确定，不能生成玻璃交件；请先查看标定报告');
  }
  const { width, height } = calibration;
  return {
    format: GLASS_JOB_FORMAT,
    jobVersion: GLASS_JOB_VERSION,
    createdAt: meta.createdAt || new Date().toISOString(),
    width,
    height,
    groupCount: calibration.groupCount,
    region: describeRegion(calibration.region),
    meta,
    black: Float32Array.from(calibration.black.data),
    dirs: calibration.plan.dirs instanceof Uint8Array
      ? calibration.plan.dirs.slice()
      : Uint8Array.from(calibration.plan.dirs),
    weights: Float32Array.from(calibration.plan.weights),
    stats: {
      regionPixels: calibration.counts.total,
      uniquePixels: calibration.counts.unique,
      maxResidual: calibration.maxResidual,
    },
  };
}

/** 序列化为可重新打开的 JSON 文本（二进制数组以 base64 内嵌）。 */
export function serializeGlassJob(job) {
  if (job.format !== GLASS_JOB_FORMAT) throw new Error('不是磨纹玻璃交件');
  const envelope = {
    format: job.format,
    jobVersion: job.jobVersion || GLASS_JOB_VERSION,
    createdAt: job.createdAt,
    width: job.width,
    height: job.height,
    groupCount: job.groupCount,
    region: job.region,
    meta: job.meta || {},
    stats: job.stats || {},
    blackLinear: encodeTypedArray(job.black, 'float32'),
    planDirs: encodeTypedArray(job.dirs, 'uint8'),
    planWeights: encodeTypedArray(job.weights, 'float32'),
  };
  return JSON.stringify(envelope, null, 2);
}

/** 解析 serializeGlassJob 产出的 JSON 文本，恢复带类型数组的交件。 */
export function parseGlassJob(text) {
  const envelope = typeof text === 'string' ? JSON.parse(text) : text;
  if (!envelope || envelope.format !== GLASS_JOB_FORMAT) {
    throw new Error('文件不是有效的磨纹玻璃交件（format 不匹配）');
  }
  if (envelope.jobVersion !== GLASS_JOB_VERSION) {
    throw new Error(`不支持的玻璃交件版本：${envelope.jobVersion}`);
  }
  const black = decodeTypedArray(envelope.blackLinear);
  const dirs = decodeTypedArray(envelope.planDirs);
  const weights = decodeTypedArray(envelope.planWeights);
  const expectedPixels = envelope.width * envelope.height;
  if (black.length !== expectedPixels * 3) throw new Error('交件黑底玻璃照数据长度不匹配');
  if (dirs.length !== expectedPixels * 2) throw new Error('交件取样方向数据长度不匹配');
  if (weights.length !== expectedPixels * 2) throw new Error('交件比例数据长度不匹配');
  return {
    format: envelope.format,
    jobVersion: envelope.jobVersion,
    createdAt: envelope.createdAt,
    width: envelope.width,
    height: envelope.height,
    groupCount: envelope.groupCount,
    region: envelope.region,
    meta: envelope.meta || {},
    stats: envelope.stats || {},
    black,
    dirs,
    weights,
  };
}

/**
 * 按交件在任意同尺寸新底图上预演，返回线性 RGB 图像。
 * 区内按恢复出的实际取样位置与比例成像（A + 两处贡献）；
 * 区外（以及没有计划的像素）照原样显示新底图。
 */
export function renderGlassPreview(job, newBase) {
  const base = asLinearImage(newBase, '新底图');
  if (base.width !== job.width || base.height !== job.height) {
    throw new Error(`新底图尺寸 ${base.width}×${base.height} 与玻璃交件 ${job.width}×${job.height} 不一致`);
  }
  const { width, height } = job;
  const out = Float64Array.from(base.data); // 区外原样
  const pixelCount = width * height;
  for (let i = 0; i < pixelCount; i += 1) {
    const slot0 = job.dirs[i * 2];
    if (slot0 === NO_DIRECTION) continue; // 区外：保留新底图
    const x = i % width;
    const y = (i / width) | 0;
    const o = i * 3;
    let r = job.black[o];
    let g = job.black[o + 1];
    let b = job.black[o + 2];
    for (let slot = 0; slot < 2; slot += 1) {
      const code = job.dirs[i * 2 + slot];
      if (code === NO_DIRECTION) continue;
      const w = job.weights[i * 2 + slot];
      if (w === 0) continue;
      const dir = GLASS_DIRECTIONS[code];
      const nx = x + dir.dx;
      const ny = y + dir.dy;
      const bo = (ny * width + nx) * 3;
      r += w * base.data[bo];
      g += w * base.data[bo + 1];
      b += w * base.data[bo + 2];
    }
    out[o] = r;
    out[o + 1] = g;
    out[o + 2] = b;
  }
  return { width, height, data: out };
}

/** 预演并直接编码为 sRGB 字节 RGBA（供 Canvas / PNG 写出）。 */
export function renderGlassPreviewRgba(job, newBase) {
  const linear = renderGlassPreview(job, newBase);
  const rgba = new Uint8ClampedArray(linear.width * linear.height * 4);
  for (let i = 0; i < linear.width * linear.height; i += 1) {
    const o = i * 3;
    const p = i * 4;
    rgba[p] = encode8(linear.data[o]);
    rgba[p + 1] = encode8(linear.data[o + 1]);
    rgba[p + 2] = encode8(linear.data[o + 2]);
    rgba[p + 3] = 255;
  }
  return rgba;
}

/** 用交件重新渲染各标定组并与带玻璃原图比对，返回每组最大通道残差。 */
export function verifyJobAgainstSets(job, sets) {
  return sets.map((pair, k) => {
    const rendered = renderGlassPreview(job, pair.base);
    const glass = asLinearImage(pair.glass, `第${k + 1}组带玻璃图`);
    let max = 0;
    let sumSq = 0;
    for (let i = 0; i < rendered.data.length; i += 1) {
      const e = rendered.data[i] - glass.data[i];
      max = Math.max(max, Math.abs(e));
      sumSq += e * e;
    }
    return { group: k + 1, maxResidual: max, rms: Math.sqrt(sumSq / rendered.data.length) };
  });
}

/** 交件内实际使用的方向/比例统计，供 inspect 与界面展示。 */
export function jobPlanSummary(job) {
  const usage = GLASS_DIRECTIONS.map(() => ({ pixels: 0, totalWeight: 0, maxWeight: 0 }));
  let plannedPixels = 0;
  let doublePixels = 0;
  for (let i = 0; i < job.width * job.height; i += 1) {
    const d0 = job.dirs[i * 2];
    if (d0 === NO_DIRECTION) continue;
    plannedPixels += 1;
    const d1 = job.dirs[i * 2 + 1];
    if (d1 !== NO_DIRECTION) doublePixels += 1;
    for (let slot = 0; slot < 2; slot += 1) {
      const code = job.dirs[i * 2 + slot];
      if (code === NO_DIRECTION) continue;
      const w = job.weights[i * 2 + slot];
      usage[code].pixels += 1;
      usage[code].totalWeight += w;
      usage[code].maxWeight = Math.max(usage[code].maxWeight, w);
    }
  }
  return { plannedPixels, doublePixels, directions: usage.map((u, code) => ({ code, name: GLASS_DIRECTIONS[code].name, ...u })) };
}
