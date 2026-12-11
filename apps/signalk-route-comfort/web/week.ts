/** The week of departures as data: which departures to survey, what to say about them, and the compact grid built from the survey. Pure. */
import { DISCOMFORT_KINDS, DISCOMFORT_LABEL } from "../src/core/discomfortSet";
import type { DepartureSummary } from "../src/core/departure";
import type { Limits } from "../src/core/limits";
import { mpsToKn } from "@route-comfort/kernel";
import type { Survey, SurveyCell } from "../src/plugin/survey";
import { marineForecastEndMs } from "@route-comfort/open-meteo";
import type { AssessBody } from "./api";
import {
  compareColumns,
  discomfortLevel,
  hazardLevel,
  type CellVerdict,
  type CompareCell,
  type CompareColumn,
  type DiscomfortLevel,
  type HazardLevel,
} from "./compare";
import { sentenceCase } from "./text";
import { formatDuration, formatTime, localInputToIso } from "./view";

export const WEEK_STEP_HOURS = 3;
/** The most departures the plugin surveys at once. */
export const MAX_WEEK_DEPARTURES = 64;
/** The most departures opened as a full assessment at once. */
export const MAX_OPENED = 12;

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
/** Local days to try: the forecast reaches 8 days from UTC midnight, which can fall on a ninth local day. */
const DAYS_TRIED = 10;
const HOURS_PER_DAY = 24;

export interface WeekPlan {
  readonly departures: readonly string[];
  readonly text: string;
}

/** The local calendar date ("2026-06-03") of a moment in `timeZone`. */
const localDate = (ms: number, timeZone: string): string =>
  new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(ms));

const addDays = (date: string, days: number): string =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);

const boundaryHours: readonly number[] = Array.from({ length: HOURS_PER_DAY / WEEK_STEP_HOURS }, (_, i) => i * WEEK_STEP_HOURS);

/** Every local boundary from today on, in time order, each strictly after the one before it. */
const boundariesFrom = (nowMs: number, timeZone: string): readonly string[] => {
  const today = localDate(nowMs, timeZone);
  return Array.from({ length: DAYS_TRIED }, (_, d) => addDays(today, d))
    .flatMap((day) => boundaryHours.map((h) => localInputToIso(`${day}T${String(h).padStart(2, "0")}:00`, timeZone)))
    .flatMap((iso) => (iso === null ? [] : [iso]))
    .reduce<readonly string[]>((kept, iso) => {
      const prev = kept[kept.length - 1];
      return Date.parse(iso) > nowMs && (prev === undefined || Date.parse(iso) > Date.parse(prev)) ? [...kept, iso] : kept;
    }, []);
};

const planText = (departures: readonly string[], passageHours: number | null, speedMps: number | null, timeZone: string): string => {
  const first = departures[0];
  const last = departures[departures.length - 1];
  if (first === undefined || last === undefined) {
    return passageHours === null || speedMps === null
      ? "No departures fit the forecast."
      : `This passage takes about ${formatDuration(passageHours)} at ${mpsToKn(speedMps).toFixed(1)} kn, longer than the forecast reaches. The week can't be shown.`;
  }
  const head =
    passageHours === null || speedMps === null
      ? "Passage time unknown: departures run to the end of the forecast"
      : `About ${formatDuration(passageHours)} at ${mpsToKn(speedMps).toFixed(1)} kn`;
  const count = `${departures.length} departure${departures.length === 1 ? "" : "s"}`;
  return `${head} · ${count}, ${formatTime(first, timeZone)} to ${formatTime(last, timeZone)}`;
};

/** Departures every 3 hours on the local clock, from the next boundary until the forecast no longer covers the passage. */
export const weekPlan = (o: {
  readonly nowMs: number;
  readonly timeZone: string;
  /** Null when the route's length or the speed is unknown. */
  readonly lengthM: number | null;
  readonly speedMps: number | null;
}): WeekPlan => {
  const passageHours = o.lengthM === null || o.speedMps === null || o.speedMps <= 0 ? null : o.lengthM / o.speedMps / 3600;
  const endMs = marineForecastEndMs(o.nowMs);
  const candidates = boundariesFrom(o.nowMs, o.timeZone);
  const fits = (iso: string): boolean => Date.parse(iso) + (passageHours ?? 0) * HOUR_MS <= endMs;
  const over = candidates.findIndex((iso) => !fits(iso));
  const departures = candidates.slice(0, over < 0 ? candidates.length : over).slice(0, MAX_WEEK_DEPARTURES);
  return { departures, text: planText(departures, passageHours, o.speedMps, o.timeZone) };
};

export interface WeekCell {
  readonly glyph: string;
  readonly verdict: CellVerdict;
  readonly level: HazardLevel | DiscomfortLevel;
  /** The cell's text and note, for a screen reader. */
  readonly label: string;
}

