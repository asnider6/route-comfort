import { describe, expect, it } from "vitest";
import { assessRoute, routeSummaries, type AssessConfig } from "../../src/core/assess";
import { segmentMaxLengthM, type CurrentInput, type CurrentLookup } from "@route-comfort/route-timing";
import { DISCOMFORT_KINDS } from "../../src/core/discomfortSet";
import { recordFor, scheduleSegments, withCarriedSail } from "../../src/core/report";
import { sailSchedule, defaultSailPlanConfig, requiredSail, type SailAtSegment } from "@route-comfort/sail-plan";
import { resolveThresholds } from "../../src/core/thresholds";
import { type ConditionsLookup, type LatLon, type PointConditions, degToRad, knToMps, nmToM } from "@route-comfort/kernel";
import { readSpeedModel } from "../../src/plugin/polarManagement";
import { fakePolarService } from "../helpers/polarManagement";
import { PS37_PROFILE } from "../helpers/boatProfiles";
import { quiet, segment } from "../helpers/reports";
import { loadFixtureRoute } from "@route-comfort/route-timing/test-support";

const HOUR = 3600_000;
const T0 = Date.UTC(2026, 11, 3, 16);
const departures = [0, 3, 6, 9].map((h) => T0 + h * HOUR);

const config: AssessConfig = {
  segmentMaxLengthM: segmentMaxLengthM(5, 5, 60),
  sailing: {
    speedModel: readSpeedModel(fakePolarService(), 5).model,
    fallbackSpeedMps: knToMps(5),
    minSailSpeedMps: knToMps(3),
  },
  thresholds: resolveThresholds("moderate"),
  boat: PS37_PROFILE,
  sailPlan: defaultSailPlanConfig(),
};

const westerly: PointConditions = {
  twsMps: knToMps(15),
  twdRad: degToRad(270),
  gustMps: knToMps(20),
  combinedHsM: 1.5,
  waves: [{ kind: "windSea", heightM: 1.5, periodS: 6, fromRad: degToRad(270) }],
};
const constant: ConditionsLookup = () => westerly;

describe("assessRoute", () => {
  const result = assessRoute(loadFixtureRoute("puget-sound"), departures, config, constant);

  it("returns one result per departure, in order", () => {
    expect(result.departures).toHaveLength(4);
    expect(result.departures.map((d) => d.summary.departure)).toEqual(departures.map((t) => new Date(t).toISOString()));
    expect(Object.keys(result)).toEqual(["departures"]);
  });

  it("arrives after it departs", () => {
    for (const d of result.departures) {
      expect(Date.parse(d.summary.arrival)).toBeGreaterThan(Date.parse(d.summary.departure));
      expect(d.summary.complete).toBe(true);
    }
  });

  it("gives every hazard and every rated discomfort a reason, and every departure a status", () => {
    for (const d of result.departures) {
      expect(d.status.safetyLabel.length).toBeGreaterThan(0);
      for (const s of d.segments) {
        if (s.mode === "noForecast") continue;
        for (const o of s.options) {
          for (const h of o.hazards) expect(h.reason.length).toBeGreaterThan(0);
          for (const k of DISCOMFORT_KINDS) {
            if (o.discomfort[k].level !== "none") expect(o.discomfort[k].reason.length).toBeGreaterThan(0);
          }
        }
      }
    }
  });

  it("assesses both tacks on a tacking segment and recommends one", () => {
    const tacking = result.departures[0]?.segments.find((s) => s.mode === "tacking");
    expect(tacking?.options).toHaveLength(2);
    expect([0, 1]).toContain(tacking?.recommended);
  });

  it("leaves noForecast segments unassessed and the departure incomplete", () => {
    const shortForecast: ConditionsLookup = (_p, t) => (t < T0 + 2 * HOUR ? westerly : undefined);
    const r = assessRoute(loadFixtureRoute("puget-sound"), [T0], config, shortForecast);
    const late = r.departures[0]?.segments.filter((s) => s.mode === "noForecast") ?? [];
    expect(late.length).toBeGreaterThan(0);
    for (const s of late) {
      expect(s.options).toEqual([]);
      expect(s.recommended).toBe(-1);
      expect(s.twsMps).toBeNull();
    }
    expect(r.departures[0]?.summary.complete).toBe(false);
  });

  it("says when there is no wave data and never reads it as calm", () => {
    const sheltered: ConditionsLookup = () => ({ ...westerly, combinedHsM: null, waves: null });
    const r = assessRoute(loadFixtureRoute("puget-sound"), [T0], config, sheltered);
    const s = r.departures[0]?.segments[0];
    const option = s?.options[s.recommended];
    expect(option?.conditions.waves).toBeNull();
    expect(option?.onBoard).toContain("No wave forecast here");
    expect(option?.discomfort.seasickness.level).toBe("unknown");
  });

  it("never calls a point with no wind and no wave data easy", () => {
    const nothing: ConditionsLookup = () => ({
      twsMps: null,
      twdRad: null,
      gustMps: null,
      combinedHsM: null,
      waves: null,
    });
    const r = assessRoute(loadFixtureRoute("puget-sound"), [T0], config, nothing);
    for (const s of r.departures[0]?.segments ?? []) {
      expect(s.mode).toBe("noForecast");
      expect(s.options).toEqual([]);
    }
    expect(r.departures[0]?.summary.complete).toBe(false);
    expect(r.departures[0]?.status.safetyLabel).not.toBe("No hazards found");
  });

  it("never calls a point with waves but no wind easy: unknown, and the departure incomplete", () => {
    const wavesOnly: ConditionsLookup = () => ({ ...westerly, twsMps: null, twdRad: null, gustMps: null });
    const r = assessRoute(loadFixtureRoute("puget-sound"), [T0], config, wavesOnly);
    for (const s of r.departures[0]?.segments ?? []) {
      expect(s.mode).toBe("noForecast");
      expect(s.options).toEqual([]);
      expect(s.notes).toEqual(["No wind forecast for this time"]);
    }
    expect(r.departures[0]?.summary.complete).toBe(false);
  });

  it("does not call a sea calm when only the combined height is known", () => {
    const combinedOnly: ConditionsLookup = () => ({ ...westerly, combinedHsM: 2.8, waves: [] });
    const s = assessRoute(loadFixtureRoute("puget-sound"), [T0], config, combinedOnly).departures[0]?.segments[0];
    const option = s?.options[s.recommended];
    expect(option?.onBoard).toContain("Only a combined 2.8 m sea is known");
    expect(option?.discomfort.seasickness.level).toBe("unknown");
  });

  it("assesses a 200 nm route × 4 departures in under a second", () => {
    const start: LatLon = { lat: 45, lon: -125 };
    const route: LatLon[] = [0, 50, 100, 150, 200].map((nm) => ({ lat: start.lat - nmToM(nm) / 111195.08, lon: start.lon }));
    const t = performance.now();
    const r = assessRoute(route, departures, config, constant);
    const ms = performance.now() - t;
    expect(r.departures[0]?.segments.length).toBeGreaterThanOrEqual(40);
    expect(ms).toBeLessThan(1000);
  });

  it("gives each departure a sail plan with a step per segment", () => {
    for (const d of result.departures) {
      expect(d.sailPlan.carried).toHaveLength(d.segments.length);
      expect(d.sailPlan.caveat).toBe("Timing assumes your polar's speeds; the effect of reefing on speed isn't modelled.");
    }
  });
});

