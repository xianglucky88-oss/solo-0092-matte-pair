// 无依赖 PNG 编码：手写 CRC32、Adler32 与 zlib 存储块（BTYPE=00）。
// 输入为 8 位 RGBA 字节，输出可直接保存为 .png 的 Uint8Array。
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function adler32(bytes) {
  let a = 1;
  let b = 0;
  for (const byte of bytes) {
    a = (a + byte) % 65521;
    b = (b + a) % 65521;
  }
  return ((b << 16) | a) >>> 0;
}

function u32(value) {
  return Uint8Array.from([(value >>> 24) & 255, (value >>> 16) & 255, (value >>> 8) & 255, value & 255]);
}

function chunk(type, data) {
  const typeBytes = new TextEncoder().encode(type);
  const body = new Uint8Array(typeBytes.length + data.length);
  body.set(typeBytes);
  body.set(data, typeBytes.length);
  const checksum = u32(crc32(body));
  const output = new Uint8Array(4 + body.length + 4);
  output.set(u32(data.length), 0);
  output.set(body, 4);
  output.set(checksum, 4 + body.length);
  return output;
}

function zlibStore(raw) {
  // zlib 头 0x78 0x01，随后每块 <= 65535 字节的存储块，最后空块标记结束。
  const blocks = [];
  let total = 2;
  for (let offset = 0; offset < raw.length || offset === 0; offset += 65535) {
    const slice = raw.subarray(offset, Math.min(offset + 65535, raw.length));
    const last = offset + 65535 >= raw.length ? 1 : 0;
    const length = slice.length;
    const header = new Uint8Array(5);
    header[0] = last;
    header[1] = length & 255;
    header[2] = (length >> 8) & 255;
    header[3] = ~header[1] & 255;
    header[4] = ~header[2] & 255;
    blocks.push(header, slice);
    total += 5 + slice.length;
    if (last) break;
  }
  const checksum = u32(adler32(raw));
  const output = new Uint8Array(total + 4);
  output.set([0x78, 0x01], 0);
  let position = 2;
  for (const part of blocks) {
    output.set(part, position);
    position += part.length;
  }
  output.set(checksum, position);
  return output;
}

export function encodePng(width, height, rgba) {
  if (rgba.length !== width * height * 4) throw new Error('PNG 像素数据长度与尺寸不匹配');
  const stride = width * 4;
  const raw = new Uint8Array((stride + 1) * height);
  for (let y = 0; y < height; y += 1) {
    raw[y * (stride + 1)] = 0; // 每行过滤器：None
    raw.set(rgba.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1);
  }
  const ihdr = new Uint8Array(13);
  const view = new DataView(ihdr.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  ihdr[8] = 8;  // 位深
  ihdr[9] = 6;  // 彩色类型 RGBA
  ihdr[10] = 0; // 压缩方法
  ihdr[11] = 0; // 过滤方法
  ihdr[12] = 0; // 无隔行
  const signature = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const parts = [signature, chunk('IHDR', ihdr), chunk('IDAT', zlibStore(raw)), chunk('IEND', new Uint8Array(0))];
  const length = parts.reduce((sum, part) => sum + part.length, 0);
  const output = new Uint8Array(length);
  let position = 0;
  for (const part of parts) {
    output.set(part, position);
    position += part.length;
  }
  return output;
}