export interface WeekColumn {
  readonly departureIso: string;
  /** The local hour, two digits. */
  readonly hour: string;
  readonly meetsGlyph: "✓" | "?" | "·";
}

export interface WeekDay {
  readonly label: string;
  readonly span: number;
}

export interface WeekGrid {
  readonly days: readonly WeekDay[];
  readonly columns: readonly WeekColumn[];
  /** Hazards, then each discomfort kind; one cell per column. */
  readonly rows: readonly { readonly label: string; readonly cells: readonly WeekCell[] }[];
}

const GLYPH: Readonly<Record<HazardLevel | DiscomfortLevel, string>> = {
  none: "·",
  caution: "▲",
  warning: "▲",
  low: "░",
  moderate: "▒",
  high: "▓",
  unknown: "?",
};

const weekCell = (cell: CompareCell, level: HazardLevel | DiscomfortLevel): WeekCell => {
  const verdict = cell.verdict ?? "within";
  return {
    glyph: verdict === "cantTell" ? "?" : GLYPH[level],
    verdict,
    level,
    label: [cell.text, ...(cell.note === null ? [] : [cell.note])].join(", "),
  };
};

type Assessed = Extract<CompareColumn, { kind: "assessed" }>;
interface Readable {
  readonly column: Assessed;
  readonly summary: DepartureSummary;
  readonly departure: string;
}

const readableOf = (cell: SurveyCell, column: CompareColumn | undefined): readonly Readable[] =>
  "summary" in cell && column !== undefined && column.kind === "assessed"
    ? [{ column, summary: cell.summary, departure: cell.departure }]
    : [];

const meetsGlyphOf = (column: Assessed, summary: DepartureSummary): WeekColumn["meetsGlyph"] => {
  if (column.meets) return "✓";
  const verdicts = [column.hazards, ...DISCOMFORT_KINDS.map((k) => column.discomfort[k])].map((c) => c.verdict);
  return !verdicts.includes("over") && (verdicts.includes("cantTell") || !summary.complete) ? "?" : "·";
};

const hourOf = (iso: string, timeZone: string): string =>
  new Intl.DateTimeFormat("en-US", { timeZone, hour: "2-digit", hourCycle: "h23" }).format(new Date(iso));

const dayOf = (iso: string, timeZone: string): { readonly key: string; readonly label: string } => {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone, weekday: "short", day: "numeric" }).formatToParts(new Date(iso));
  const part = (type: string): string => parts.find((p) => p.type === type)?.value ?? "";
  return { key: localDate(Date.parse(iso), timeZone), label: `${part("weekday")} ${part("day")}` };
};

const daysOf = (departures: readonly string[], timeZone: string): readonly WeekDay[] =>
  departures
    .map((iso) => dayOf(iso, timeZone))
    .reduce<readonly { readonly key: string; readonly label: string; readonly span: number }[]>((days, day) => {
      const last = days[days.length - 1];
      return last !== undefined && last.key === day.key
        ? [...days.slice(0, -1), { ...last, span: last.span + 1 }]
        : [...days, { ...day, span: 1 }];
    }, [])
    .map(({ label, span }) => ({ label, span }));

/** The survey's departures as columns and rows of one-glyph cells, marked against `limits`. Cells the plugin could not read are dropped. */
export const weekGrid = (survey: Survey, limits: Limits, timeZone: string): WeekGrid => {
  const columns = compareColumns(survey, limits);
  const readable = survey.cells.flatMap((cell, i) => readableOf(cell, columns[i]));
  return {
    days: daysOf(
      readable.map((r) => r.departure),
      timeZone,
    ),
    columns: readable.map((r) => ({
      departureIso: r.departure,
      hour: hourOf(r.departure, timeZone),
      meetsGlyph: meetsGlyphOf(r.column, r.summary),
    })),
    rows: [
      { label: "Hazards", cells: readable.map((r) => weekCell(r.column.hazards, hazardLevel(r.summary))) },
      ...DISCOMFORT_KINDS.map((k) => ({
        label: sentenceCase(DISCOMFORT_LABEL[k]),
        cells: readable.map((r) => weekCell(r.column.discomfort[k], discomfortLevel(r.summary.discomfortHours[k], r.summary.totalHours))),
      })),
    ],
  };
};

/** Open or close a departure: time order, no duplicates, at most MAX_OPENED (a 13th does nothing). */
export const toggleOpened = (opened: readonly string[], departureIso: string): readonly string[] => {
  if (opened.includes(departureIso)) return opened.filter((d) => d !== departureIso);
  return opened.length >= MAX_OPENED ? opened : [...opened, departureIso].sort((a, b) => Date.parse(a) - Date.parse(b));
};

export const weekOpenBody = (routeId: string, opened: readonly string[]): AssessBody => ({ routeId, departures: opened });
