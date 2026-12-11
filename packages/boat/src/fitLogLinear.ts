export interface LogLinearFit {
  readonly coef: readonly number[];
  /** Residual standard deviation of ln y (degrees of freedom n − p). */
  readonly sdLog: number;
  readonly n: number;
}

const dot = (a: readonly number[], b: readonly number[]): number => a.reduce((sum, v, i) => sum + v * (b[i] ?? 0), 0);

/** Solves A·x = b by Gauss-Jordan elimination with partial pivoting. */
const solve = (a: readonly (readonly number[])[], b: readonly number[]): readonly number[] => {
  const augmented = a.map((row, i) => [...row, b[i] ?? 0]);
  const swap = (m: readonly (readonly number[])[], i: number, j: number): readonly (readonly number[])[] =>
    m.map((row, k) => {
      if (k === i) return m[j] ?? row;
      return k === j ? (m[i] ?? row) : row;
    });
  const reduced = augmented.reduce<readonly (readonly number[])[]>((m, _row, col) => {
    const pivotRow = m.reduce((best, r, i) => (i > col && Math.abs(r[col] ?? 0) > Math.abs(m[best]?.[col] ?? 0) ? i : best), col);
    const ordered = swap(m, col, pivotRow);
    const pivot = ordered[col] ?? [];
    const p = pivot[col] ?? 0;
    if (Math.abs(p) < 1e-12) throw new RangeError("fitLogLinear: the inputs are linearly dependent");
    const unit = pivot.map((v) => v / p);
    return ordered.map((r, i) => (i === col ? unit : r.map((v, j) => v - (r[col] ?? 0) * (unit[j] ?? 0))));
  }, augmented);
  return reduced.map((r) => r[b.length] ?? 0);
};

/**
 * Ordinary least squares of ln y on the given rows (the intercept column, if any, is already in
 * the rows). The fitted model is ln y = Σ coefᵢ·rowᵢ.
 */
export const fitLogLinear = (rows: readonly (readonly number[])[], y: readonly number[]): LogLinearFit => {
  const p = rows[0]?.length ?? 0;
  const ly = y.map(Math.log);
  const cols = Array.from({ length: p }, (_, j) => rows.map((r) => r[j] ?? 0));
  const coef = solve(
    cols.map((cj) => cols.map((ck) => dot(cj, ck))),
    cols.map((cj) => dot(cj, ly)),
  );
  const sse = rows.reduce((sum, r, i) => sum + ((ly[i] ?? 0) - dot(coef, r)) ** 2, 0);
  const dof = rows.length - p;
  return { coef, sdLog: dof > 0 ? Math.sqrt(sse / dof) : 0, n: rows.length };
};

/** Typical error as a percentage: (exp(sdLog) − 1) × 100. */
export const typicalErrorPct = (sdLog: number): number => (Math.exp(sdLog) - 1) * 100;
