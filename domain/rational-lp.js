import { Fraction, ZERO, ONE } from './fraction.js';

// 精确有理线性规划：两阶段单纯形（bigint 分数，无浮点），Bland 规则防循环。
// 变量统一带 0<=x<=1 的界；约束 relation 取 '<='|'='|'>='。
//
// 标准化（所有右端先归一成非负）：
//   a.x <= b  -> a.x + s = b
//   a.x >= b  -> a.x - s = b
//   a.x  = b  -> a.x      = b
// 每行再加人工变量 r 形成单位初始基；阶段一最小化 sum(r)。
export class RationalLP {
  constructor(variableCount) {
    this.variableCount = variableCount;
    this.rows = [];
  }

  addConstraint(coefficients, relation, rhs) {
    const row = coefficients.map(value => Fraction.of(value));
    while (row.length < this.variableCount) row.push(ZERO);
    this.rows.push({ row, relation, rhs: Fraction.of(rhs) });
  }

  optimize(objectiveInput, sense = 'min') {
    const goal = objectiveInput.map(value => (sense === 'min' ? Fraction.of(value) : Fraction.of(value).neg()));
    const model = this.#buildModel();
    if (!model) return { feasible: false };
    return this.#simplex(model, goal);
  }

  #buildModel() {
    const n = this.variableCount;
    const normalized = this.rows.slice();
    for (let j = 0; j < n; j += 1) {
      const upper = new Array(n).fill(ZERO);
      upper[j] = ONE;
      normalized.push({ row: upper, relation: '<=', rhs: ONE });
      const lower = new Array(n).fill(ZERO);
      lower[j] = ONE;
      normalized.push({ row: lower, relation: '>=', rhs: ZERO });
    }
    // 归一负右端：整行乘 -1，并把 <= 与 >= 互换。
    for (const item of normalized) {
      if (item.rhs.isNegative()) {
        item.row = item.row.map(value => value.neg());
        item.rhs = item.rhs.neg();
        if (item.relation === '<=') item.relation = '>=';
        else if (item.relation === '>=') item.relation = '<=';
      }
    }
    const count = normalized.length;
    const slackStart = n;
    const artificialStart = n + count;
    const totalColumns = n + count * 2;
    const table = normalized.map((item, i) => {
      const data = new Array(totalColumns).fill(ZERO);
      for (let j = 0; j < n; j += 1) data[j] = item.row[j];
      if (item.relation === '<=') data[slackStart + i] = ONE;
      else if (item.relation === '>=') data[slackStart + i] = ONE.neg();
      data[artificialStart + i] = ONE;
      return data;
    });
    const rhs = normalized.map(item => item.rhs);
    const basis = normalized.map((_, i) => artificialStart + i);
    return { table, rhs, basis, totalColumns, count, artificialStart };
  }

  #objectiveRow(cost, model) {
    const { table, rhs, basis, totalColumns } = model;
    const row = cost.slice();
    let z0 = ZERO;
    for (let i = 0; i < basis.length; i += 1) {
      const c = cost[basis[i]] ?? ZERO;
      if (c.isZero()) continue;
      for (let j = 0; j < totalColumns; j += 1) row[j] = row[j].sub(c.mul(table[i][j]));
      z0 = z0.add(c.mul(rhs[i]));
    }
    return { row, z0 };
  }

  #simplex(model, goal) {
    const { table, rhs, basis, totalColumns, artificialStart } = model;
    const n = this.variableCount;
    const phaseOneCost = new Array(totalColumns).fill(ZERO);
    for (let j = artificialStart; j < totalColumns; j += 1) phaseOneCost[j] = ONE;
    const phaseTwoCost = new Array(totalColumns).fill(ZERO);
    for (let j = 0; j < n; j += 1) phaseTwoCost[j] = goal[j] ?? ZERO;

    let phase = 1;
    let objective = this.#objectiveRow(phaseOneCost, model);
    while (true) {
      let enter = -1;
      // 阶段二不允许人工变量入基。
      const limit = phase === 1 ? totalColumns : artificialStart;
      for (let j = 0; j < limit; j += 1) {
        if (objective.row[j].isNegative()) { enter = j; break }
      }
      if (enter === -1) {
        if (phase === 1) {
          const artificialSum = basis.reduce((sum, base, i) => (base >= artificialStart ? sum.add(rhs[i]) : sum), ZERO);
          if (!artificialSum.isZero()) return { feasible: false };
          this.#driveOutArtificialBasis(model);
          phase = 2;
          objective = this.#objectiveRow(phaseTwoCost, model);
          continue;
        }
        break;
      }
      const leave = this.#leaving(table, rhs, enter, basis);
      if (leave === -1) return { feasible: false, unbounded: true };
      this.#pivot(table, rhs, basis, leave, enter, totalColumns);
      objective = phase === 1
        ? this.#objectiveRow(phaseOneCost, model)
        : this.#objectiveRow(phaseTwoCost, model);
    }
    const values = new Array(n).fill(ZERO);
    for (let i = 0; i < basis.length; i += 1) {
      if (basis[i] < n) values[basis[i]] = rhs[i];
    }
    return { feasible: true, values, objective: objective.z0 };
  }

  // 阶段一结束后，把仍以零值留在基中的人工变量换出：
  // 对每个这样的基行，找一个非人工非零列作主元换入；若整行非人工列全为零则该行冗余，可直接保留（rhs=0）。
  #driveOutArtificialBasis(model) {
    const { table, rhs, basis, totalColumns, artificialStart } = model;
    for (let row = 0; row < basis.length; row += 1) {
      if (basis[row] < artificialStart) continue;
      let enter = -1;
      for (let j = 0; j < artificialStart; j += 1) {
        if (!table[row][j].isZero()) { enter = j; break }
      }
      if (enter === -1) continue; // 冗余零行，人工变量取零不影响原变量
      this.#pivot(table, rhs, basis, row, enter, totalColumns);
    }
  }

  #leaving(table, rhs, column, basis) {
    let best = -1;
    let bestRatio = null;
    for (let i = 0; i < table.length; i += 1) {
      const coefficient = table[i][column];
      if (coefficient.compare(ZERO) <= 0) continue;
      const ratio = rhs[i].div(coefficient);
      if (bestRatio === null || ratio.compare(bestRatio) < 0 || (ratio.equals(bestRatio) && basis[i] < basis[best])) {
        best = i;
        bestRatio = ratio;
      }
    }
    return best;
  }

  #pivot(table, rhs, basis, pivotRow, pivotColumn, totalColumns) {
    const pivot = table[pivotRow][pivotColumn];
    for (let j = 0; j < totalColumns; j += 1) table[pivotRow][j] = table[pivotRow][j].div(pivot);
    rhs[pivotRow] = rhs[pivotRow].div(pivot);
    for (let i = 0; i < table.length; i += 1) {
      if (i === pivotRow) continue;
      const factor = table[i][pivotColumn];
      if (factor.isZero()) continue;
      for (let j = 0; j < totalColumns; j += 1) table[i][j] = table[i][j].sub(table[pivotRow][j].mul(factor));
      rhs[i] = rhs[i].sub(rhs[pivotRow].mul(factor));
    }
    basis[pivotRow] = pivotColumn;
  }
}
