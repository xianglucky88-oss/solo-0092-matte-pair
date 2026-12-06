import { Fraction, ZERO, ONE } from './fraction.js';
import { normalizeShutter, SolverError } from './matting-chain.js';
import { RationalLP } from './rational-lp.js';

// 新底数据：
//   plates: 每个快门条目一张底（共用同一对象即可）。
//   backdropAt(x,y,channel) 缺测返回 null；hasRecord(x,y) 表示该成片坐标是否实际有记录。
export function renderNewShutter(matting, { newShutter, plates, outputRect }) {
  const shutter = normalizeShutter(newShutter, '新快门', 8);
  if (shutter.length !== plates.length) throw new SolverError('新快门条目数与新底数量不一致');
  const missing = [];
  const pixels = [];
  const ambiguous = [];

  for (let y = outputRect.y; y < outputRect.y + outputRect.height; y += 1) {
    for (let x = outputRect.x; x < outputRect.x + outputRect.width; x += 1) {
      const result = renderPixel(matting, { shutter, plates, x, y, missing });
      pixels.push({ x, y, color: result.color, unique: result.unique });
      if (!result.unique && result.reason === 'ambiguous-matting') {
        ambiguous.push({ x, y, options: result.options });
      }
    }
  }
  return {
    width: outputRect.width,
    height: outputRect.height,
    outputRect,
    pixels,
    missing,
    ambiguous,
    deliverable: missing.length === 0 && ambiguous.length === 0,
  };
}

// 线性式：constant + sum(terms[paramIndex] * 参数)。
function toLinear(node, paramIndex) {
  const terms = new Map();
  if (paramIndex !== null) terms.set(paramIndex, Fraction.of(node.coefficient));
  return { constant: node.constant, terms };
}
function prune(linear) {
  for (const [index, coefficient] of linear.terms) if (coefficient.isZero()) linear.terms.delete(index);
  return linear;
}
function linearAdd(a, b) {
  const terms = new Map(a.terms);
  for (const [index, coefficient] of b.terms) terms.set(index, terms.has(index) ? terms.get(index).add(coefficient) : coefficient);
  return prune({ constant: a.constant.add(b.constant), terms });
}
function linearSub(a, b) {
  const terms = new Map(a.terms);
  for (const [index, coefficient] of b.terms) terms.set(index, terms.has(index) ? terms.get(index).sub(coefficient) : coefficient.neg());
  return prune({ constant: a.constant.sub(b.constant), terms });
}
function linearScale(scalar, linear) {
  const s = Fraction.of(scalar);
  const terms = new Map();
  for (const [index, coefficient] of linear.terms) terms.set(index, s.mul(coefficient));
  return prune({ constant: s.mul(linear.constant), terms });
}
function linearEval(linear, values) {
  let total = linear.constant;
  for (const [index, coefficient] of linear.terms) {
    const value = values[index] ?? ZERO;
    total = total.add(value.mul(coefficient));
  }
  return total;
}

function sampleExpressions(matting, column, y, channel) {
  const row = matting.rows.find(item => item.y === y);
  if (!row || !row.inside(column)) {
    return { alpha: { constant: ZERO, terms: new Map() }, color: { constant: ZERO, terms: new Map() }, inside: false };
  }
  const k = row.componentOf.get(column);
  const alphaParam = row.chainParam[k].alpha;
  const alpha = toLinear(row.alphaChains[k].get(column), alphaParam);
  const dParam = row.chainParam[k].d[channel];
  const dNode = row.dChains[channel][k].get(column);
  let d;
  if (!dNode) d = { constant: ZERO, terms: new Map() };
  else if (dParam === null) d = toLinear(dNode, alphaParam); // 固定常数或 d 恒等于 alpha
  else d = toLinear(dNode, dParam);
  return { alpha, color: linearSub(alpha, d), inside: true };
}

function buildFeasibilityLP(matting) {
  const lp = new RationalLP(matting.parameterCount);
  for (const constraint of matting.constraints) {
    const coefficients = new Array(matting.parameterCount).fill(ZERO);
    for (const [index, coefficient] of constraint.coefficients) coefficients[index] = coefficient;
    lp.addConstraint(coefficients, constraint.relation, constraint.rhs);
  }
  return lp;
}

function optimizeExpression(lp, linear, sense) {
  const objective = new Array(lp.variableCount).fill(ZERO);
  for (const [index, coefficient] of linear.terms) objective[index] = coefficient;
  const result = lp.optimize(objective, sense);
  if (!result.feasible) return null;
  // LP 内部最小化；sense='max' 时目标已取负，z0 为负的最大值，故极值取 -z0。
  const extremum = sense === 'max' ? result.objective.neg() : result.objective;
  return { value: linear.constant.add(extremum), values: result.values };
}

