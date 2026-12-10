/** A maximal stretch of consecutive items sharing one key. */
export interface Run<T, K> {
  readonly key: K;
  readonly startIndex: number;
  readonly items: readonly T[];
}

/** Maximal runs of consecutive items with an equal key (`===`), in order, in one linear pass. */
export const runsBy = <T, K>(xs: readonly T[], keyOf: (x: T) => K): readonly Run<T, K>[] => {
  const keys = xs.map((x) => keyOf(x));
  const starts = keys.flatMap((key, i) => (i === 0 || key !== keys[i - 1] ? [i] : []));
  return starts.map((startIndex, n) => ({
    key: keys[startIndex] as K,
    startIndex,
    items: xs.slice(startIndex, starts[n + 1] ?? xs.length),
  }));
};
