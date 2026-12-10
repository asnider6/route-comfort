import { describe, expect, it } from "vitest";
import { degToRad, knToMps, M_PER_NM, mpsToKn, mToNm, nmToM, radToDeg } from "../../src/core/units";

describe("unit conversions", () => {
  it("converts knots to meters per second", () => {
    expect(knToMps(6)).toBeCloseTo(3.0867, 4);
  });

  it("round-trips knots", () => {
    expect(mpsToKn(knToMps(12.5))).toBeCloseTo(12.5, 10);
  });

  it("uses the international nautical mile", () => {
    expect(M_PER_NM).toBe(1852);
    expect(nmToM(1)).toBe(1852);
    expect(mToNm(3704)).toBe(2);
  });

  it("converts degrees and radians", () => {
    expect(degToRad(180)).toBeCloseTo(Math.PI, 12);
    expect(radToDeg(Math.PI / 2)).toBeCloseTo(90, 12);
  });
});
