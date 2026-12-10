import { describe, expect, it } from "vitest";
import {
  DISCOMFORT_KINDS,
  DISCOMFORT_LABEL,
  DISCOMFORT_SOURCE,
  LEVEL_RANK,
  evaluateDiscomfort,
  heelDiscomfort,
  resonanceLevel,
  type Discomfort,
  type DiscomfortKind,
} from "../../src/core/discomfort";
import { SEASICK_SOURCE } from "../../src/core/seasickness";
import type { ConditionsRecord } from "../../src/core/conditions";
import type { SailAtSegment } from "../../src/core/sailPlan";
import { MODERATE, resolveThresholds, type Thresholds } from "../../src/core/thresholds";
import type { WaveKind, WaveSystem } from "../../src/core/types";
import { degToRad, knToMps, radToDeg } from "../../src/core/units";
import { entered } from "../../src/core/provenance";
import { PS37_PROFILE, record, type RecordOverrides } from "../helpers/records";
import { sailFor } from "../helpers/sailRecords";

/** Rated with the sail the default plan requires, as the pipeline does before smoothing. */
const rate = (r: ConditionsRecord, t: Thresholds): ReturnType<typeof evaluateDiscomfort> => evaluateDiscomfort(r, t, sailFor(r, t));

const wave = (heightM: number, periodS: number, fromDeg: number, kind: WaveKind = "primarySwell"): WaveSystem => ({
  kind,
  heightM,
  periodS,
  fromRad: degToRad(fromDeg),
});

/** Heading is 0, so 0° is ahead, 90° the beam, 180° astern. Wind from ahead by default. */
const of = (kind: DiscomfortKind, over: RecordOverrides = {}): Discomfort => rate(record(over), MODERATE)[kind];

const ROLL_S = PS37_PROFILE.rollPeriodS.value;
const RUNNING: RecordOverrides["wind"] = { twsMps: 8, twdRad: Math.PI };

describe("DISCOMFORT_SOURCE", () => {
  it("names a source for every kind", () => {
    expect(Object.keys(DISCOMFORT_SOURCE)).toEqual([...DISCOMFORT_KINDS]);
    DISCOMFORT_KINDS.forEach((kind) => {
      expect(DISCOMFORT_SOURCE[kind].length).toBeGreaterThan(0);
    });
  });
});

describe("evaluateDiscomfort: shape", () => {
  it("has the five kinds in order, with labels and level ranks", () => {
    expect(DISCOMFORT_KINDS).toEqual(["seasickness", "slamming", "roll", "heel", "confusedSea"]);
    expect(DISCOMFORT_LABEL.roll).toBe("rolling");
    expect(DISCOMFORT_LABEL.confusedSea).toBe("confused sea");
    expect(LEVEL_RANK).toEqual({
      unknown: 0,
      none: 0,
      low: 1,
      moderate: 2,
      high: 3,
    });
    const set = rate(record(), MODERATE);
    expect(Object.keys(set)).toEqual([...DISCOMFORT_KINDS]);
  });

  it("gives every rated level a reason with numbers", () => {
    const set = rate(
      record({
        wind: { twsMps: knToMps(25), twdRad: 0 },
        waves: [wave(4, 7, 0), wave(1.6, 9, 90, "windSea")],
      }),
      MODERATE,
    );
    const rated = DISCOMFORT_KINDS.map((k) => set[k]).filter((d) => d.level !== "none" && d.level !== "unknown");
    expect(rated.length).toBeGreaterThanOrEqual(3);
    rated.forEach((d) => {
      expect(d.reason).toMatch(/\d/);
    });
  });
});

