/** A stored (schema 3) assessment for plugin tests, and builders for the departures in it. */
import { randomUUID } from "node:crypto";
import { departureStatus, summarizeDeparture } from "../../src/core/departure";
import { scheduleSegments, type SegmentReport } from "../../src/core/report";
import { DISCOMFORT_SOURCE } from "../../src/core/discomfortSet";
import { HAZARD_SOURCE } from "@route-comfort/sea-state";
import { defaultSailPlanConfig } from "../../src/core/sailPlan";
import { sailSchedule } from "../../src/core/sailSchedule";
import { MODERATE } from "../../src/core/thresholds";
import { SCHEMA_VERSION, type Assessment } from "../../src/plugin/store";
import { PS37_PROFILE } from "./boatProfiles";
import { NOON } from "./reports";

const T0 = Date.parse("2026-12-03T00:00:00Z");

/** A departure of the given segments, summarised and given a status the way assessRoute does. */
export const departureOf = (departureMs: number, segments: readonly SegmentReport[]): Assessment["departures"][number] => {
  const summary = summarizeDeparture(departureMs, segments);
  const sailPlan = sailSchedule(scheduleSegments(segments), defaultSailPlanConfig());
  return { summary, status: departureStatus(summary, MODERATE), segments, sailPlan };
};

/** The departure time the report helpers' segments are timed from. */
export const NOON_MS = NOON;

export function assessment(over: Partial<Assessment> = {}, minute = 0): Assessment {
  return {
    schemaVersion: SCHEMA_VERSION,
    id: randomUUID(),
    routeId: "route-a",
    routeName: "Shilshole to Neah Bay",
    createdAt: new Date(T0 + minute * 60_000).toISOString(),
    inputs: {
      departures: [new Date(T0).toISOString()],
      preset: "moderate",
      overrides: {},
      boat: {
        fallbackSpeedKn: 5,
        minSailSpeedKn: 3,
        assumedGmM: 1,
        loaM: 11.25,
        sailPlan: { minHoldHours: 2, duskLeadHours: 4, holdReefsUntilDaylight: true },
      },
    },
    forecast: {
      provider: "Open-Meteo",
      models: ["meteofrance_wave", "gfs_seamless"],
      runs: [],
      runTime: null,
      fetchedAt: new Date(T0).toISOString(),
    },
    advisory: "Advisory only.",
    warnings: [],
    boat: PS37_PROFILE,
    sources: { hazards: { ...HAZARD_SOURCE }, discomfort: { ...DISCOMFORT_SOURCE } },
    departures: [],
    ...over,
  };
}
