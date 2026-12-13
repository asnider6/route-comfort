/**
 * The Puget Sound route timed with a tidal current from a station at Point Wilson, end to end: segment → forecast
 * (recorded fixtures) → current predictions from the fake service → timeline → report. One segment has a station in range;
 * the others are timed as before. Each case compares that segment's speed along the leg with the run that has no current.
 */
import { describe, expect, it } from "vitest";
import { assessRoute, type AssessConfig, type RouteAssessment } from "../../src/core/assess";
import type { SegmentReport } from "../../src/core/report";
import { resolveThresholds } from "../../src/core/thresholds";
import { fetchCurrents } from "../../src/plugin/currents";
import { readSpeedModel } from "../../src/plugin/polarManagement";
import { DEFAULT_SETTINGS } from "../../src/plugin/settings";
import { type LatLon, degToRad, knToMps, mpsToKn, wrap2Pi } from "@route-comfort/kernel";
import { createOpenMeteoSource } from "@route-comfort/open-meteo";
import { fakeFetch, HOUR, T0 } from "@route-comfort/open-meteo/test-support";
import { initialBearingRad, segmentMaxLengthM, segmentRoute } from "@route-comfort/route-timing";
import { loadFixtureRoute } from "@route-comfort/route-timing/test-support";
import { defaultSailPlanConfig } from "@route-comfort/sail-plan";
import { PS37_PROFILE } from "../helpers/boatProfiles";
import { fakeCurrents, steadyCurrent } from "../helpers/fakeCurrents";
import { fakePolarService } from "../helpers/polarManagement";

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

const route = loadFixtureRoute("puget-sound");
const departures = [T0 + 2 * HOUR];
const WINDOW = { startMs: Math.min(...departures), endMs: Math.max(...departures) + DEFAULT_SETTINGS.maxPassageHours * HOUR };

/** On the route's westbound leg to Port Angeles, half a mile from one segment's midpoint and more than 2 nm from every other. */
const POINT_WILSON: LatLon = { lat: 48.15, lon: -122.8 };
const SEGMENTS = segmentRoute(route, config.segmentMaxLengthM);
const NEAR = SEGMENTS.findIndex((s) => s.index === 7);
const NEAR_SEGMENT = SEGMENTS[NEAR];

/** The leg's bearing, the direction a current "with the leg" flows towards. */
const legBearingRad = initialBearingRad(NEAR_SEGMENT?.start ?? POINT_WILSON, NEAR_SEGMENT?.end ?? POINT_WILSON);

/** What the plugin does: read the current predictions for every midpoint over the window, then assess with them. */
async function assess(current: { setRad: number; driftMps: number } | undefined, minHeadwayKn?: number): Promise<RouteAssessment> {
  const mids = SEGMENTS.map((s) => s.mid);
  const grid = await createOpenMeteoSource({ fetch: fakeFetch().fetch, now: () => T0, cacheMinutes: 60 }).prepare(mids, WINDOW);
  const { api } = fakeCurrents(
    current === undefined
      ? []
      : [
          {
            id: "PWL1",
            name: "Point Wilson",
            position: POINT_WILSON,
            vectorCapable: true,
            samples: steadyCurrent(T0, 120, current.setRad, current.driftMps),
          },
        ],
  );
  const fetched = await fetchCurrents(api, mids, WINDOW, {
    ...DEFAULT_SETTINGS.currents,
    ...(minHeadwayKn === undefined ? {} : { minHeadwayKn }),
  });
  expect(fetched.warnings).toEqual([]);
  return assessRoute(route, departures, config, grid.lookup, fetched.input);
}

const segmentsOf = (r: RouteAssessment): readonly SegmentReport[] => r.departures[0]?.segments ?? [];
const seconds = (s: SegmentReport): number => (Date.parse(s.endTime) - Date.parse(s.startTime)) / 1000;
/** Speed made good along the leg, from how long the segment takes. */
const alongLegMps = (s: SegmentReport | undefined): number => (s === undefined ? Number.NaN : s.distanceM / seconds(s));
const noteOf = (s: SegmentReport | undefined): string => s?.notes.find((n) => n.startsWith("Current ")) ?? "";