describe("seasickness", () => {
  it("reproduces the checked values: low, moderate, high", () => {
    const low = of("seasickness", { waves: [wave(2.73, 10.3, 0)] });
    const mod = of("seasickness", { waves: [wave(4, 10.3, 0)] });
    const high = of("seasickness", { waves: [wave(4, 7, 0)] });
    expect(low.pct).toBeCloseTo(7.748, 2);
    expect(low.level).toBe("low");
    expect(mod.pct).toBeCloseTo(11.353, 2);
    expect(mod.level).toBe("moderate");
    expect(high.pct).toBeCloseTo(34.902, 2);
    expect(high.level).toBe("high");
    expect(DISCOMFORT_SOURCE.seasickness).toBe(SEASICK_SOURCE);
    expect(low.judgement).toBe(false);
  });

  it("names the largest contributor with its numbers", () => {
    const d = of("seasickness", { waves: [wave(2.73, 10.3, 0)] });
    expect(d.reason).toMatch(/^About 8% of an unadapted crew seasick within 2 h/);
    expect(d.reason).toContain("2.7 m primary swell");
    expect(d.reason).toContain("Hz");
    expect(d.reason).toContain("m/s²");
  });

  it("is none, with the percentage, below the low threshold", () => {
    // 4 m at 10.3 s is 11%; 1 m is about 2.8%, so shrink until below 2%.
    const d = of("seasickness", { waves: [wave(0.6, 10.3, 0)] });
    expect(d.pct).toBeLessThan(MODERATE.seasickLowPct);
    expect(d.level).toBe("none");
    expect(d.reason).toContain("below");
  });

  it("ignores a system shorter than 2 x LWL", () => {
    const d = of("seasickness", { waves: [wave(1, 3, 0)] });
    expect(d.level).toBe("none");
    expect(d.pct).toBeUndefined();
    expect(d.reason).toContain("No waves long enough to move the whole boat");
  });

  it("is none, not unknown, when every system is below the minimum height", () => {
    expect(of("seasickness", { waves: [wave(0.2, 10, 0)] }).level).toBe("none");
    expect(of("seasickness", { waves: [] }).level).toBe("unknown");
  });

  it("takes a value equal to a threshold into the higher band", () => {
    const set = rate(record({ waves: [wave(2.73, 10.3, 0)] }), {
      ...MODERATE,
      seasickLowPct: 100,
      seasickModeratePct: 100,
      seasickHighPct: 100,
    });
    expect(set.seasickness.level).toBe("none");
    const pct = of("seasickness", { waves: [wave(2.73, 10.3, 0)] }).pct ?? 0;
    const exact = rate(record({ waves: [wave(2.73, 10.3, 0)] }), {
      ...MODERATE,
      seasickLowPct: pct,
      seasickModeratePct: 1000,
      seasickHighPct: 1000,
    });
    expect(exact.seasickness.level).toBe("low");
  });

  it("takes a value equal to the moderate or high threshold into that band", () => {
    const swell = [wave(2.73, 10.3, 0)];
    const pct = of("seasickness", { waves: swell }).pct ?? 0;
    const at = (over: Partial<typeof MODERATE>) => rate(record({ waves: swell }), { ...MODERATE, ...over }).seasickness.level;
    expect(at({ seasickModeratePct: pct, seasickHighPct: 1000 })).toBe("moderate");
    expect(at({ seasickHighPct: pct })).toBe("high");
  });

  it("combines systems: more than either alone, less than their sum", () => {
    const a = wave(2.73, 10.3, 0);
    const b = wave(2.5, 8, 20, "secondarySwell");
    const pa = of("seasickness", { waves: [a] }).pct ?? 0;
    const pb = of("seasickness", { waves: [b] }).pct ?? 0;
    const both = of("seasickness", { waves: [a, b] }).pct ?? 0;
    expect(both).toBeGreaterThan(Math.max(pa, pb));
    expect(both).toBeLessThan(pa + pb);
  });

  it("never shows or stores more than 100% of the crew, and keeps the level", () => {
    // An 8 m head sea at 6 s, met at 4 m/s: the dose model runs past 100% (about 113%).
    const d = rate(record({ waves: [wave(8, 6, 0)], option: { boatSpeedMps: 4 } }), MODERATE).seasickness;
    expect(d.level).toBe("high");
    expect(d.pct).toBe(100);
    expect(d.reason).toMatch(/^About 100% of an unadapted crew/);
  });

  it("says when every system rides with the boat, with its numbers, not that no wave is long enough", () => {
    const celerity = (9.80665 * 6) / (2 * Math.PI);
    const d = rate(record({ waves: [wave(1.5, 6, 180)], option: { boatSpeedMps: celerity } }), MODERATE).seasickness;
    expect(d.level).toBe("none");
    expect(d.reason).not.toContain("long enough");
    expect(d.reason).toBe("1.5 m primary swell at 6 s is riding with the boat, so it does not lift and drop it");
  });

  it("says when no system reaches the minimum height, with that height", () => {
    const d = of("seasickness", { waves: [wave(0.2, 10, 0)] });
    expect(d.reason).toBe(`No wave system of ${MODERATE.minSystemHsM} m or more`);
  });

  it("is unknown without a breakdown", () => {
    const none = of("seasickness", { waves: null });
    expect(none.level).toBe("unknown");
    expect(none.reason).toBe("No wave forecast here");
    expect(none.pct).toBeUndefined();
    const combined = of("seasickness", { waves: null, combinedHsM: 2.4 });
    expect(combined.level).toBe("unknown");
    expect(combined.reason).toBe("2.4 m combined sea, direction and period unknown");
  });
});

