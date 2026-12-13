/**
 * Assess a route for several departures: segment → timeline → conditions, hazards, required sail and discomfort
 * per option → chosen tack → sail plan → heel at the step carried → departure summary and status. No score and no
 * ranking.
 */
import type { BoatProfile } from "@route-comfort/boat";
import { departureStatus, summarizeDeparture, withTimeDifferences, type DepartureStatus, type DepartureSummary } from "./departure";
import {
  type CurrentInput,
  type SailingParams,
  type TimedSegment,
  buildTimeline,
  isNight,
  segmentRoute,
} from "@route-comfort/route-timing";
import { assessOption, chooseOption, scheduleSegments, withCarriedSail, type SegmentReport } from "./report";
import { type SailPlanConfig, sailSchedule, type SailSchedule } from "@route-comfort/sail-plan";
import type { Thresholds } from "./thresholds";
import type { ConditionsLookup, LatLon } from "@route-comfort/kernel";

export interface AssessConfig {
  segmentMaxLengthM: number;
  sailing: SailingParams;
  thresholds: Thresholds;
  boat: BoatProfile;
  sailPlan: SailPlanConfig;
}

export interface RouteAssessment {
  readonly departures: readonly {
    readonly summary: DepartureSummary;
    readonly status: DepartureStatus;
    readonly segments: readonly SegmentReport[];
    readonly sailPlan: SailSchedule;
  }[];
}

const reportSegment = (ts: TimedSegment, config: AssessConfig): SegmentReport => {
  const { segment, conditions: c } = ts;
  const base = {
    index: segment.index,
    legIndex: segment.legIndex,
    start: segment.start,
    end: segment.end,
    mid: segment.mid,
    distanceM: segment.distanceM,
    startTime: new Date(ts.startMs).toISOString(),
    endTime: new Date(ts.endMs).toISOString(),
    mode: ts.mode,
    notes: ts.notes,
    ...(ts.current === undefined ? {} : { current: ts.current }),
  };
  if (c === undefined || ts.options.length === 0) {
    return { ...base, twsMps: null, twdRad: null, gustMps: null, options: [], recommended: -1 };
  }
  const night = isNight(segment.mid, (ts.startMs + ts.endMs) / 2);
  const options = ts.options.map((option) =>
    assessOption({ conditions: c, option, mode: ts.mode, boat: config.boat, night }, config.thresholds, config.sailPlan),
  );
  return { ...base, twsMps: c.twsMps, twdRad: c.twdRad, gustMps: c.gustMps, options, recommended: chooseOption(options) };
};

export function assessRoute(
  points: LatLon[],
  departuresMs: number[],
  config: AssessConfig,
  ...rest: readonly [lookup: ConditionsLookup, currents?: CurrentInput]
): RouteAssessment {
  const [lookup, currents] = rest;
  const segments = segmentRoute(points, config.segmentMaxLengthM);
  const reports = departuresMs.map((departureMs) => {
    const required = buildTimeline(segments, departureMs, lookup, config.sailing, currents).map((ts) => reportSegment(ts, config));
    const sailPlan = sailSchedule(scheduleSegments(required), config.sailPlan);
    const carried = required.map((s, i) => withCarriedSail(s, sailPlan.carried[i] ?? null, config));
    return { summary: summarizeDeparture(departureMs, carried), segments: carried, sailPlan };
  });
  const summaries = withTimeDifferences(reports.map((r) => r.summary));
  return {
    departures: reports.map((r, i) => {
      const summary = summaries[i] ?? r.summary;
      return { summary, status: departureStatus(summary, config.thresholds), segments: r.segments, sailPlan: r.sailPlan };
    }),
  };
}

/** One summary per departure, in the order given. No time differences: the caller sets them across whatever it compares. */
export const routeSummaries = (
  points: LatLon[],
  departuresMs: number[],
  config: AssessConfig,
  ...rest: readonly [lookup: ConditionsLookup, currents?: CurrentInput]
): readonly DepartureSummary[] =>
  assessRoute(points, departuresMs, config, ...rest).departures.map((d) => ({ ...d.summary, slowerThanFastestHours: null }));
