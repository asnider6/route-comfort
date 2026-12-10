import { describe, expect, it } from "vitest";
import { seasickPct, verticalAccelRmsMps2, wfWeight } from "../../src/core/seasickness";

describe("wfWeight (ISO 2631-1 Wf, tabulated factors)", () => {
  it.each([
    [0.1, 0.695],
    [0.125, 0.895],
    [0.16, 1.006],
    [0.2, 0.992],
    [0.25, 0.854],
    [0.315, 0.619],
    [0.4, 0.384],
    [0.5, 0.224],
  ])("at %f Hz is %f", (fHz, expected) => {
    expect(wfWeight(fHz)).toBeCloseTo(expected, 2);
  });
});

describe("wfWeight outside the band", () => {
  it.each([0.005, 0.01, 2, 5])("is small and positive at %f Hz", (fHz) => {
    const w = wfWeight(fHz);
    expect(w).toBeGreaterThan(0);
    expect(w).toBeLessThan(0.1);
  });
});

describe("at a frequency of zero or less", () => {
  it.each([0, -0.1])("weights %f Hz as nothing, not NaN", (fHz) => {
    expect(wfWeight(fHz)).toBe(0);
  });

  it.each([0, -0.1])("has no vertical acceleration at %f Hz", (fHz) => {
    expect(verticalAccelRmsMps2(2, fHz)).toBe(0);
  });
});

describe("verticalAccelRmsMps2", () => {
  it("computes (2πf)² · Hs/4", () => {
    expect(verticalAccelRmsMps2(2.73, 0.1122)).toBeCloseTo(0.339, 3);
  });
});

describe("seasickPct", () => {
  it("takes an explicit exposure: 30 m/s^1.5 over 8 h is 4x the dose of a 0.5 h", () => {
    const aw = 0.1;
    expect(seasickPct(aw, 3600 * 8)).toBeCloseTo((aw * Math.sqrt(28800)) / 3, 9);
  });

  it("gives 10% for an MSDV of 30 m/s^1.5 over 2 h", () => {
    expect(seasickPct(30 / Math.sqrt(7200))).toBeCloseTo(10, 6);
  });

  it("never goes above 100% of a crew", () => {
    expect(seasickPct(5)).toBe(100);
    expect(seasickPct(1, 1_000_000)).toBe(100);
  });

  it("is 0 when there is no motion", () => {
    expect(seasickPct(0)).toBe(0);
  });
});

describe("a frequency that is not a number", () => {
  it("weights NaN as nothing, like a zero frequency", () => {
    expect(wfWeight(Number.NaN)).toBe(0);
    expect(verticalAccelRmsMps2(2, Number.NaN)).toBe(0);
  });
});