describe("a combined sea with no breakdown", () => {
  it.each(["seasickness", "slamming", "roll", "confusedSea"] as const)("leaves %s unknown, with the height", (kind) => {
    const d = of(kind, { waves: null, combinedHsM: 2.4 });
    expect(d.level).toBe("unknown");
    expect(d.reason).toBe("2.4 m combined sea, direction and period unknown");
  });

  it("leaves the heel to the wind, which it does not need waves for", () => {
    expect(of("heel", { waves: null, combinedHsM: 2.4 }).level).not.toBe("unknown");
  });
});

describe("slamming", () => {
  it("is none when the sea is too long to slam", () => {
    const d = of("slamming", { waves: [wave(1.4, 4, 0)] });
    expect(d.level).toBe("none");
  });

  it("is moderate at r = 0.83, high above r = 1", () => {
    const m = of("slamming", { waves: [wave(1.4, 3.2, 0)] });
    expect(m.level).toBe("moderate");
    expect(m.reason).toContain("0.83");
    expect(m.reason).toContain("estimated as half the draft");
    expect(of("slamming", { waves: [wave(1.8, 3.2, 0)] }).level).toBe("high");
  });

  it("is low between the low and moderate ratios", () => {
    expect(of("slamming", { waves: [wave(1, 3.2, 0)] }).level).toBe("low");
  });

  it("counts bow seas but not beam seas", () => {
    expect(of("slamming", { waves: [wave(1.4, 3.2, 55)] }).level).toBe("moderate");
    const beam = of("slamming", { waves: [wave(1.8, 3.2, 90)] });
    expect(beam.level).toBe("none");
    expect(beam.reason).toBe("No head or bow seas of a length that makes the bow slam");
  });

  it("uses the worst system", () => {
    const d = of("slamming", {
      waves: [wave(1, 3.2, 0), wave(1.8, 3.2, 20, "windSea")],
    });
    expect(d.level).toBe("high");
    expect(d.reason).toContain("wind sea");
  });

  it("is none for a head sea shorter than half the waterline length", () => {
    // 1.4 s is 3 m long, 0.36 x LWL.
    expect(of("slamming", { waves: [wave(1, 1.4, 0)] }).level).toBe("none");
  });

  it("is unknown without a breakdown", () => {
    expect(of("slamming", { waves: null }).level).toBe("unknown");
  });
});