describe("assessRoute: the sail plan", () => {
  // Due south, wind on the beam from the east: heel decides the sail on every segment.
  const start: LatLon = { lat: 45, lon: -125 };
  const route: LatLon[] = [0, 60].map((nm) => ({ lat: start.lat - nmToM(nm) / 111195.08, lon: start.lon }));
  const beam = (kn: number): PointConditions => ({
    twsMps: knToMps(kn),
    twdRad: degToRad(90),
    gustMps: null,
    combinedHsM: 1,
    waves: [{ kind: "windSea", heightM: 1, periodS: 5, fromRad: degToRad(90) }],
  });
  // Fresh, then a lull of under an hour, then fresh again: the reef stays in through the lull.
  const lull: ConditionsLookup = (_p, t) => (t >= T0 + 3 * HOUR && t < T0 + 3.75 * HOUR ? beam(8) : beam(22));
  const run = assessRoute(route, [T0], config, lull).departures[0];
  const segments = run?.segments ?? [];
  const carried = run?.sailPlan.carried ?? [];
  const passOne = (i: number): SailAtSegment | undefined => {
    const s = segments[i];
    const o = s?.options[0];
    return s === undefined || o === undefined
      ? undefined
      : requiredSail(
          recordFor(s, o, PS37_PROFILE),
          o.hazards.map((h) => h.kind),
          config.sailPlan,
          config.thresholds,
        );
  };

  it("reefs for the fresh wind", () => {
    expect(carried[0]).toBeGreaterThanOrEqual(1);
  });

  it("shows less heel on a segment carried deeper than it needs (hysteresis) than the pass-1 heel", () => {
    const held = segments.findIndex((_, i) => (passOne(i)?.step ?? 0) < (carried[i] ?? 0));
    expect(held).toBeGreaterThan(0);
    const o = segments[held]?.options[0];
    const before = passOne(held);
    expect(o?.sail.step).toBe(carried[held]);
    expect(o?.sail.heelRad ?? 1).toBeLessThan(before?.heelRad ?? 0);
    expect(o?.discomfort.heel.reason).toBe(o?.sail.reason);
    expect(o?.onBoard).toContain(`${o?.sail.stepName}: heeling about`);
  });

  it("takes the deepest step across options", () => {
    const withStep = (step: number, tack: "port" | "starboard") => {
      const o = quiet({ tack });
      return {
        ...o,
        sail: { ...o.sail, step, stepName: `step ${step}`, basis: "heel" as const, heelRad: 0.2, reason: `needs step ${step}` },
      };
    };
    const [s] = scheduleSegments([segment(0, { mode: "tacking", options: [withStep(1, "starboard"), withStep(2, "port")] })]);
    expect(s?.required).toBe(2);
    expect(s?.requiredReason).toBe("needs step 2");
  });

  it("plans for the deeper tack when the tacks need different steps, and both tacks carry it", () => {
    const north: LatLon[] = [0, 30].map((nm) => ({ lat: start.lat + nmToM(nm) / 111195.08, lon: start.lon }));
    const headwind: PointConditions = { ...beam(16), twdRad: 0, waves: [{ kind: "windSea", heightM: 1, periodS: 5, fromRad: 0 }] };
    const d = assessRoute(north, [T0], config, () => headwind).departures[0];
    const tacking = d?.segments.find((s) => s.mode === "tacking");
    expect(tacking?.options.map((o) => o.sail.step)).toEqual([2, 2]);
    // Real tacks agree: put one tack's own requirement a step lighter, as it would be with a different wave hazard.
    const lighter = (tacking?.options ?? []).map((o, i) => (i === 1 ? { ...o, sail: { ...o.sail, step: 1, stepName: "First reef" } } : o));
    const differing = { ...(tacking as NonNullable<typeof tacking>), options: lighter };
    const schedule = sailSchedule(scheduleSegments([differing]), config.sailPlan);
    expect(schedule.carried).toEqual([2]);
    const planned = withCarriedSail(differing, schedule.carried[0] ?? null, {
      boat: PS37_PROFILE,
      sailPlan: config.sailPlan,
      thresholds: config.thresholds,
    });
    expect(planned.options.map((o) => o.sail.step)).toEqual([2, 2]);
    expect(planned.options[1]?.sail.reason).toContain("on its own this segment needs the First reef");
    expect(planned.options[0]?.sail.reason).not.toContain("on its own");
  });

  it("marks a forecast gap as unknown wind, and motoring as not sailing", () => {
    const [gap, motoring] = scheduleSegments([
      segment(0, { mode: "noForecast", options: [], recommended: -1 }),
      segment(1, { mode: "motoring" }),
    ]);
    expect(gap).toMatchObject({ sailing: true, windKnown: false, required: null });
    expect(motoring?.sailing).toBe(false);
  });

  it("keeps a sail plan where the wind is known but the waves are not", () => {
    const noWaves: ConditionsLookup = (p, t) => ({ ...lull(p, t), combinedHsM: null, waves: null }) as PointConditions;
    const d = assessRoute(route, [T0], config, noWaves).departures[0];
    expect(d?.sailPlan.unknown).toEqual([]);
    expect(d?.sailPlan.carried.every((c) => c !== null)).toBe(true);
  });
});

