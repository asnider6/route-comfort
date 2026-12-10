import { describe, expect, it } from "vitest";
import { runsBy } from "../../src/core/runs";

describe("runsBy", () => {
  it("returns no runs for no items", () => {
    expect(runsBy([], (x: number) => x)).toEqual([]);
  });

  it("returns one run for one item", () => {
    expect(runsBy([5], (x) => x > 0)).toEqual([{ key: true, startIndex: 0, items: [5] }]);
  });

  it("groups consecutive equal keys", () => {
    const runs = runsBy([1, 1, 2, 2, 2, 1], (x) => x);
    expect(runs.map((r) => r.key)).toEqual([1, 2, 1]);
    expect(runs.map((r) => r.startIndex)).toEqual([0, 2, 5]);
    expect(runs.map((r) => r.items)).toEqual([[1, 1], [2, 2, 2], [1]]);
  });

  it("keeps one key over many items as one run", () => {
    const runs = runsBy(
      Array.from({ length: 1000 }, (_, i) => i),
      () => "same",
    );
    expect(runs).toHaveLength(1);
    expect(runs[0]?.items).toHaveLength(1000);
  });
});
