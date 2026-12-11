import { describe, expect, it } from "vitest";
import { HEEL_LABEL, HEEL_SOURCE, heelDiscomfort } from "../src/heelDiscomfort";
import { type Discomfort } from "@route-comfort/sea-state";
import type { SailAtSegment } from "../src/sailPlan";
import { HEEL_MODERATE as MODERATE, type HeelThresholds as Thresholds } from "../src/heelThresholds";
import { degToRad, knToMps, radToDeg } from "@route-comfort/kernel";
import { record, type RecordOverrides } from "@route-comfort/sea-state/test-support";
import { sailFor } from "./support";

describe("heelDiscomfort", () => {
  /** Rated with the sail the default plan requires, as the pipeline does before smoothing. */
  const of = (over: RecordOverrides = {}): Discomfort => {
    const r = record(over);
    return heelDiscomfort(r, MODERATE, sailFor(r));
  };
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
    heelDiscomfort(record(over), t, sail);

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

  it("is moderate at the tolerance itself, high only above it, and none with no heel", () => {
    const tolerance = radToDeg(MODERATE.heelToleranceRad);
    expect(heelOf(heelSail(tolerance)).level).toBe("moderate");
    expect(heelOf(heelSail(tolerance + 0.1)).level).toBe("high");
    expect(heelOf(heelSail(0)).level).toBe("none");
  });

  it("reads the sail's heel on a close reach, and names a broad reach when it is downwind", () => {
    const closeReach = of({ wind: { twsMps: knToMps(14), twdRad: degToRad(70) }, option: { boatSpeedMps: 2.5 } });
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
    const u = heelDiscomfort(r, MODERATE, sailFor(r));
    expect(u.level).toBe("unknown");
    expect(u.reason).toBe("No wind forecast here");
    expect(u.judgement).toBe(true);
    expect(heelOf(heelSail(23)).judgement).toBe(true);
  });

  it("reads the required sail in the pipeline: a working plan close-hauled in 27 kn is not high", () => {
    const d = of(closeHauled(27));
    expect(["low", "moderate"]).toContain(d.level);
    expect(d.reason).toMatch(/reef/);
  });

  it("does not depend on waves", () => {
    expect(of({ ...closeHauled(27), waves: null }).level).toBe(of(closeHauled(27)).level);
  });

  it("leaves the heel to the wind, which it does not need waves for", () => {
    expect(of({ waves: null, combinedHsM: 2.4 }).level).not.toBe("unknown");
  });

  it("names its label and source", () => {
    expect(HEEL_LABEL).toBe("heel");
    expect(HEEL_SOURCE.length).toBeGreaterThan(0);
  });
});
