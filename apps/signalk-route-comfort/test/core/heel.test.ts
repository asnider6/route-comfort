import { describe, expect, it } from "vitest";
import { calibrate, fmtHeel, heelingFraction, heelPhrase, heelRad } from "../../src/core/heel";
import { degToRad, knToMps } from "@route-comfort/kernel";

const c = calibrate(knToMps(18), degToRad(20), "default");
const w = knToMps(18);
const lhs = (phi: number): number => Math.sin(phi) / Math.cos(phi) ** 2;

describe("heel model", () => {
  it("reproduces the calibration point", () => {
    expect(Math.abs(heelRad(c, 1, w) - degToRad(20))).toBeLessThan(1e-9);
  });

  it("square law", () => {
    const a = lhs(heelRad(c, 1, knToMps(10)));
    const b = lhs(heelRad(c, 1, knToMps(20)));
    expect(Math.abs(b / a - 4)).toBeLessThan(1e-9);
  });

  it("a smaller step heels less", () => {
    const f = (a: number): number => heelRad(c, a, w);
    expect(f(0.72)).toBeLessThan(f(0.85));
    expect(f(0.85)).toBeLessThan(f(1));
  });

  it("closed form matches a numeric solve", () => {
    const solve = (x: number): number =>
      Array.from({ length: 80 }).reduce<readonly [number, number]>(
        ([lo, hi]) => {
          const mid = (lo + hi) / 2;
          return lhs(mid) < x ? [mid, hi] : [lo, mid];
        },
        [0, Math.PI / 2],
      )[0];
    [0.01, 0.3, 1, 5].forEach((x) => {
      const aws = Math.sqrt(x / c.k);
      expect(Math.abs(heelRad(c, 1, aws) - solve(x))).toBeLessThan(1e-9);
    });
  });

  it("applies the heeling fraction to the area fraction", () => {
    const x = (a: number): number => lhs(heelRad(c, a, w));
    expect(Math.abs(x(0.72) / x(1) - heelingFraction(0.72))).toBeLessThan(1e-9);
  });

  it("zero wind gives zero heel and display clamps", () => {
    expect(heelRad(c, 1, 0)).toBe(0);
    expect(fmtHeel(degToRad(50))).toBe("over 45°");
    expect(fmtHeel(degToRad(19.4))).toBe("19°");
  });

  it('puts heel in a sentence as "about 19°" or "over 45°", never "about over 45°"', () => {
    expect(heelPhrase(degToRad(19.4))).toBe("about 19°");
    expect(heelPhrase(degToRad(50))).toBe("over 45°");
    expect(heelPhrase(degToRad(45))).toBe("about 45°");
  });

  it("labels", () => {
    expect(c.label).toBe("default reef point (no owner reef point set)");
    expect(calibrate(knToMps(18), degToRad(20), "owner").label).toBe("owner's reef point, 18 kn apparent at 20°");
  });
});

describe("calibrate input", () => {
  it("rejects a reef point wind of zero or less", () => {
    expect(() => calibrate(0, degToRad(20), "owner")).toThrow(RangeError);
    expect(() => calibrate(-3, degToRad(20), "owner")).toThrow(/greater than 0/);
    expect(() => calibrate(Number.NaN, degToRad(20), "owner")).toThrow(RangeError);
  });
});
