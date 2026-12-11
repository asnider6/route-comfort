import { describe, expect, it } from "vitest";
import { rollWindows, SEA_STATE_MODERATE } from "@route-comfort/sea-state";
import { HEEL_MODERATE } from "@route-comfort/sail-plan";
import { APP_MODERATE, MODERATE, RETIRED_THRESHOLDS, resolveThresholds, SCALED_KEYS, type Thresholds } from "../../src/core/thresholds";
import { degToRad, knToMps } from "@route-comfort/kernel";

describe("rollWindows", () => {
  it("leaves an estimate's windows alone when the uncertainty is 0", () => {
    expect(rollWindows(resolveThresholds("moderate", { rollEstimateUncertainty: 0 }), true)).toEqual({ high: 0.2, moderate: 0.4 });
  });

  it("is the same in every preset: the uncertainty is about the estimate, not the crew", () => {
    expect(resolveThresholds("conservative").rollEstimateUncertainty).toBe(0.25);
    expect(resolveThresholds("bold").rollEstimateUncertainty).toBe(0.25);
  });
});

describe("MODERATE", () => {
  it("uses the wind and gust limits in m/s", () => {
    expect(MODERATE.windWarningMps).toBeCloseTo(knToMps(30), 9);
    expect(MODERATE.gustWarningMps).toBeCloseTo(knToMps(35), 9);
  });

  it("uses the sea limits", () => {
    expect(MODERATE).toMatchObject({
      headCautionHsM: 1.5,
      headWarningHsM: 2.5,
      beamCautionHsM: 2,
      beamWarningHsM: 3,
      surfSpeedRatio: 0.6,
      surfCautionSteepness: 0.05,
      followingWarningHsM: 3,
      crossSeaMinHsM: 1.0,
      rollWindow: 0.2,
      minSystemHsM: 0.3,
      ridingWithWavesEpsilon: 0.1,
      motionMinHsM: 1,
      rollModerateWindowFactor: 2,
      rollEstimateUncertainty: 0.25,
    });
    expect(MODERATE.crossSeaMinAngleRad).toBeCloseTo(degToRad(60), 12);
  });

  it("composes parts with pairwise disjoint keys, so the spread cannot overwrite one", () => {
    const parts = { seaState: SEA_STATE_MODERATE, heel: HEEL_MODERATE, app: APP_MODERATE };
    const keys = Object.values(parts).map((part) => Object.keys(part));
    const all = keys.flat();
    expect(new Set(all).size).toBe(all.length);
    expect(Object.keys(MODERATE).sort()).toEqual([...all].sort());
  });
});

