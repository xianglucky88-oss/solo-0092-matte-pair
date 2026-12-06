import { Fraction, frac, ZERO, ONE, sumFraction } from './fraction.js';

// 快门条目：整数横向偏移 + 正权重（线性分数），权重和须为一。
export function normalizeShutter(entries, name = '快门', maxEntries = 8) {
  if (!Array.isArray(entries) || entries.length === 0) throw new SolverError(`${name}至少需要一个条目`);
  if (entries.length > maxEntries) throw new SolverError(`${name}最多允许${maxEntries}个条目`);
  const normalized = entries.map((entry, index) => {
    if (!Number.isInteger(entry.offset)) throw new SolverError(`${name}第${index + 1}条的横向偏移须为整数`);
    const weight = Fraction.of(entry.weight);
    if (weight.compare(ZERO) <= 0) throw new SolverError(`${name}第${index + 1}条权重须为正数`);
    return { offset: entry.offset, weight };
  });
  if (!sumFraction(normalized.map(entry => entry.weight)).equals(ONE)) {
    throw new SolverError(`${name}权重和须为一`);
  }
  return normalized;
}

export class SolverError extends Error {
  constructor(message, details = {}) {
    super(message);
    this.name = 'SolverError';
    Object.assign(this, details);
  }
}

// 单参数线性表达式 value = coefficient * t + constant。
function expr(coefficient = 0n, constant = ZERO) {
  return { coefficient: BigInt(coefficient), constant: Fraction.of(constant) };
}
const exprOf = value => (value instanceof Fraction ? expr(0n, value) : { coefficient: value.coefficient, constant: value.constant });
const exprAdd = (a, b) => ({ coefficient: a.coefficient + b.coefficient, constant: a.constant.add(b.constant) });
const exprSub = (a, b) => ({ coefficient: a.coefficient - b.coefficient, constant: a.constant.sub(b.constant) });
const exprEval = (node, t) => node.constant.add(t.mul(node.coefficient));
const exprEquals = (a, b) => a.coefficient === b.coefficient && a.constant.equals(b.constant);

const fullInterval = () => ({ low: ZERO, high: ONE });
const isEmptyBox = box => box.low.compare(box.high) > 0;
// coefficient*t + constant >= bound。
function tighten(box, coefficient, constant, bound) {
  const rhs = bound.sub(constant);
  if (coefficient === 0n) {
    if (rhs.compare(ZERO) > 0) return { low: ONE, high: ZERO };
    return box;
  }
  if (coefficient > 0n) {
    const lower = new Fraction(rhs.n, rhs.d * coefficient);
    return lower.compare(box.low) > 0 ? { low: lower, high: box.high } : box;
  }
  const upper = new Fraction(-rhs.n, rhs.d * -coefficient);
  return upper.compare(box.high) < 0 ? { low: box.low, high: upper } : box;
}

// 由两张纯色底旧片构造每行观测。
export function buildRowObservations({ width, height, blackPhoto, whitePhoto, blackBackdrop, whiteBackdrop, oldShutter }) {
  const offsets = [oldShutter[0].offset, oldShutter[1].offset];
  const rows = [];
  for (let y = 0; y < height; y += 1) {
    const observations = [];
    for (let x = 0; x < width; x += 1) {
      const pixelIndex = y * width + x;
      const black = blackPhoto[pixelIndex];
      const white = whitePhoto[pixelIndex];
      const perChannel = [0, 1, 2].map(channel => {
        const delta = whiteBackdrop[channel].sub(blackBackdrop[channel]);
        if (delta.isZero()) {
          if (!black[channel].equals(white[channel])) {
            throw new SolverError(`第 ${y + 1} 行第 ${x + 1} 列：两底色在该通道同色但旧片观测不一致`, {
              kind: 'oldContradiction', row: y, column: x, channel,
            });
          }
          return null;
        }
        const diff = white[channel].sub(black[channel]);
        if (diff.isNegative() || diff.compare(delta) > 0) {
          throw new SolverError(`第 ${y + 1} 行第 ${x + 1} 列：旧片底色差落在可成像区间之外`, {
            kind: 'oldContradiction', row: y, column: x, channel,
          });
        }
        const oneMinusMeanAlpha = diff.div(delta);
        const alphaSum = ONE.sub(oneMinusMeanAlpha).mul(frac(2));
        const meanColor = black[channel].sub(oneMinusMeanAlpha.mul(blackBackdrop[channel]));
        const colorSum = meanColor.mul(frac(2));
        return { alphaSum, colorSum };
      });
      const alphaReferences = perChannel.filter(Boolean).map(entry => entry.alphaSum);
      if (alphaReferences.some(value => !value.equals(alphaReferences[0]))) {
        throw new SolverError(`第 ${y + 1} 行第 ${x + 1} 列：各通道推出的覆盖率不一致，旧片互相矛盾`, {
          kind: 'oldContradiction', row: y, column: x,
        });
      }
      // 滑轨约定：旧片成片列 x 在偏移 d 下读到瞬时商品列 x+d；矩形外样点透明。
      observations.push({ x, sampleColumns: offsets.map(offset => x + offset), perChannel });
    }
    rows.push({ y, offsets, observations });
  }
  return rows;
}

