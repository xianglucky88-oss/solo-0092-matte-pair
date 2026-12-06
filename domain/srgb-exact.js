import { Fraction, frac, ZERO, ONE } from './fraction.js';

// 工作台 sRGB 编码：linear <= 0.0031308 走 12.92*linear，否则 1.055*linear^(1/2.4)-0.055。
// 所有判断与舍入在精确线性分数上完成，最后才转成 0–255 整数。
const LINEAR_CUTOFF = frac(31308, 10_000_000);

function clamp01(value) {
  if (value.compare(ZERO) <= 0) return ZERO;
  if (value.compare(ONE) >= 0) return ONE;
  return value;
}

// 2.4 = 12/5，幂指数 1/2.4 = 5/12。分数底数转浮点做幂，再以分数阈值完成四舍五入。
function encodeChannel(value) {
  const v = clamp01(value);
  let encoded;
  if (v.compare(LINEAR_CUTOFF) <= 0) {
    encoded = frac(1292, 100).mul(v);
  } else {
    const powered = Math.pow(v.toNumber(), 5 / 12);
    encoded = Fraction.of(powered).mul(frac(1055, 1000)).sub(frac(55, 1000));
  }
  const scaled = encoded.mul(frac(255));
  return roundFractionToInteger(scaled);
}

// 精确四舍五入到最近整数（半数远离零），并夹到 0–255。
function roundFractionToInteger(value) {
  const doubled = value.mul(frac(2));
  const floor = floorFraction(value);
  const remainder = value.sub(floor);
  if (remainder.compare(frac(1, 2)) >= 0) {
    const rounded = floor.add(1n);
    return clampByte(rounded);
  }
  return clampByte(floor);
}

function floorFraction(value) {
  if (value.n < 0n) {
    const positive = new Fraction(-value.n, value.d);
    const q = positive.n / positive.d;
    return new Fraction(-(positive.n % positive.d === 0n ? q : q + 1n));
  }
  return new Fraction(value.n / value.d);
}

function clampByte(value) {
  if (value.compare(ZERO) < 0) return 0;
  if (value.compare(frac(255)) > 0) return 255;
  return Number(value.n / value.d);
}

export function encodeFractionColor(color) {
  return {
    rgb: color.slice(0, 3).map(encodeChannel),
    alpha: encodeChannel(color[3] ?? ONE),
  };
}

// 8 位 sRGB 字节转精确线性值：工作台使用线性 LUT，这里给出同一公式的精确分数版本。
export function decodeByteToLinear(byte) {
  const c = frac(byte, 255);
  const cutoff = frac(4045, 100_000); // 0.04045
  if (c.compare(cutoff) <= 0) return c.div(frac(1292, 100));
  const base = c.add(frac(55, 1000)).div(frac(1055, 1000));
  // 2.4 = 12/5
  return Fraction.of(Math.pow(base.toNumber(), 2.4));
}
