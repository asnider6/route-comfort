import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { fitAll, type SailboatRow } from "../../scripts/sailboats/fit";
import { DIMENSION_FITS, SAMPLE_SIZE } from "../../src/core/boatFits";
import { fitLogLinear } from "../../src/core/fitLogLinear";

const boats = (JSON.parse(readFileSync(join(__dirname, "../../data/sailboats.json"), "utf8")) as { boats: SailboatRow[] }).boats;

describe("fitted boat estimators", () => {
  const refit = fitAll(boats);

  it("are reproducible from data/sailboats.json", () => {
    expect(SAMPLE_SIZE).toBe(515);
    expect(refit.sampleSize).toBe(SAMPLE_SIZE);
    expect(refit.fits).toHaveLength(DIMENSION_FITS.length);
    refit.fits.forEach((f, i) => {
      const committed = DIMENSION_FITS[i];
      expect(f.target).toBe(committed?.target);
      expect(f.inputs).toEqual(committed?.inputs);
      expect(f.n).toBe(committed?.n);
      expect(f.coef).toHaveLength(committed?.coef.length ?? -1);
      f.coef.forEach((c, j) => {
        expect(c).toBeCloseTo(committed?.coef[j] ?? NaN, 9);
      });
    });
  });

  it("have the typical errors expected", () => {
    const err = (target: string, inputs: readonly string[]): number | undefined =>
      DIMENSION_FITS.find((f) => f.target === target && f.inputs.join() === inputs.join())?.typicalErrorPct;
    expect(err("lwlM", ["loaM", "designYear"])).toBeCloseTo(5.6, 1);
    expect(err("lwlM", ["loaM"])).toBeCloseTo(7.6, 1);
    expect(err("displacementKg", ["loaM", "ballastKg", "designYear", "keelType"])).toBeCloseTo(12.8, 1);
    expect(err("displacementKg", ["loaM"])).toBeCloseTo(24.5, 1);
  });
});

describe("fitLogLinear", () => {
  it("recovers y = 2·x^1.5 exactly", () => {
    const xs = [1, 2, 3, 5, 8, 13];
    const fit = fitLogLinear(
      xs.map((x) => [1, Math.log(x)]),
      xs.map((x) => 2 * x ** 1.5),
    );
    expect(fit.coef[0]).toBeCloseTo(Math.log(2), 10);
    expect(fit.coef[1]).toBeCloseTo(1.5, 10);
    expect(fit.sdLog).toBeCloseTo(0, 10);
    expect(fit.n).toBe(6);
  });
});