const contradiction = (row, message) => new SolverError(`第 ${row + 1} 行：${message}`, { kind: 'oldContradiction', row });

// 在图上对一类“和值”链做 BFS 参数化。
// edgeSum(a,b) 给出边上两节点之和；fixed 为单点观测确定的节点定值。
// 有固定节点时整条链被确定（无自由参数）；否则分配一个自由参数。
function parameterizeChain({ y, members, adjacency, edgeSum, fixed, registry, label }) {
  const chainExpr = new Map();
  const fixedMap = new Map(fixed.map(item => [item.column, item.value]));
  let paramIndex = null;
  const seed = members.find(column => fixedMap.has(column));
  if (seed !== undefined) {
    chainExpr.set(seed, expr(0n, fixedMap.get(seed)));
  } else {
    paramIndex = registry.boxes.length;
    registry.boxes.push(fullInterval());
    chainExpr.set(members[0], expr(1n, ZERO));
  }
  const visited = new Set([...chainExpr.keys()]);
  const treeEdges = new Set();
  const queue = [...chainExpr.keys()];
  while (queue.length > 0) {
    const parent = queue.shift();
    for (const neighbor of adjacency.get(parent)) {
      const a = Math.min(parent, neighbor);
      const b = Math.max(parent, neighbor);
      const key = `${a}|${b}`;
      const sum = edgeSum(a, b);
      if (visited.has(neighbor)) {
        if (!treeEdges.has(key) && !exprEquals(exprAdd(chainExpr.get(parent), chainExpr.get(neighbor)), exprOf(sum))) {
          throw contradiction(y, `${label}链观测互相冲突`);
        }
        continue;
      }
      visited.add(neighbor);
      treeEdges.add(key);
      chainExpr.set(neighbor, exprSub(exprOf(sum), chainExpr.get(parent)));
      queue.push(neighbor);
    }
  }
  for (const [column, value] of fixedMap) {
    if (chainExpr.has(column) && !exprEquals(chainExpr.get(column), exprOf(value))) {
      throw contradiction(y, `${label}单点观测互相冲突`);
    }
  }
  return { chainExpr, paramIndex };
}

