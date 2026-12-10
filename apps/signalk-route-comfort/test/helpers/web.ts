/** Builders for web view-model and component tests: stored v2 assessments made from the report helpers. */
import { departureStatus, summarizeDeparture, withTimeDifferences } from "../../src/core/departure";
import { scheduleSegments, type AssessedOption, type SegmentReport } from "../../src/core/report";
import { defaultSailPlanConfig } from "../../src/core/sailPlan";
import { sailSchedule } from "../../src/core/sailSchedule";
import { MODERATE } from "../../src/core/thresholds";
import type { Assessment } from "../../src/plugin/store";
import { assessment } from "./assessment";
import { HOUR_MS, NOON, rated, segment } from "./reports";

/** The fixed zone every web test formats in: PDT is UTC-7 in June. */
export const TZ = "America/Los_Angeles";
export const H = HOUR_MS;
/** 12:00 in Seattle on Mon, Jun 1. */
export const T0 = NOON;

/** What one segment of a built run holds: an option, a list of options (a tack choice), or no forecast. */
export type SegmentSpec = AssessedOption | readonly AssessedOption[] | "noForecast";

/** Contiguous one-hour segments from `startMs`, indexed from 0; the first option is the recommended one. */
export const run = (startMs: number, specs: readonly SegmentSpec[]): readonly SegmentReport[] =>
  specs.map((spec, index) => {
    const timing = {
      startTime: new Date(startMs + index * HOUR_MS).toISOString(),
      endTime: new Date(startMs + (index + 1) * HOUR_MS).toISOString(),
    };
    if (spec === "noForecast") {
      return segment(index, { ...timing, mode: "noForecast", options: [], recommended: -1, twsMps: null, twdRad: null });
    }
    const options = "option" in spec ? [spec] : spec;
    return segment(index, { ...timing, options, mode: options.length > 1 ? "tacking" : "direct" });
  });

export interface DepartureSpec {
  readonly startMs: number;
  readonly specs: readonly SegmentSpec[];
}

/** A stored assessment whose departures are summarised, time-compared and given a status as assessRoute does. */
export const assessmentOf = (departures: readonly DepartureSpec[], over: Partial<Assessment> = {}): Assessment => {
  const built = departures.map((d) => ({ startMs: d.startMs, segments: run(d.startMs, d.specs) }));
  const summaries = withTimeDifferences(built.map((b) => summarizeDeparture(b.startMs, b.segments)));
  return assessment({
    departures: built.map((b, i) => {
      const summary = summaries[i] ?? summarizeDeparture(b.startMs, b.segments);
      const sailPlan = sailSchedule(scheduleSegments(b.segments), defaultSailPlanConfig());
      return { summary, status: departureStatus(summary, MODERATE), segments: b.segments, sailPlan };
    }),
    ...over,
  });
};

export const calm = (): AssessedOption => rated({});
export { rated };