describe("routeSummaries", () => {
  const points = loadFixtureRoute("puget-sound");
  const summaries = routeSummaries(points, departures, config, constant);

  it("gives each departure's summary, as the full assessment does", () => {
    const full = assessRoute(points, departures, config, constant).departures;
    expect(summaries).toHaveLength(departures.length);
    expect(summaries).toEqual(full.map((d) => ({ ...d.summary, slowerThanFastestHours: null })));
  });

  it("leaves the time difference for the caller to set", () => {
    expect(summaries.map((s) => s.slowerThanFastestHours)).toEqual(departures.map(() => null));
  });
});

describe("assessRoute: a tidal current", () => {
  const route = loadFixtureRoute("puget-sound");
  const source = { stationId: "s1", stationName: "Test Narrows", distanceM: 3704, estimated: false };
  const first = assessRoute(route, [T0], config, constant).departures[0]?.segments[0];
  const firstMid = first?.mid;
  const lookup: CurrentLookup = (pos) =>
    firstMid !== undefined && pos.lat === firstMid.lat && pos.lon === firstMid.lon
      ? { setRad: first?.options[0]?.option.headingRad ?? 0, driftMps: knToMps(1.5), source }
      : undefined;
  const currents: CurrentInput = { lookup, minHeadwayMps: knToMps(1) };
  const withCurrent = assessRoute(route, [T0], config, constant, currents).departures[0]?.segments ?? [];
  const without = assessRoute(route, [T0], config, constant).departures[0]?.segments ?? [];

  it("reports the current on the segments that got one, and omits the key on the others", () => {
    expect(withCurrent[0]?.current).toEqual({ setRad: first?.options[0]?.option.headingRad, driftMps: knToMps(1.5), source });
    expect(withCurrent.slice(1).every((s) => !("current" in s))).toBe(true);
  });

  it("times the segment with the current by the speed made good", () => {
    expect(Date.parse(withCurrent[0]?.endTime ?? "")).toBeLessThan(Date.parse(without[0]?.endTime ?? ""));
  });

  it("leaves a run without currents without the key", () => {
    expect(without.every((s) => !("current" in s))).toBe(true);
  });

  it("summarises with the current too", () => {
    const a = routeSummaries(route, [T0], config, constant, currents)[0];
    const b = routeSummaries(route, [T0], config, constant)[0];
    expect(Date.parse(a?.arrival ?? "")).toBeLessThan(Date.parse(b?.arrival ?? ""));
  });
});