function solveRow(y, observations, inside, registry) {
  const adjacency = new Map();
  const edgeObservation = new Map();
  const ensure = column => {
    if (!adjacency.has(column)) adjacency.set(column, []);
    return adjacency.get(column);
  };
  const activeObservations = [];
  for (const observation of observations) {
    const active = observation.sampleColumns.map(column => (inside(column) ? column : null));
    if (active[0] === null && active[1] === null) continue;
    activeObservations.push({ observation, active });
    if (active[0] !== null) ensure(active[0]);
    if (active[1] !== null) ensure(active[1]);
    if (active[0] !== null && active[1] !== null) {
      const a = Math.min(active[0], active[1]);
      const b = Math.max(active[0], active[1]);
      edgeObservation.set(`${a}|${b}`, observation);
      const listA = ensure(active[0]);
      const listB = ensure(active[1]);
      if (!listA.includes(active[1])) listA.push(active[1]);
      if (!listB.includes(active[0])) listB.push(active[0]);
    }
  }
  // 连通分量。
  const componentOf = new Map();
  const members = [];
  for (const start of adjacency.keys()) {
    if (componentOf.has(start)) continue;
    const chainIndex = members.length;
    const columns = [];
    const queue = [start];
    componentOf.set(start, chainIndex);
    while (queue.length > 0) {
      const column = queue.shift();
      columns.push(column);
      for (const neighbor of adjacency.get(column)) {
        if (!componentOf.has(neighbor)) {
          componentOf.set(neighbor, chainIndex);
          queue.push(neighbor);
        }
      }
    }
    members.push(columns);
  }
  const alphaChains = [];
  const dChains = [[], [], []]; // 每通道的“不透出量” d = alpha - c
  const chainParam = [];
  const alphaFixed = activeObservations
    .filter(({ active }) => active[0] === null || active[1] === null)
    .map(({ observation, active }) => ({
      column: active[0] ?? active[1],
      value: observation.perChannel.find(entry => entry !== null).alphaSum,
    }));
  // 某通道在本行是否真的被旧片观测到；完全未观测的通道才允许自由颜色。
  const channelObservable = [0, 1, 2].map(channel =>
    activeObservations.some(({ observation }) => observation.perChannel[channel] !== null));
  for (let k = 0; k < members.length; k += 1) {
    const alphaResult = parameterizeChain({
      y,
      members: members[k],
      adjacency,
      edgeSum: (a, b) => edgeObservation.get(`${a}|${b}`).perChannel.find(entry => entry !== null).alphaSum,
      fixed: alphaFixed,
      registry,
      label: '覆盖率',
    });
    alphaChains[k] = alphaResult.chainExpr;
    chainParam[k] = { alpha: alphaResult.paramIndex, d: [] };
    for (let channel = 0; channel < 3; channel += 1) {
      // 该通道虽可观测，但若所有有效观测的前景色和都为零，则 c 恒为 0、d 恒等于 alpha。
      const zeroColorEverywhere = activeObservations.every(({ observation }) => {
        const entry = observation.perChannel[channel];
        return entry === null || entry.colorSum.isZero();
      });
      if (!channelObservable[channel] || zeroColorEverywhere) {
        dChains[channel][k] = new Map([...alphaChains[k]].map(([column, node]) => [column, { coefficient: node.coefficient, constant: node.constant }]));
        chainParam[k].d[channel] = null;
        chainParam[k].dIdenticalToAlpha = chainParam[k].dIdenticalToAlpha ?? [];
        chainParam[k].dIdenticalToAlpha[channel] = true;
        continue;
      }
      // d_a + d_b = alphaSum - colorSum；单点 d = alpha - color。
      const dFixed = activeObservations
        .filter(({ active }) => active[0] === null || active[1] === null)
        .map(({ observation, active }) => {
          const entry = observation.perChannel[channel];
          const reference = observation.perChannel.find(item => item !== null);
          return {
            column: active[0] ?? active[1],
            value: entry ? reference.alphaSum.sub(entry.colorSum) : reference.alphaSum,
          };
        });
      const dResult = parameterizeChain({
        y,
        members: members[k],
        adjacency,
        edgeSum: (a, b) => {
          const observation = edgeObservation.get(`${a}|${b}`);
          const entry = observation.perChannel[channel];
          const reference = observation.perChannel.find(item => item !== null);
          if (!entry) return reference.alphaSum; // 该边此通道无差异：d=alpha（c=0）
          return reference.alphaSum.sub(entry.colorSum);
        },
        fixed: dFixed,
        registry,
        label: `通道${channel + 1}不透出量`,
      });
      dChains[channel][k] = dResult.chainExpr;
      chainParam[k].d[channel] = dResult.paramIndex;
    }
  }
  // 收集符号约束（每个节点表达式至多含一个自由参数；d<=alpha 可含两个参数）。
  // 约束形式 { coefficients: Map(paramIndex -> Fraction), relation, rhs: Fraction }。
  const constraints = [];
  const single = (node, paramIndex) => {
    const coefficients = new Map();
    if (paramIndex !== null) coefficients.set(paramIndex, Fraction.of(node.coefficient));
    return { coefficients, constant: node.constant };
  };
  const pushBound = (linear, relation, rhs) => {
    const coefficients = new Map(linear.coefficients);
    constraints.push({ coefficients, relation, rhs: rhs.sub(linear.constant) });
  };
  for (let k = 0; k < members.length; k += 1) {
    const alphaParam = chainParam[k].alpha;
    for (const [, alphaNode] of alphaChains[k]) {
      const linear = single(alphaNode, alphaParam);
      pushBound(linear, '>=', ZERO); // alpha >= 0
      pushBound(linear, '<=', ONE);  // alpha <= 1
    }
    for (let channel = 0; channel < 3; channel += 1) {
      if (chainParam[k].dIdenticalToAlpha?.[channel]) continue;
      const dParam = chainParam[k].d[channel];
      for (const [column, dNode] of dChains[channel][k]) {
        const dLinear = single(dNode, dParam);
        pushBound(dLinear, '>=', ZERO); // d >= 0
        const alphaNode = alphaChains[k].get(column);
        const alphaLinear = single(alphaNode, alphaParam);
        // d <= alpha => (alpha-d) 的线性式 >= 0；常数项为 alpha 常数减 d 常数。
        const difference = new Map(alphaLinear.coefficients);
        for (const [index, coefficient] of dLinear.coefficients) {
          difference.set(index, difference.has(index) ? difference.get(index).sub(coefficient) : coefficient.neg());
        }
        constraints.push({
          coefficients: difference,
          relation: '>=',
          rhs: dNode.constant.sub(alphaNode.constant),
        });
      }
    }
  }
  return { y, members, componentOf, alphaChains, dChains, chainParam, inside, constraints };
}

