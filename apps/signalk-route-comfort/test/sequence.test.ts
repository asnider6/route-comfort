import { describe, expect, it } from "vitest";
import { inSequence, reduceInSequence } from "../src/sequence";

describe("reduceInSequence", () => {
  it("folds with an async step, one item at a time, in order", async () => {
    const log: number[] = [];
    const total = await reduceInSequence([1, 2, 3], 0, async (sum, n) => {
      log.push(n);
      await Promise.resolve();
      return sum + n;
    });
    expect(total).toBe(6);
    expect(log).toEqual([1, 2, 3]);
  });

  it("returns the start value for no items", async () => {
    expect(await reduceInSequence([], "x", () => Promise.resolve("y"))).toBe("x");
  });
});

describe("inSequence", () => {
  it("returns the step's results in order, starting each after the last finished", async () => {
    const log: string[] = [];
    const out = await inSequence(["a", "b"], async (s, i) => {
      log.push(`start ${s}`);
      await Promise.resolve();
      log.push(`end ${s}`);
      return `${s}${i}`;
    });
    expect(out).toEqual(["a0", "b1"]);
    expect(log).toEqual(["start a", "end a", "start b", "end b"]);
  });
});
