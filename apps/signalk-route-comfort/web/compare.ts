/** The compare grid as data: one column per route (or departure), one cell per row, marked against the skipper's limits. Pure. */
import { DISCOMFORT_KINDS, DISCOMFORT_LABEL, type DiscomfortKind } from "../src/core/discomfortSet";
import type { DepartureSummary } from "../src/core/departure";
import { checkLimits, type Limits } from "../src/core/limits";
import type { Survey, SurveyCell } from "../src/plugin/survey";
import type { AssessBody, SurveyBody } from "./api";
import { runText } from "./fromHere";
import { sentenceCase } from "./text";
import { formatClock, formatDuration, formatTime } from "./view";

export type CompareStart = "here" | { readonly departureIso: string };
export type CellVerdict = "within" | "over" | "cantTell";

export interface CompareCell {
  readonly text: string;
  /** "over your limit", "unknown 5 h 00 min", or null. */
  readonly note: string | null;
  /** Null on the passage row. */
  readonly verdict: CellVerdict | null;
}

export type CompareColumn =
  | {
      readonly kind: "assessed";
      readonly routeId: string;
      readonly name: string;
      readonly passage: CompareCell;
      readonly hazards: CompareCell;
      readonly discomfort: Readonly<Record<DiscomfortKind, CompareCell>>;
      readonly meets: boolean;
      /** The request that opens this column as a full assessment. */
      readonly open: AssessBody;
    }
  | { readonly kind: "error"; readonly routeId: string; readonly name: string; readonly error: string };

/** The most routes the plugin surveys at once. */
export const MAX_ROUTES = 8;
const OVER_LIMIT = "over your limit";
const MINUTE_HOURS = 1 / 60;

export const surveyBody = (routeIds: readonly string[], start: CompareStart): SurveyBody => ({
  routeIds,
  from: start === "here" ? "here" : { departures: [start.departureIso] },
});

const slowerNote = (slower: number | null): string | null => {
  if (slower === null) return "forecast incomplete";
  return slower < MINUTE_HOURS ? null : `+${formatDuration(slower)}`;
};

const passageCell = (summary: DepartureSummary): CompareCell => ({
  text: formatDuration(summary.totalHours),
  note: slowerNote(summary.slowerThanFastestHours),
  verdict: null,
});

