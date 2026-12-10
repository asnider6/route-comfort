import { describe, expect, it } from "vitest";
import { DISCOMFORT_KINDS, DISCOMFORT_LABEL, DISCOMFORT_SOURCE, discomfortSet } from "../../src/core/discomfortSet";
import { LEVEL_RANK } from "../../src/core/discomfort";
import type { ConditionsRecord } from "../../src/core/conditions";
import type { SailAtSegment } from "../../src/core/sailPlan";
import { MODERATE, resolveThresholds, type Thresholds } from "../../src/core/thresholds";
import type { WaveKind, WaveSystem } from "../../src/core/types";
import { degToRad, knToMps } from "../../src/core/units";
import { entered } from "../../src/core/provenance";
import { PS37_PROFILE, record, type RecordOverrides } from "../helpers/records";
import { sailFor } from "../helpers/sailRecords";

/** Rated with the sail the default plan requires, as the pipeline does before smoothing. */
const rate = (r: ConditionsRecord, t: Thresholds): ReturnType<typeof discomfortSet> => discomfortSet(r, t, sailFor(r, t));

const wave = (heightM: number, periodS: number, fromDeg: number, kind: WaveKind = "primarySwell"): WaveSystem => ({
  kind,
  heightM,
  periodS,
  fromRad: degToRad(fromDeg),
});

const ROLL_S = PS37_PROFILE.rollPeriodS.value;

describe("DISCOMFORT_SOURCE", () => {
  it("names a source for every kind", () => {
    expect(Object.keys(DISCOMFORT_SOURCE)).toEqual([...DISCOMFORT_KINDS]);
    DISCOMFORT_KINDS.forEach((kind) => {
      expect(DISCOMFORT_SOURCE[kind].length).toBeGreaterThan(0);
    });
  });
});

describe("discomfortSet: shape", () => {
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

describe("roll thresholds", () => {
  const beam = (te: number) => wave(1, te, 90);
  const farBeam = (hsM: number, periodS = 12) => wave(hsM, periodS, 90);
  /** The test boat with its roll period timed at the dock, so the windows are the plain ±20% and ±40%. */
  const timed: RecordOverrides["boat"] = { ...PS37_PROFILE, rollPeriodS: entered(ROLL_S) };

  it("follows the preset and an override", () => {
    const r = record({ waves: [farBeam(1.6)] });
    expect(rate(r, resolveThresholds("conservative")).roll.level).toBe("moderate");
    expect(rate(r, MODERATE).roll.level).toBe("none");
    expect(rate(r, resolveThresholds("bold")).roll.level).toBe("none");
    expect(rate(r, resolveThresholds("moderate", { beamSwellRollHsM: 1.5 })).roll.level).toBe("moderate");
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
});

describe("heel thresholds", () => {
  const closeHauled = (kn: number): RecordOverrides => ({
    wind: { twsMps: knToMps(kn), twdRad: degToRad(45) },
    option: { boatSpeedMps: 0 },
  });
  const heelSail = (deg: number): SailAtSegment => ({
    step: 1,
    stepName: "First reef",
    heelRad: degToRad(deg),
    gustHeelRad: null,
    gustAwsMps: null,
    basis: "heel",
    reason: `Heeling about ${deg}° with the First reef in 20 kn apparent; no gust forecast; default reef point (no owner reef point set)`,
  });
  const heelOf = (sail: SailAtSegment, over: RecordOverrides = closeHauled(20), t: Thresholds = MODERATE) =>
    discomfortSet(record(over), t, sail).heel;

  it("takes a heel equal to the moderate threshold as moderate, and follows the scaled tolerance", () => {
    expect(heelOf(heelSail(15)).level).toBe("moderate");
    expect(heelOf(heelSail(18), closeHauled(20), resolveThresholds("conservative")).level).toBe("high");
    expect(heelOf(heelSail(18)).level).toBe("moderate");
  });
});