describe("roll", () => {
  const beam = (te: number) => wave(1, te, 90);
  /** The test boat with its roll period timed at the dock, so the windows are the plain ±20% and ±40%. */
  const timed: RecordOverrides["boat"] = { ...PS37_PROFILE, rollPeriodS: entered(ROLL_S) };

  describe("with an estimated roll period", () => {
    it("widens the high window, so a sea 30% off the estimate still reads high and says why", () => {
      const d = of("roll", { waves: [beam(1.3 * ROLL_S)] });
      expect(d.level).toBe("high");
      expect(d.reason).toContain("high within 32%, moderate within 47%, wider because the roll period is estimated");
    });

    it("widens the moderate window to 47%", () => {
      expect(of("roll", { waves: [beam(1.45 * ROLL_S)] }).level).toBe("moderate");
      expect(of("roll", { waves: [beam(1.5 * ROLL_S)] }).level).toBe("none");
    });

    it("keeps the plain windows when the roll period was timed", () => {
      const d = of("roll", { boat: timed, waves: [beam(1.3 * ROLL_S)] });
      expect(d.level).toBe("moderate");
      expect(d.reason).toContain("(high within 20%, moderate within 40%)");
    });
  });

  it("is high when a beam sea is at the roll period", () => {
    const d = of("roll", { waves: [beam(ROLL_S)] });
    expect(d.level).toBe("high");
    expect(d.reason).toContain("estimated");
    expect(d.judgement).toBe(false);
  });

  describe("a beam sea away from the roll period", () => {
    const farBeam = (hsM: number, periodS = 12) => wave(hsM, periodS, 90);

    it("is moderate from beamSwellRollHsM, with height, period and a note that it is away from the roll period", () => {
      const d = of("roll", { waves: [farBeam(2)] });
      expect(d.level).toBe("moderate");
      expect(d.judgement).toBe(true);
      expect(d.reason).toContain("primary swell on the starboard beam");
      expect(d.reason).toContain("2 m at 12 s");
      expect(d.reason).toContain("away from the");
      expect(d.reason).toContain("roll period");
      expect(d.reason).toContain("from 2 m");
    });

    it("is none below it, and for a bow, quarter or following sea of the same height", () => {
      expect(of("roll", { waves: [farBeam(1.9)] }).level).toBe("none");
      expect(of("roll", { waves: [wave(2.5, 12, 0)] }).level).toBe("none");
      expect(of("roll", { waves: [wave(2.5, 12, 135)] }).level).toBe("none");
    });

    it("leaves a resonant sea to the resonance rule, which can still be high", () => {
      const d = of("roll", { waves: [wave(2.5, ROLL_S, 90)] });
      expect(d.level).toBe("high");
      expect(d.reason).toContain("encounter period");
    });

    it("follows the preset and an override", () => {
      const r = record({ waves: [farBeam(1.6)] });
      expect(rate(r, resolveThresholds("conservative")).roll.level).toBe("moderate");
      expect(rate(r, MODERATE).roll.level).toBe("none");
      expect(rate(r, resolveThresholds("bold")).roll.level).toBe("none");
      expect(rate(r, resolveThresholds("moderate", { beamSwellRollHsM: 1.5 })).roll.level).toBe("moderate");
    });
  });

  it("is moderate at 1.3 x a timed roll period, none at 2 x", () => {
    expect(of("roll", { boat: timed, waves: [beam(1.3 * ROLL_S)] }).level).toBe("moderate");
    expect(of("roll", { boat: timed, waves: [beam(1.5 * ROLL_S)] }).level).toBe("none");
    const far = of("roll", { boat: timed, waves: [beam(2 * ROLL_S)] });
    expect(far.level).toBe("none");
    expect(far.reason).toContain("No beam or quarter seas near the roll period");
  });

  it("takes the moderate band from rollModerateWindowFactor: 3 widens it, 1 leaves no band beyond high", () => {
    const r = record({ boat: timed, waves: [beam(1.5 * ROLL_S)] });
    expect(rate(r, resolveThresholds("moderate", { rollModerateWindowFactor: 3 })).roll.level).toBe("moderate");
    expect(rate(r, MODERATE).roll.level).toBe("none");
    const edge = record({ boat: timed, waves: [beam(1.3 * ROLL_S)] });
    expect(rate(edge, resolveThresholds("moderate", { rollModerateWindowFactor: 1 })).roll.level).toBe("none");
  });

  it("says the moderate window in the reason from the threshold", () => {
    const r = record({ boat: timed, waves: [beam(1.5 * ROLL_S)] });
    const d = rate(r, resolveThresholds("moderate", { rollModerateWindowFactor: 3 })).roll;
    expect(d.reason).toContain("moderate within 60%");
  });

  it("is high for a quarter sea at the roll period, naming the side", () => {
    // Overtaking a quarter sea at 1 m/s, Te = T²/(T − a) with a = V·|cos μ|/c₁ (c = c₁·T); pick T so that Te is the roll period.
    const a = (1 * Math.cos(degToRad(45))) / (9.80665 / (2 * Math.PI));
    const periodS = (ROLL_S + Math.sqrt(ROLL_S ** 2 - 4 * a * ROLL_S)) / 2;
    const d = of("roll", { waves: [wave(1, periodS, 135)], option: { boatSpeedMps: 1 } });
    expect(d.level).toBe("high");
    expect(d.reason).toContain("quarter");
  });

  it("is moderate, as judgement, for a big following swell on a broad reach", () => {
    // True wind from 135° off the bow is a broad reach.
    const d = of("roll", { wind: { twsMps: 8, twdRad: degToRad(135) }, waves: [wave(3, 10, 180)] });
    expect(d.level).toBe("moderate");
    expect(d.judgement).toBe(true);
  });

  it("is none for the same swell on a close reach", () => {
    expect(of("roll", { wind: { twsMps: 8, twdRad: degToRad(70) }, waves: [wave(3, 10, 180)] }).level).toBe("none");
  });

  it("ignores a head sea whose encounter period is the roll period", () => {
    // Head sea at 2.5 m/s: Te = T^2 / (T + 1.603); T = 3.87 s gives Te = the roll period.
    const waves = [wave(1, 3.87, 0)];
    const te = record({ waves }).waves?.[0]?.teOverRoll ?? 0;
    expect(te).toBeCloseTo(1, 1);
    expect(of("roll", { waves }).level).toBe("none");
  });

  it("is moderate, as judgement, for a big quarter swell on a run", () => {
    // 135 degrees off the bow is a quarter sea.
    const w = [wave(3, 10, 135)];
    expect(record({ waves: w }).waves?.[0]?.angleClass).toBe("quarter");
    const d = of("roll", { wind: RUNNING, waves: w });
    expect(d.level).toBe("moderate");
    expect(d.judgement).toBe(true);
    expect(d.reason).toContain("rolly downwind");
  });

  it("is moderate, as judgement, for a big following swell on a run", () => {
    const d = of("roll", { wind: RUNNING, waves: [wave(3, 10, 180)] });
    expect(d.level).toBe("moderate");
    expect(d.judgement).toBe(true);
  });

  it("is unknown, not none, for a big following sea with no wind forecast", () => {
    const d = of("roll", {
      wind: { twsMps: null, twdRad: null },
      waves: [wave(3, 10, 180)],
    });
    expect(d.level).toBe("unknown");
    expect(d.reason).toBe("3 m primary swell astern; no wind forecast, so point of sail unknown");
  });

  it("is none with no wind forecast when no big following sea could matter", () => {
    expect(
      of("roll", {
        wind: { twsMps: null, twdRad: null },
        waves: [wave(1.5, 10, 180)],
      }).level,
    ).toBe("none");
  });

  it("is none for the same swell when not on a run, or when small", () => {
    expect(of("roll", { waves: [wave(3, 10, 180)] }).level).toBe("none");
    expect(of("roll", { wind: RUNNING, waves: [wave(1.5, 10, 180)] }).level).toBe("none");
  });

  it("does not call a big beam sea rolly downwind: its reason is the beam sea's, not the run's", () => {
    const d = of("roll", { wind: RUNNING, waves: [wave(3, 10, 90)] });
    expect(d.reason).toContain("away from the");
    expect(d.reason).not.toContain("downwind run");
  });

  it("is unknown without a breakdown", () => {
    expect(of("roll", { waves: null }).level).toBe("unknown");
  });
});