function expectSensibleTimes(r: RouteAssessment): void {
  for (const s of segmentsOf(r)) {
    expect(Number.isFinite(Date.parse(s.startTime)), `segment ${s.index} start`).toBe(true);
    expect(Number.isFinite(Date.parse(s.endTime)), `segment ${s.index} end`).toBe(true);
    expect(Date.parse(s.endTime), `segment ${s.index}`).toBeGreaterThan(Date.parse(s.startTime));
  }
}

describe("Puget Sound with a tidal current at Point Wilson", () => {
  it("has a station in range of exactly one segment, within the 2 nm default", () => {
    expect(DEFAULT_SETTINGS.currents.maxStationDistanceNm).toBe(2);
    expect(NEAR).toBeGreaterThanOrEqual(0);
  });

  it("a flood with the boat speeds that segment up, and the note says so with its numbers", async () => {
    const [still, flood] = [await assess(undefined), await assess({ setRad: legBearingRad, driftMps: 1 })];
    expect(alongLegMps(segmentsOf(flood)[NEAR])).toBeGreaterThan(alongLegMps(segmentsOf(still)[NEAR]) + 0.5);
    expect(noteOf(segmentsOf(flood)[NEAR])).toMatch(
      /^Current 1\.9 kn with the leg \(predicted, Point Wilson, 0\.\d nm away\): \d\.\d kn through the water, \d\.\d kn made good$/,
    );
    expect(segmentsOf(flood)[NEAR]?.current).toMatchObject({ driftMps: 1, source: { stationName: "Point Wilson", estimated: false } });
    expect(segmentsOf(flood).filter((s) => s.current !== undefined)).toHaveLength(1);
    expectSensibleTimes(flood);
  });

  it("an ebb against the boat slows that segment down", async () => {
    const [still, ebb] = [await assess(undefined), await assess({ setRad: wrap2Pi(legBearingRad + Math.PI), driftMps: 1 })];
    expect(alongLegMps(segmentsOf(ebb)[NEAR])).toBeLessThan(alongLegMps(segmentsOf(still)[NEAR]) - 0.5);
    expect(noteOf(segmentsOf(ebb)[NEAR])).toMatch(/^Current 1\.9 kn against the leg \(predicted, Point Wilson, 0\.\d nm away\): /);
    // Every segment after the slowed one starts later than it would have.
    expect(Date.parse(segmentsOf(ebb)[NEAR + 1]?.startTime ?? "")).toBeGreaterThan(
      Date.parse(segmentsOf(still)[NEAR + 1]?.startTime ?? ""),
    );
    expectSensibleTimes(ebb);
  });

  it("a current across the leg holds the leg at some cost in speed, and the note says it is across", async () => {
    const [still, across] = [await assess(undefined), await assess({ setRad: wrap2Pi(legBearingRad + degToRad(90)), driftMps: 1 })];
    expect(alongLegMps(segmentsOf(across)[NEAR])).toBeLessThan(alongLegMps(segmentsOf(still)[NEAR]) - 0.1);
    expect(noteOf(segmentsOf(across)[NEAR])).toMatch(/^Current 1\.9 kn across the leg \(predicted, Point Wilson, 0\.\d nm away\): /);
    expectSensibleTimes(across);
  });

  it("an ebb stronger than the boat can make way against is floored at the minimum headway", async () => {
    const drift = knToMps(12);
    const [still, stuck] = [await assess(undefined, 1), await assess({ setRad: wrap2Pi(legBearingRad + Math.PI), driftMps: drift }, 1)];
    expect(alongLegMps(segmentsOf(stuck)[NEAR])).toBeLessThan(alongLegMps(segmentsOf(still)[NEAR]));
    expect(mpsToKn(alongLegMps(segmentsOf(stuck)[NEAR]))).toBeCloseTo(1, 1);
    expect(noteOf(segmentsOf(stuck)[NEAR])).toMatch(
      /^Current 12\.0 kn against the leg \(predicted, Point Wilson, 0\.\d nm away\): \d\.\d kn through the water, floored at 1\.0 kn made good \(\d\.\d kn through the water against 12\.0 kn of current\)$/,
    );
    expectSensibleTimes(stuck);
  });
});