describe("resolveThresholds", () => {
  it("returns moderate unchanged for the moderate preset", () => {
    expect(resolveThresholds("moderate")).toEqual(MODERATE);
  });

  it("scales Hs limits by 0.75 (conservative) and 1.25 (bold)", () => {
    expect(resolveThresholds("conservative").headWarningHsM).toBeCloseTo(1.875, 12);
    expect(resolveThresholds("bold").headWarningHsM).toBeCloseTo(3.125, 12);
  });

  it("scales wind, gust and steepness limits too", () => {
    const c = resolveThresholds("conservative");
    expect(c.windWarningMps).toBeCloseTo(0.75 * knToMps(30), 9);
    expect(c.gustWarningMps).toBeCloseTo(0.75 * knToMps(35), 9);
    expect(c.surfCautionSteepness).toBeCloseTo(0.0375, 12);
    expect(c.crossSeaMinHsM).toBeCloseTo(0.75, 12);
  });

  it("keeps angles, the surf ratio, the roll window, minSystemHs and epsilon fixed", () => {
    for (const preset of ["conservative", "bold"] as const) {
      const t = resolveThresholds(preset);
      expect(t.crossSeaMinAngleRad).toBe(MODERATE.crossSeaMinAngleRad);
      expect(t.surfSpeedRatio).toBe(MODERATE.surfSpeedRatio);
      expect(t.rollWindow).toBe(MODERATE.rollWindow);
      expect(t.minSystemHsM).toBe(MODERATE.minSystemHsM);
      expect(t.ridingWithWavesEpsilon).toBe(MODERATE.ridingWithWavesEpsilon);
    }
  });

  it("scales exactly the wind, gust, Hs and steepness fields", () => {
    const scaled = new Set<keyof Thresholds>(SCALED_KEYS);
    const c = resolveThresholds("conservative");
    for (const key of Object.keys(MODERATE) as (keyof Thresholds)[]) {
      const ratio = Math.round((c[key] / MODERATE[key]) * 1e9) / 1e9;
      expect([key, ratio]).toEqual([key, scaled.has(key) ? 0.75 : 1]);
    }
  });

  it("scales every scaled key by 1 for moderate and 1.25 for bold, and leaves the rest alone", () => {
    const scaled = new Set<keyof Thresholds>(SCALED_KEYS);
    const factors = { moderate: 1, bold: 1.25 } as const;
    for (const [preset, factor] of Object.entries(factors) as [keyof typeof factors, number][]) {
      const t = resolveThresholds(preset);
      for (const key of Object.keys(MODERATE) as (keyof Thresholds)[]) {
        expect([preset, key, t[key]]).toEqual([preset, key, scaled.has(key) ? MODERATE[key] * factor : MODERATE[key]]);
      }
    }
  });

  it("rejects a seasickness limit above 100 percent, which a capped incidence could never reach", () => {
    expect(() => resolveThresholds("moderate", { seasickHighPct: 101 })).toThrow(/seasickHighPct.*at most 100/);
    expect(() => resolveThresholds("moderate", { seasickLowPct: 150 })).toThrow(/seasickLowPct/);
    expect(resolveThresholds("moderate", { seasickHighPct: 100 }).seasickHighPct).toBe(100);
  });

  it("gives these bold values, written out", () => {
    const bold = resolveThresholds("bold");
    expect(bold.headWarningHsM).toBe(3.125);
    expect(bold.surfCautionSteepness).toBeCloseTo(0.0625, 12);
    expect(bold.windWarningMps).toBeCloseTo(knToMps(37.5), 12);
    expect(bold.seasickHighPct).toBe(37.5);
    expect(bold.seasickLowPct).toBe(2.5);
  });

  it("lets an override win over the preset value", () => {
    const t = resolveThresholds("conservative", { headWarningHsM: 4, windWarningMps: 10 });
    expect(t.headWarningHsM).toBe(4);
    expect(t.windWarningMps).toBe(10);
    expect(t.headCautionHsM).toBeCloseTo(1.125, 12);
  });

  it("does not mutate MODERATE", () => {
    resolveThresholds("bold", { surfCautionSteepness: 1 });
    expect(MODERATE.surfCautionSteepness).toBe(0.05);
    expect(MODERATE.headWarningHsM).toBe(2.5);
  });

  it.each([0, -0.1, NaN, Infinity])("rejects ridingWithWavesEpsilon override %s", (eps) => {
    expect(() => resolveThresholds("moderate", { ridingWithWavesEpsilon: eps })).toThrow(RangeError);
  });

  it.each([NaN, -1, Infinity])("rejects a %s override of any threshold", (v) => {
    expect(() => resolveThresholds("moderate", { windWarningMps: v })).toThrow(RangeError);
    expect(() => resolveThresholds("moderate", { minSystemHsM: v })).toThrow(RangeError);
  });

  it("lists the retired v1 threshold names, and rejects each as an override", () => {
    expect(RETIRED_THRESHOLDS).toEqual([
      "windCautionMps",
      "headCautionSteepness",
      "beamWarningSteepness",
      "followingWarningSteepness",
      "steepCaution",
      "steepWarning",
      "seasickMinHz",
      "seasickMaxHz",
      "seasickMinHsM",
      "heelModerateAwsMps",
      "heelHighAwsMps",
    ]);
    for (const name of RETIRED_THRESHOLDS) {
      expect(name in MODERATE).toBe(false);
      expect(() => resolveThresholds("moderate", { [name]: 1 })).toThrow(name);
    }
  });

  it("rejects an override of the retired apparent-wind heel limits", () => {
    expect(RETIRED_THRESHOLDS).toContain("heelHighAwsMps");
    expect(() => resolveThresholds("moderate", { heelHighAwsMps: 10 } as unknown as Partial<Thresholds>)).toThrow(
      /unknown threshold "heelHighAwsMps"/,
    );
  });

  it("rejects an unknown threshold name", () => {
    const typo = { windCuationMps: 5 } as unknown as Partial<Thresholds>;
    expect(() => resolveThresholds("moderate", typo)).toThrow(/windCuationMps/);
  });

  it("ignores an override explicitly set to undefined", () => {
    const overrides: Partial<Record<keyof Thresholds, number | undefined>> = { windWarningMps: undefined };
    expect(resolveThresholds("moderate", overrides as Partial<Thresholds>).windWarningMps).toBe(MODERATE.windWarningMps);
  });

  describe("hazard and discomfort thresholds", () => {
    it("has the moderate values from the brief", () => {
      expect(MODERATE).toMatchObject({
        knockdownLoaRatio: 0.3,
        envelopeCautionHsFraction: 0.75,
        envelopeCautionBeaufortMargin: 1,
        seasickMinWavelengthLwlRatio: 2,
        seasickLowPct: 2,
        seasickModeratePct: 10,
        seasickHighPct: 30,
        slamMinWavelengthLwlRatio: 0.5,
        slamMaxWavelengthLwlRatio: 2,
        slamLowRatio: 0.5,
        slamModerateRatio: 0.75,
        slamHighRatio: 1,
        rollyDownwindHsM: 2,
        beamSwellRollHsM: 2,
        wetMinHsM: 1,
        confusedHighFactor: 1.5,
      });
      expect(MODERATE.breakingSteepness).toBe(0.04);
      expect(MODERATE.wetAwsMps).toBeCloseTo(knToMps(15), 12);
    });

    it("keeps published limits fixed and scales the tolerance ones (conservative)", () => {
      const c = resolveThresholds("conservative");
      expect(c.breakingSteepness).toBe(MODERATE.breakingSteepness);
      expect(c.knockdownLoaRatio).toBe(MODERATE.knockdownLoaRatio);
      expect(c.heelToleranceRad).toBeCloseTo(degToRad(15), 9);
      expect(c.heelModerateRad).toBe(MODERATE.heelModerateRad);
      expect(c.seasickHighPct).toBeCloseTo(22.5, 12);
    });

    it("lets an override win", () => {
      expect(resolveThresholds("moderate", { knockdownLoaRatio: 0.35 }).knockdownLoaRatio).toBe(0.35);
    });

    it("lists every key that a preset does not scale, so scaling is a deliberate choice", () => {
      const scaled = new Set<keyof Thresholds>(SCALED_KEYS);
      const fixed = (Object.keys(MODERATE) as (keyof Thresholds)[]).filter((k) => !scaled.has(k)).sort();
      expect(fixed).toEqual(
        [
          "crossSeaMinAngleRad",
          "surfSpeedRatio",
          "rollWindow",
          "rollModerateWindowFactor",
          "rollEstimateUncertainty",
          "minSystemHsM",
          "motionMinHsM",
          "ridingWithWavesEpsilon",
          "knockdownLoaRatio",
          "breakingSteepness",
          "envelopeCautionHsFraction",
          "envelopeCautionBeaufortMargin",
          "seasickMinWavelengthLwlRatio",
          "slamMinWavelengthLwlRatio",
          "slamMaxWavelengthLwlRatio",
          "confusedHighFactor",
          "discomfortBrieflyShare",
          "discomfortMostShare",
          "heelModerateRad",
          "gustMarginRad",
        ].sort(),
      );
    });
  });
});

describe("sail plan heel thresholds", () => {
  it("scales heelToleranceRad by preset: 15°, 20°, 25°", () => {
    expect(resolveThresholds("conservative").heelToleranceRad).toBeCloseTo(degToRad(15), 12);
    expect(resolveThresholds("moderate").heelToleranceRad).toBeCloseTo(degToRad(20), 12);
    expect(resolveThresholds("bold").heelToleranceRad).toBeCloseTo(degToRad(25), 12);
  });

  it("keeps heelModerateRad (15°) and gustMarginRad (5°) the same in every preset", () => {
    for (const preset of ["conservative", "moderate", "bold"] as const) {
      const t = resolveThresholds(preset);
      expect(t.heelModerateRad).toBeCloseTo(degToRad(15), 12);
      expect(t.gustMarginRad).toBeCloseTo(degToRad(5), 12);
    }
  });
});
