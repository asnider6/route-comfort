/** Fold with an async step, one item at a time, in order. Pure sequencing: it does no I/O itself. */
export const reduceInSequence = <T, A>(items: readonly T[], start: A, step: (soFar: A, item: T, index: number) => Promise<A>): Promise<A> =>
  items.reduce<Promise<A>>(async (soFar, item, index) => step(await soFar, item, index), Promise.resolve(start));

/** Map with an async step, starting each only after the previous finished; results come back in order. */
export const inSequence = <T, R>(items: readonly T[], step: (item: T, index: number) => Promise<R>): Promise<readonly R[]> =>
  reduceInSequence<T, readonly R[]>(items, [], async (done, item, index) => [...done, await step(item, index)]);
