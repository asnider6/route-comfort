export interface TtlCache<T> {
  readonly get: (key: string) => T | undefined;
  readonly set: (key: string, value: T) => void;
  readonly size: () => number;
}

/** A small time-to-live map. The clock is injected so tests control it. */
export const createTtlCache = <T>(now: () => number, ttlMs: number): TtlCache<T> => {
  const entries = new Map<string, { readonly value: T; readonly expiresMs: number }>();
  return {
    get: (key) => {
      const e = entries.get(key);
      if (e === undefined) return undefined;
      if (now() >= e.expiresMs) {
        // eslint-disable-next-line functional/immutable-data -- the cache is this edge's mutable state
        entries.delete(key);
        return undefined;
      }
      return e.value;
    },
    set: (key, value) => {
      const t = now();
      // eslint-disable-next-line functional/immutable-data -- the cache is this edge's mutable state
      [...entries].filter(([, e]) => t >= e.expiresMs).forEach(([k]) => entries.delete(k));
      // eslint-disable-next-line functional/immutable-data -- the cache is this edge's mutable state
      entries.set(key, { value, expiresMs: t + ttlMs });
    },
    size: () => entries.size,
  };
};
