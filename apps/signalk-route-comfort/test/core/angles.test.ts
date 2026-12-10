import { describe, expect, it } from "vitest";
import { angleDiffRad, interpolateAngleRad, wrap2Pi, wrapPi } from "../../src/core/angles";
import { degToRad } from "../../src/core/units";

const PI = Math.PI;

describe("wrap2Pi", () => {
  it("maps negative angles into [0, 2π)", () => {
    expect(wrap2Pi(-PI / 2)).toBeCloseTo((3 * PI) / 2, 12);
  });

  it("maps a full turn to exactly 0", () => {
    expect(wrap2Pi(2 * PI)).toBe(0);
  });

  it("never returns 2π for a tiny negative angle", () => {
    expect(wrap2Pi(-1e-18)).toBe(0);
    expect(wrapPi(-1e-18)).toBeCloseTo(0, 15);
  });

  it("handles several turns", () => {
    expect(wrap2Pi(5 * PI)).toBeCloseTo(PI, 12);
  });
});

describe("wrapPi", () => {
  it("maps angles into (−π, π]", () => {
    expect(wrapPi((3 * PI) / 2)).toBeCloseTo(-PI / 2, 12);
  });

  it("keeps π as π", () => {
    expect(wrapPi(PI)).toBe(PI);
  });

  it("maps −π to π", () => {
    expect(wrapPi(-PI)).toBe(PI);
  });
});

describe("angleDiffRad", () => {
  it("measures the short way across north", () => {
    expect(angleDiffRad(degToRad(10), degToRad(350))).toBeCloseTo(degToRad(20), 12);
    expect(angleDiffRad(degToRad(350), degToRad(10))).toBeCloseTo(degToRad(-20), 12);
  });
});

describe("interpolateAngleRad", () => {
  it("goes through north, not south, between 350° and 10°", () => {
    const mid = interpolateAngleRad(degToRad(350), degToRad(10), 0.5);
    expect(Math.abs(angleDiffRad(mid, 0))).toBeLessThan(1e-9);
  });

  it("goes the short way the other direction too", () => {
    expect(interpolateAngleRad(degToRad(10), degToRad(350), 0.25)).toBeCloseTo(degToRad(5), 12);
  });

  it("returns a result in [0, 2π)", () => {
    const r = interpolateAngleRad(degToRad(10), degToRad(350), 0.75);
    expect(r).toBeGreaterThanOrEqual(0);
    expect(r).toBeLessThan(2 * PI);
    expect(r).toBeCloseTo(degToRad(355), 12);
  });
});
