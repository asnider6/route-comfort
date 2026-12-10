import { describe, expect, it } from "vitest";
import { createTtlCache } from "../../src/sources/cache";

describe("createTtlCache", () => {
  it("returns a value until it expires", () => {
    let now = 1000;
    const cache = createTtlCache<string>(() => now, 60_000);
    cache.set("a", "x");
    now += 59_999;
    expect(cache.get("a")).toBe("x");
    now += 1;
    expect(cache.get("a")).toBeUndefined();
  });

  it("misses at exactly the expiry time", () => {
    let now = 0;
    const cache = createTtlCache<string>(() => now, 10);
    cache.set("a", "x");
    now = 10;
    expect(cache.get("a")).toBeUndefined();
  });

  it("forgets expired entries so the map does not grow forever", () => {
    let now = 0;
    const cache = createTtlCache<number>(() => now, 10);
    Array.from({ length: 100 }, (_, i) => i).forEach((i) => {
      cache.set(`k${i}`, i);
    });
    now = 11;
    cache.set("fresh", 1);
    expect(cache.size()).toBe(1);
  });

  it("returns undefined for a missing key", () => {
    expect(createTtlCache<number>(() => 0, 10).get("nope")).toBeUndefined();
  });
});