describe("heel", () => {
  const closeHauled = (kn: number): RecordOverrides => ({
    wind: { twsMps: knToMps(kn), twdRad: degToRad(45) },
    option: { boatSpeedMps: 0 },
  });
  const heelSail = (deg: number, over: Partial<SailAtSegment> = {}): SailAtSegment => ({
    step: 1,
    stepName: "First reef",
    heelRad: degToRad(deg),
    gustHeelRad: null,
    gustAwsMps: null,
    basis: "heel",
    reason: `Heeling about ${deg}° with the First reef in 20 kn apparent; no gust forecast; default reef point (no owner reef point set)`,
    ...over,
  });
  const heelOf = (sail: SailAtSegment, over: RecordOverrides = closeHauled(20), t: Thresholds = MODERATE): Discomfort =>
    evaluateDiscomfort(record(over), t, sail).heel;

  it("is high when the heel is above the tolerance, with the sail's reason", () => {
    const sail = heelSail(23);
    const d = heelOf(sail);
    expect(d.level).toBe("high");
    expect(d.reason).toBe(sail.reason);
  });

  it("is moderate at 16°, low at 8°, each with the sail's reason", () => {
    const moderate = heelSail(16);
    const low = heelSail(8);
    expect(heelOf(moderate)).toMatchObject({ level: "moderate", reason: moderate.reason });
    expect(heelOf(low)).toMatchObject({ level: "low", reason: low.reason });
  });

  it("takes a heel equal to the moderate threshold as moderate, and follows the scaled tolerance", () => {
    expect(heelOf(heelSail(15)).level).toBe("moderate");
    expect(heelOf(heelSail(18), closeHauled(20), resolveThresholds("conservative")).level).toBe("high");
    expect(heelOf(heelSail(18)).level).toBe("moderate");
  });

  it("is moderate at the tolerance itself, high only above it, and none with no heel", () => {
    const tolerance = radToDeg(MODERATE.heelToleranceRad);
    expect(heelOf(heelSail(tolerance)).level).toBe("moderate");
    expect(heelOf(heelSail(tolerance + 0.1)).level).toBe("high");
    expect(heelOf(heelSail(0)).level).toBe("none");
  });

  it("reads the sail's heel on a close reach, and names a broad reach when it is downwind", () => {
    const closeReach = of("heel", { wind: { twsMps: knToMps(14), twdRad: degToRad(70) }, option: { boatSpeedMps: 2.5 } });
    expect(["low", "moderate", "high"]).toContain(closeReach.level);
    const broad = record({ wind: { twsMps: knToMps(27), twdRad: degToRad(135) } });
    const downwind = heelDiscomfort(
      broad,
      MODERATE,
      heelSail(0, { basis: "downwind", heelRad: null, reason: "Broad reaching in 27 kn true (judgement)" }),
    );
    expect(downwind.level).toBe("none");
    expect(downwind.reason).toContain("on a broad reach");
  });

  it("is none when motoring in a known wind, and unknown when motoring with no wind forecast", () => {
    const motoring = { mode: "motoring" as const };
    const sail = heelSail(0, { basis: "motoring", heelRad: null, reason: "Motoring: no sails up" });
    expect(heelDiscomfort({ ...record(closeHauled(20)), ...motoring }, MODERATE, sail)).toMatchObject({ level: "none" });
    expect(heelDiscomfort({ ...record(closeHauled(20)), ...motoring, wind: null }, MODERATE, sail)).toMatchObject({
      level: "unknown",
      reason: "No wind forecast here",
    });
  });

  it("is none downwind, naming the point of sail", () => {
    const sail = heelSail(0, {
      basis: "downwind",
      heelRad: null,
      reason: "Running in 27 kn true, above the 25 kn downwind reef point (judgement)",
    });
    const d = heelOf(sail, { wind: { twsMps: knToMps(27), twdRad: Math.PI } });
    expect(d.level).toBe("none");
    expect(d.reason).toContain("running");
    expect(d.reason).toContain(sail.reason);
  });

  it("is none when motoring: no sails up", () => {
    const sail: SailAtSegment = {
      step: null,
      stepName: null,
      heelRad: null,
      gustHeelRad: null,
      gustAwsMps: null,
      basis: "motoring",
      reason: "Motoring: no sails up",
    };
    expect(heelOf(sail)).toMatchObject({ level: "none", reason: "Motoring: no sails up" });
  });

  it("is unknown with no wind, and always judgement", () => {
    const r = record({ wind: { twsMps: null, twdRad: null } });
    const u = evaluateDiscomfort(r, MODERATE, sailFor(r)).heel;
    expect(u.level).toBe("unknown");
    expect(u.reason).toBe("No wind forecast here");
    expect(u.judgement).toBe(true);
    expect(heelOf(heelSail(23)).judgement).toBe(true);
  });

  it("reads the required sail in the pipeline: a working plan close-hauled in 27 kn is not high", () => {
    const d = of("heel", closeHauled(27));
    expect(["low", "moderate"]).toContain(d.level);
    expect(d.reason).toMatch(/reef/);
  });

  it("does not depend on waves", () => {
    expect(of("heel", { ...closeHauled(27), waves: null }).level).toBe(of("heel", closeHauled(27)).level);
  });
});