const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? "" : "s"}`;

const HOURS_EPSILON = 1e-6;
const UNKNOWN_TEXT = "unknown";

/** No hour of the row is known: the forecast covers none of it. */
const noneKnown = (unknownHours: number, totalHours: number): boolean => unknownHours >= totalHours - HOURS_EPSILON;

export type HazardLevel = "none" | "caution" | "warning" | "unknown";
export type DiscomfortLevel = "low" | "moderate" | "high" | "unknown";

/** The worst hazard on the route; unknown when there is none and no hour of it is covered by the forecast. */
export const hazardLevel = (summary: DepartureSummary): HazardLevel => {
  if (summary.hazards.some((h) => h.severity === "warning")) return "warning";
  if (summary.hazards.length > 0) return "caution";
  return noneKnown(summary.unknownHours, summary.totalHours) ? "unknown" : "none";
};

const hazardText = (summary: DepartureSummary): string => {
  if (hazardLevel(summary) === "unknown") return UNKNOWN_TEXT;
  const warnings = summary.hazards.filter((h) => h.severity === "warning").length;
  const cautions = summary.hazards.length - warnings;
  const parts = [...(warnings > 0 ? [plural(warnings, "warning")] : []), ...(cautions > 0 ? [plural(cautions, "caution")] : [])];
  return parts.length === 0 ? "none" : parts.join(", ");
};

const verdictNote = (verdict: { readonly verdict: CellVerdict; readonly unknownHours?: number }): string | null => {
  if (verdict.verdict === "over") return OVER_LIMIT;
  return verdict.verdict === "cantTell" ? `unknown ${formatDuration(verdict.unknownHours ?? 0)}` : null;
};

const markedCell = (text: string, verdict: { readonly verdict: CellVerdict; readonly unknownHours?: number }): CompareCell => ({
  text,
  note: verdictNote(verdict),
  verdict: verdict.verdict,
});

/** The worst level of a row with any hours; unknown when the forecast covers none of it. */
export const discomfortLevel = (hours: DepartureSummary["discomfortHours"][DiscomfortKind], totalHours: number): DiscomfortLevel => {
  if (hours.high > 0) return "high";
  if (hours.moderate > 0) return "moderate";
  return noneKnown(hours.unknown, totalHours) ? "unknown" : "low";
};

const discomfortText = (hours: DepartureSummary["discomfortHours"][DiscomfortKind], totalHours: number): string => {
  const level = discomfortLevel(hours, totalHours);
  if (level === "high" || level === "moderate") return `${level} ${formatDuration(hours[level])}`;
  return level === "unknown" ? UNKNOWN_TEXT : "low";
};

const openBody = (cell: Extract<SurveyCell, { summary: DepartureSummary }>): AssessBody =>
  cell.start === null ? { routeId: cell.routeId, departures: [cell.departure] } : { routeId: cell.routeId, from: cell.start };

const columnOf = (cell: SurveyCell, limits: Limits, names: Readonly<Record<string, string>>): CompareColumn => {
  const name = cell.routeName ?? names[cell.routeId] ?? cell.routeId;
  if ("error" in cell) return { kind: "error", routeId: cell.routeId, name, error: cell.error };
  const checked = checkLimits(cell.summary, limits);
  return {
    kind: "assessed",
    routeId: cell.routeId,
    name,
    passage: passageCell(cell.summary),
    hazards: markedCell(hazardText(cell.summary), checked.hazards),
    discomfort: Object.fromEntries(
      DISCOMFORT_KINDS.map((k) => [
        k,
        markedCell(discomfortText(cell.summary.discomfortHours[k], cell.summary.totalHours), checked.discomfort[k]),
      ]),
    ) as Readonly<Record<DiscomfortKind, CompareCell>>,
    meets: checked.meets && cell.summary.complete,
    open: openBody(cell),
  };
};

/** `names` are the route names the app knows by id, for a route the server could no longer name. */
export const compareColumns = (survey: Survey, limits: Limits, names: Readonly<Record<string, string>> = {}): readonly CompareColumn[] =>
  survey.cells.map((c) => columnOf(c, limits, names));

const hereParts = (first: SurveyCell | undefined, timeZone: string): readonly string[] =>
  first === undefined ? ["From here"] : ["From here", formatClock(first.departure, timeZone)];

/** "From here · 06:10 · forecast run 2026-12-08 00:00 UTC", or "Departing Tue, Dec 8, 06:00 · forecast run …". */
export const compareHeading = (survey: Survey, start: CompareStart, timeZone: string): string => {
  const first = survey.cells[0];
  const when = start === "here" ? hereParts(first, timeZone) : [`Departing ${formatTime(start.departureIso, timeZone)}`];
  const run = `forecast run ${runText(survey.forecast.runTime)}`;
  return [...when, run].join(" · ");
};

/** Tick or untick a route; ticking adds it at the end. Ticking a ninth does nothing. */
export const toggleRoute = (ticked: readonly string[], id: string): readonly string[] => {
  if (ticked.includes(id)) return ticked.filter((t) => t !== id);
  return ticked.length >= MAX_ROUTES ? ticked : [...ticked, id];
};

/** The routes ticked at first: the active route, if there is one. */
export const initialTicked = (activeRouteId: string): readonly string[] => (activeRouteId === "" ? [] : [activeRouteId]);

/**
 * Where the comparison starts: from the boat when it has a position and the skipper has not chosen a time,
 * otherwise from the departure time given; null when that time is not a valid one.
 */
export const compareStart = (o: {
  readonly hasPosition: boolean;
  readonly choice: "here" | "time";
  readonly departureIso: string | null;
}): CompareStart | null => {
  if (o.hasPosition && o.choice === "here") return "here";
  return o.departureIso === null ? null : { departureIso: o.departureIso };
};

export const MEETS_TEXT = "✓ meets your limits";

export interface CompareRow {
  readonly label: string;
  /** One per column, in column order; null where the column is an error that spans every row. */
  readonly cells: readonly (CompareCell | null)[];
}

/** The grid's rows: passage, hazards, each discomfort kind, then whether the column meets every limit. */
export const compareRows = (columns: readonly CompareColumn[]): readonly CompareRow[] => {
  const row = (label: string, pick: (c: Extract<CompareColumn, { kind: "assessed" }>) => CompareCell): CompareRow => ({
    label,
    cells: columns.map((c) => (c.kind === "assessed" ? pick(c) : null)),
  });
  return [
    row("Passage", (c) => c.passage),
    row("Hazards", (c) => c.hazards),
    ...DISCOMFORT_KINDS.map((k) => row(sentenceCase(DISCOMFORT_LABEL[k]), (c) => c.discomfort[k])),
    row("Limits", (c) => ({ text: c.meets ? MEETS_TEXT : "", note: null, verdict: null })),
  ];
};