function renderPixel(matting, { shutter, plates, x, y, missing }) {
  const entryPlans = shutter.map((entry, entryIndex) => {
    const column = x - entry.offset; // 滑轨读取约定：成片列 x 减偏移
    const expressions = [0, 1, 2].map(channel => sampleExpressions(matting, column, y, channel));
    return { entry, entryIndex, column, inside: expressions[0].inside, expressions };
  });

  const lp = buildFeasibilityLP(matting);
  // 先判旧片可行。
  const probe = lp.optimize(new Array(matting.parameterCount).fill(ZERO), 'min');
  if (!probe.feasible) {
    throw new SolverError(`第 ${y + 1} 行：旧片约束无可行解`, { kind: 'oldContradiction', row: y });
  }

  // 缺测判定：只有该商品在所有相容解释下都完全不透光（alpha 可达最小值=1）时才可忽略缺测。
  const localMissing = [];
  for (const plan of entryPlans) {
    if (plan.inside) {
      const minAlpha = optimizeExpression(lp, plan.expressions[0].alpha, 'min');
      if (minAlpha.value.equals(ONE)) continue;
    }
    const plate = plates[plan.entryIndex];
    if (!plate.hasRecord(x, y) || [0, 1, 2].some(channel => plate.backdropAt(x, y, channel) === null)) {
      const item = { x, y, entryIndex: plan.entryIndex, offset: plan.entry.offset };
      missing.push(item);
      localMissing.push(item);
    }
  }

  // 输出颜色线性式：out_j = sum w*(c + (1-a)*底色)；矩形外 a=0。
  const outputLinears = [0, 1, 2].map(channel => {
    let accumulator = { constant: ZERO, terms: new Map() };
    shutter.forEach((entry, entryIndex) => {
      const plan = entryPlans[entryIndex];
      const { alpha, color } = plan.expressions[channel];
      let contribution;
      if (!plan.inside) {
        contribution = { constant: plates[entryIndex].backdropAt(x, y, channel) ?? ZERO, terms: new Map() };
      } else {
        const backdrop = plates[entryIndex].backdropAt(x, y, channel) ?? ZERO;
        const oneMinusAlpha = { constant: ONE.sub(alpha.constant), terms: new Map([...alpha.terms].map(([i, c]) => [i, c.neg()])) };
        contribution = linearAdd(color, linearScale(backdrop, oneMinusAlpha));
      }
      accumulator = linearAdd(accumulator, linearScale(entry.weight, contribution));
    });
    return accumulator;
  });

  if (localMissing.length > 0) {
    return { color: outputLinears.map(linear => linear.constant), unique: false, reason: 'missing-backdrop', options: null };
  }

  // 逐通道求精确最小/最大值；全部通道 min==max 才唯一。
  const ranges = outputLinears.map(linear => {
    const min = optimizeExpression(lp, linear, 'min');
    const max = optimizeExpression(lp, linear, 'max');
    return { linear, min: min.value, max: max.value };
  });
  const unique = ranges.every(range => range.min.equals(range.max));
  if (unique) {
    return { color: ranges.map(range => range.min), unique: true, reason: null, options: null };
  }
  // 构造两个自洽的顶点解：把所有输出通道的参数项合成一个目标（带互质符号权重），
  // 分别最小化、最大化，得到两个确实可行、且颜色不同的完整参数赋值。
  const aggregate = new Array(lp.variableCount).fill(ZERO);
  outputLinears.forEach((linear, channelIndex) => {
    const sign = channelIndex % 2 === 0 ? ONE : ONE.neg();
    for (const [index, coefficient] of linear.terms) {
      aggregate[index] = (aggregate[index] ?? ZERO).add(sign.mul(coefficient));
    }
  });
  const lowSolution = lp.optimize(aggregate, 'min');
  const highSolution = lp.optimize(aggregate, 'max');
  const lowColor = outputLinears.map(linear => linearEval(linear, lowSolution.values));
  const highColor = outputLinears.map(linear => linearEval(linear, highSolution.values));
  return { color: lowColor, unique: false, reason: 'ambiguous-matting', options: [lowColor, highColor] };
}

export function makePlate(records = new Map()) {
  const key = (x, y) => `${x},${y}`;
  return {
    hasRecord: (x, y) => records.has(key(x, y)),
    backdropAt(x, y, channel) {
      const record = records.get(key(x, y));
      return record ? record[channel] : null;
    },
  };
}

export function sharedPlate(plate, count) {
  return Array.from({ length: count }, () => plate);
}

export { SolverError };