describe("confused sea", () => {
  it("is moderate for two systems of at least 1 m, 90 degrees apart", () => {
    const d = of("confusedSea", {
      waves: [wave(1.2, 8, 0), wave(1.1, 6, 90, "windSea")],
    });
    expect(d.level).toBe("moderate");
    expect(d.judgement).toBe(true);
    expect(d.reason).toContain("90°");
  });

  it("is high when both are at least 1.5 x the minimum", () => {
    expect(
      of("confusedSea", {
        waves: [wave(1.6, 8, 0), wave(1.5, 6, 90, "windSea")],
      }).level,
    ).toBe("high");
  });

  it("is none when the directions are 30 degrees apart or one is small", () => {
    const close = of("confusedSea", {
      waves: [wave(1.6, 8, 0), wave(1.5, 6, 30, "windSea")],
    });
    expect(close.level).toBe("none");
    expect(close.reason).toContain("No two wave systems crossing");
    expect(of("confusedSea", { waves: [wave(1.6, 8, 0), wave(0.8, 6, 90)] }).level).toBe("none");
  });

  it("is unknown without a breakdown", () => {
    expect(of("confusedSea", { waves: null }).level).toBe("unknown");
  });
});

describe("resonanceLevel", () => {
  const windows = { high: 0.25, moderate: 0.5 };
  it("takes a gap exactly at a window edge into that window, and just beyond it into the next", () => {
    expect(resonanceLevel(2, 8, windows)).toBe("high");
    expect(resonanceLevel(2.01, 8, windows)).toBe("moderate");
    expect(resonanceLevel(4, 8, windows)).toBe("moderate");
    expect(resonanceLevel(4.01, 8, windows)).toBe("none");
  });
});
