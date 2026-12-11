/** The skipper's limits and what a departure runs over, as the page's text. Pure. */
import { DISCOMFORT_KINDS, DISCOMFORT_LABEL } from "../src/core/discomfortSet";
import { HAZARD_LABEL, SEVERITY_TITLE } from "@route-comfort/sea-state";
import type { SegmentReport } from "../src/core/report";
import { limitRuns, type DiscomfortLimit, type HazardLimit, type LimitRun, type Limits } from "../src/core/limits";
import { sentenceCase } from "./text";
import { formatClock, type Departure } from "./view";

const HAZARD_TEXT: Readonly<Record<HazardLimit, string>> = { none: "none", cautions: "cautions accepted" };
const DISCOMFORT_TEXT: Readonly<Record<DiscomfortLimit, string>> = { low: "low", moderate: "up to moderate", any: "any" };

/** "Hazards: none · Seasickness: up to moderate · ...": the limits as set. */
export const limitsLine = (limits: Limits): string =>
  [
    `Hazards: ${HAZARD_TEXT[limits.hazards]}`,
    ...DISCOMFORT_KINDS.map((k) => `${sentenceCase(DISCOMFORT_LABEL[k])}: ${DISCOMFORT_TEXT[limits.discomfort[k]]}`),
  ].join(" · ");

const dateKey = (iso: string, timeZone: string): string =>
  new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(iso));

const weekday = (iso: string, timeZone: string): string =>
  new Intl.DateTimeFormat("en-US", { timeZone, weekday: "short" }).format(new Date(iso));

const NOTHING_OVER = "Nothing over your limits.";

const hazardLine = (r: Extract<LimitRun, { row: "hazard"; status: "over" }>, at: (iso: string) => string): string => {
  const head = `${SEVERITY_TITLE[r.hazard.severity]}, ${HAZARD_LABEL[r.hazard.kind]}`;
  return r.segmentCount === 1
    ? `${at(r.startTime)} ${head}: ${r.hazard.reason}`
    : `${at(r.startTime)}–${at(r.endTime)} ${head}, ${r.segmentCount} segments; worst: ${r.hazard.reason}`;
};

/** Each stretch over a limit or unknown, in time order; the weekday is added to a time on another day than the departure. */
export function overLimitLines(d: Departure, limits: Limits, timeZone: string): readonly string[] {
  const departureDay = dateKey(d.summary.departure, timeZone);
  const at = (iso: string): string =>
    `${dateKey(iso, timeZone) === departureDay ? "" : `${weekday(iso, timeZone)} `}${formatClock(iso, timeZone)}`;
  const lines = limitRuns(d.segments, limits).map((r) => {
    if (r.row === "hazard") {
      return r.status === "unknown" ? `${at(r.startTime)}–${at(r.endTime)} Safety checks unknown: ${r.reason}` : hazardLine(r, at);
    }
    return `${at(r.startTime)}–${at(r.endTime)} ${sentenceCase(DISCOMFORT_LABEL[r.row])} ${r.status === "over" ? r.worst : "unknown"}: ${r.reason}`;
  });
  return lines.length === 0 ? [NOTHING_OVER] : lines;
}

/** "kind:segmentIndex" for each segment that lies in a run over a limit (unknown stretches are not over). */
export const overCells = (segments: readonly SegmentReport[], limits: Limits): ReadonlySet<string> =>
  new Set(
    limitRuns(segments, limits)
      .filter((r) => r.status === "over")
      .flatMap((r) =>
        segments
          .filter((s) => Date.parse(s.startTime) < Date.parse(r.endTime) && Date.parse(s.endTime) > Date.parse(r.startTime))
          .map((s) => `${r.row}:${s.index}`),
      ),
  );
