// 精确线性分数：bigint 分子/分母，分母恒正，零归一成 0n/1n。
function gcd(a, b) {
  let x = a < 0n ? -a : a;
  let y = b < 0n ? -b : b;
  while (y !== 0n) [x, y] = [y, x % y];
  return x || 1n;
}

export class Fraction {
  constructor(numerator, denominator = 1n) {
    let n = BigInt(numerator);
    let d = BigInt(denominator);
    if (d === 0n) throw new Error('分数分母不能为零');
    if (d < 0n) {
      n = -n;
      d = -d;
    }
    if (n === 0n) d = 1n;
    else {
      const g = gcd(n, d);
      n /= g;
      d /= g;
    }
    this.n = n;
    this.d = d;
  }

  static of(value) {
    if (value instanceof Fraction) return value;
    if (typeof value === 'bigint') return new Fraction(value);
    if (typeof value === 'number') return Number.isInteger(value)
      ? new Fraction(BigInt(value))
      : fromDecimal(String(value));
    if (typeof value === 'string') return parse(value);
    if (Array.isArray(value)) return new Fraction(BigInt(value[0]), BigInt(value[1]));
    throw new Error(`无法解释为线性分数：${String(value)}`);
  }

  add(other) {
    const o = Fraction.of(other);
    return new Fraction(this.n * o.d + o.n * this.d, this.d * o.d);
  }

  sub(other) {
    const o = Fraction.of(other);
    return new Fraction(this.n * o.d - o.n * this.d, this.d * o.d);
  }

  mul(other) {
    const o = Fraction.of(other);
    return new Fraction(this.n * o.n, this.d * o.d);
  }

  div(other) {
    const o = Fraction.of(other);
    return new Fraction(this.n * o.d, this.d * o.n);
  }

  neg() {
    return new Fraction(-this.n, this.d);
  }

  abs() {
    return this.n < 0n ? this.neg() : this;
  }

  inverse() {
    return new Fraction(this.d, this.n);
  }

  compare(other) {
    const o = Fraction.of(other);
    const left = this.n * o.d;
    const right = o.n * this.d;
    return left === right ? 0 : left < right ? -1 : 1;
  }

  equals(other) {
    return this.compare(other) === 0;
  }

  isZero() {
    return this.n === 0n;
  }

  isNegative() {
    return this.n < 0n;
  }

  isInteger() {
    return this.d === 1n;
  }

  toNumber() {
    return Number(this.n) / Number(this.d);
  }

  toString() {
    return this.d === 1n ? `${this.n}` : `${this.n}/${this.d}`;
  }
}

export function frac(numerator, denominator) {
  return denominator === undefined ? Fraction.of(numerator) : new Fraction(BigInt(numerator), BigInt(denominator));
}

export const ZERO = new Fraction(0n);
export const ONE = new Fraction(1n);

export function parse(text) {
  const s = String(text).trim();
  const slash = s.indexOf('/');
  if (slash >= 0) return new Fraction(BigInt(s.slice(0, slash)), BigInt(s.slice(slash + 1)));
  return fromDecimal(s);
}

export function fromDecimal(text) {
  const s = String(text).trim();
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(s)) throw new Error(`无法解释为线性分数：${text}`);
  const sign = s.startsWith('-') ? -1n : 1n;
  const body = s.replace(/^[+-]/, '');
  const [mantissa, exponentText] = body.split(/[eE]/);
  const exponent = exponentText === undefined ? 0 : Number.parseInt(exponentText, 10);
  const [whole, fractionPart = ''] = mantissa.split('.');
  const digits = `${whole}${fractionPart}`;
  const numerator = (digits === '' ? 0n : BigInt(digits)) * sign;
  const denominator = 10n ** BigInt(fractionPart.length - exponent);
  return new Fraction(numerator, denominator);
}

export function minFraction(values) {
  return values.reduce((best, value) => (value.compare(best) < 0 ? value : best));
}

export function maxFraction(values) {
  return values.reduce((best, value) => (value.compare(best) > 0 ? value : best));
}

export function sumFraction(values) {
  return values.reduce((total, value) => total.add(value), ZERO);
}
