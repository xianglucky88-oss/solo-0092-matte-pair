import zlib from 'node:zlib';

// 极简 PNG 编解码器（仅用 Node 内置 zlib），供磨纹玻璃 CLI 与无噪声验收脚本使用。
// 解码覆盖 8 位 RGB/RGBA/灰度/灰度+Alpha、子字节灰度与调色板；
// 编码输出 8 位 RGBA。浏览器端仍走 Canvas，不依赖本模块。

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buffer) {
  let crc = 0xffffffff;
  for (let i = 0; i < buffer.length; i += 1) crc = CRC_TABLE[(crc ^ buffer[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const typeBuffer = Buffer.from(type, 'ascii');
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const crcInput = Buffer.concat([typeBuffer, data]);
  const crcBuffer = Buffer.alloc(4);
  crcBuffer.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([length, typeBuffer, data, crcBuffer]);
}

function paeth(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

/**
 * 解码 PNG 为统一的 RGBA 图像 { width, height, pixels: Uint8Array }。
 */
export function decodePng(input) {
  const buffer = Buffer.isBuffer(input) ? input : Buffer.from(input);
  if (buffer.length < 8 || !buffer.subarray(0, 8).equals(PNG_SIGNATURE)) {
    throw new Error('不是有效的 PNG 文件');
  }
  let offset = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  let interlace = 0;
  const idat = [];
  let palette = null;
  let transparency = null;
  while (offset + 12 <= buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const type = buffer.toString('ascii', offset + 4, offset + 8);
    const data = buffer.subarray(offset + 8, offset + 8 + length);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
      if (data[10] !== 0 || data[11] !== 0) throw new Error('暂不支持的 PNG 压缩/滤波方式');
      interlace = data[12];
    } else if (type === 'PLTE') {
      palette = Buffer.from(data);
    } else if (type === 'tRNS') {
      transparency = Buffer.from(data);
    } else if (type === 'IDAT') {
      idat.push(data);
    } else if (type === 'IEND') {
      break;
    }
    offset += 12 + length;
  }
  if (interlace !== 0) throw new Error('暂不支持隔行扫描 PNG');
  if (!width || !height) throw new Error('PNG 缺少 IHDR');

  const raw = zlib.inflateSync(Buffer.concat(idat));
  const channelsByType = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };
  const channels = channelsByType[colorType];
  if (!channels) throw new Error(`不支持的 PNG 颜色类型 ${colorType}`);
  if (![1, 2, 4, 8, 16].includes(bitDepth)) throw new Error(`不支持的 PNG 位深 ${bitDepth}`);
  if (bitDepth === 16) throw new Error('暂不支持 16 位 PNG，请导出为 8 位');

  const bytesPerRow = Math.ceil((width * channels * bitDepth) / 8);
  const filterByteCount = height;
  if (raw.length < filterByteCount + bytesPerRow * height) {
    throw new Error('PNG 解压数据长度异常');
  }

  const decoded = Buffer.alloc(bytesPerRow * height);
  let src = 0;
  for (let y = 0; y < height; y += 1) {
    const filter = raw[src];
    src += 1;
    const rowStart = y * bytesPerRow;
    const prevStart = (y - 1) * bytesPerRow;
    for (let x = 0; x < bytesPerRow; x += 1) {
      const current = raw[src + x];
      const left = x >= channels ? decoded[rowStart + x - channels] : 0;
      const above = y > 0 ? decoded[prevStart + x] : 0;
      const upperLeft = y > 0 && x >= channels ? decoded[prevStart + x - channels] : 0;
      let value;
      switch (filter) {
        case 0: value = current; break;
        case 1: value = current + left; break;
        case 2: value = current + above; break;
        case 3: value = current + ((left + above) >> 1); break;
        case 4: value = current + paeth(left, above, upperLeft); break;
        default: throw new Error(`不支持的 PNG 滤波器 ${filter}`);
      }
      decoded[rowStart + x] = value & 0xff;
    }
    src += bytesPerRow;
  }

  const rgba = new Uint8Array(width * height * 4);
  const scaleByte = value => Math.round((value * 255) / ((1 << bitDepth) - 1));
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const dst = (y * width + x) * 4;
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 255;
      if (colorType === 2 || colorType === 6) {
        const off = y * bytesPerRow + x * channels;
        if (bitDepth === 8) {
          r = decoded[off];
          g = decoded[off + 1];
          b = decoded[off + 2];
          if (colorType === 6) a = decoded[off + 3];
        }
      } else if (colorType === 0 || colorType === 4) {
        const bitOffset = x * bitDepth;
        const byteIndex = y * bytesPerRow + (bitOffset >> 3);
        const shift = 8 - bitDepth - (bitOffset & 7);
        const sample = (decoded[byteIndex] >> shift) & ((1 << bitDepth) - 1);
        const gray = bitDepth === 8 ? sample : scaleByte(sample);
        r = g = b = gray;
        if (colorType === 4 && bitDepth === 8) a = decoded[y * bytesPerRow + width + x];
      } else if (colorType === 3) {
        const bitOffset = x * bitDepth;
        const byteIndex = y * bytesPerRow + (bitOffset >> 3);
        const shift = 8 - bitDepth - (bitOffset & 7);
        const index = (decoded[byteIndex] >> shift) & ((1 << bitDepth) - 1);
        if (!palette || index * 3 + 2 >= palette.length) throw new Error('PNG 调色板索引越界');
        r = palette[index * 3];
        g = palette[index * 3 + 1];
        b = palette[index * 3 + 2];
        if (transparency && index * 2 + 1 < transparency.length) {
          a = transparency[index * 2 + 1];
        }
      }
      rgba[dst] = r;
      rgba[dst + 1] = g;
      rgba[dst + 2] = b;
      rgba[dst + 3] = a;
    }
  }
  return { width, height, pixels: rgba };
}

/** 把 RGBA 图像编码为 8 位 RGBA PNG（filter 0 + zlib）。 */
export function encodePngRgba(width, height, rgba) {
  if (rgba.length !== width * height * 4) throw new Error('RGBA 数据长度与尺寸不匹配');
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y += 1) {
    raw[y * (stride + 1)] = 0;
    Buffer.from(rgba.subarray(y * stride, (y + 1) * stride)).copy(raw, y * (stride + 1) + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // color type RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  const compressed = zlib.deflateSync(raw, { level: 6 });
  return Buffer.concat([
    PNG_SIGNATURE,
    chunk('IHDR', ihdr),
    chunk('IDAT', compressed),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}