export function solveMatting(input) {
  const oldShutter = normalizeShutter(input.oldShutter, '旧快门', 2);
  if (oldShutter.length !== 2 || !oldShutter[0].weight.equals(frac(1, 2)) || !oldShutter[1].weight.equals(frac(1, 2))) {
    throw new SolverError('旧快门须为两个不同偏移且权重各半');
  }
  if (oldShutter[0].offset === oldShutter[1].offset) throw new SolverError('旧快门两个偏移须不同');
  const rows = buildRowObservations({
    width: input.oldWidth,
    height: input.height,
    blackPhoto: input.blackPhoto,
    whitePhoto: input.whitePhoto,
    blackBackdrop: [0, 1, 2].map(i => Fraction.of(input.blackBackdrop[i])),
    whiteBackdrop: [0, 1, 2].map(i => Fraction.of(input.whiteBackdrop[i])),
    oldShutter,
  });
  const rect = input.productRect;
  const inside = column => column >= rect.x && column < rect.x + rect.width;
  const registry = { boxes: [] };
  const solvedRows = rows.map(row => solveRow(row.y, row.observations, inside, registry));
  // 矩形内但旧片从未拍到的样点：alpha 与三通道 d 各自一个自由参数。
  const extraConstraints = [];
  for (const solved of solvedRows) {
    for (let column = rect.x; column < rect.x + rect.width; column += 1) {
      if (!solved.componentOf.has(column)) {
        const k = solved.members.length;
        const alphaParam = registry.boxes.length;
        registry.boxes.push(fullInterval());
        const dParam = [0, 1, 2].map(() => {
          const index = registry.boxes.length;
          registry.boxes.push(fullInterval());
          return index;
        });
        solved.members.push([column]);
        solved.componentOf.set(column, k);
        solved.alphaChains.push(new Map([[column, expr(1n, ZERO)]]));
        solved.dChains.forEach((chain, channel) => chain.push(new Map([[column, expr(1n, ZERO)]])));
        solved.chainParam[k] = { alpha: alphaParam, d: dParam };
        // 自由样点约束：0<=alpha<=1，0<=d<=alpha。
        extraConstraints.push({ coefficients: new Map([[alphaParam, ONE]]), relation: '>=', rhs: ZERO });
        extraConstraints.push({ coefficients: new Map([[alphaParam, ONE.neg()]]), relation: '>=', rhs: ONE.neg() });
        dParam.forEach(param => {
          extraConstraints.push({ coefficients: new Map([[param, ONE]]), relation: '>=', rhs: ZERO });
          extraConstraints.push({
            coefficients: new Map([[alphaParam, ONE], [param, ONE.neg()]]),
            relation: '>=',
            rhs: ZERO,
          });
        });
      }
    }
  }
  const constraints = solvedRows.flatMap(row => row.constraints).concat(extraConstraints);
  return {
    productRect: rect,
    oldShutter,
    rows: solvedRows,
    parameterCount: registry.boxes.length,
    constraints,
    // 在给定参数值下读取瞬时样点；矩形外透明。c = alpha - d。
    sampleAt(column, y, channel, values) {
      const row = solvedRows.find(item => item.y === y);
      if (!row || !row.inside(column)) return { alpha: ZERO, color: ZERO, observed: false };
      const k = row.componentOf.get(column);
      const alphaParam = row.chainParam[k].alpha;
      const alphaNode = row.alphaChains[k].get(column);
      const alpha = alphaParam === null ? alphaNode.constant : exprEval(alphaNode, values[alphaParam]);
      const dParam = row.chainParam[k].d[channel];
      const dNode = row.dChains[channel][k].get(column);
      let d;
      if (!dNode) d = ZERO;
      else if (dParam === null) d = alphaParam === null ? dNode.constant : exprEval(dNode, values[alphaParam]); // d 恒等于 alpha
      else d = exprEval(dNode, values[dParam]);
      return { alpha, color: alpha.sub(d), observed: dNode !== undefined };
    },
  };
}
