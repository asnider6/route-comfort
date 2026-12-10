/**
 * A queue that runs one job at a time, in the order asked. A failed job rejects its own caller but never blocks the
 * next one.
 */
export type Serializer = <T>(run: () => Promise<T>) => Promise<T>;

export const createSerializer = (): Serializer => {
  // eslint-disable-next-line functional/no-let -- runs one at a time
  let tail: Promise<unknown> = Promise.resolve();
  return (run) => {
    const result = tail.then(run);
    tail = result.catch(() => undefined);
    return result;
  };
};
