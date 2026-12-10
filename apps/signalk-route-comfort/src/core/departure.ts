/**
 * A departure summarised in time order, with no score and no ranking.
 * The skipper decides; this says what each departure holds.
 */
import type { Level } from "./discomfort";
import { DISCOMFORT_KINDS, DISCOMFORT_LABEL, type DiscomfortKind } from "./discomfortSet";
import { hoursPhrase } from "@route-comfort/kernel";
import { HAZARD_LABEL, SEVERITY_TITLE } from "./hazards";
import { runsBy } from "./runs";
import type { AppThresholds } from "./thresholds";
import {
  FORECAST_GAPS,
  forecastCoverage,
  isForecastGap,
  segmentHazards,
  type AssessedOption,
  type ForecastGap,
  type SegmentReport,
  type TackHazard,
} from "./report";

const HOUR_MS = 3600_000;
/** Hours; absorbs float noise when a sum of segment hours is compared with arrival minus departure. */
const HOURS_EPSILON = 1e-6;

const allUnknown = (unknownHours: number, totalHours: number): boolean => unknownHours >= totalHours - HOURS_EPSILON;

/** A segment's hazard, from whichever tack it is on (the boat sails both tacks of a tacking segment). */
export interface SegmentHazard extends TackHazard {
  readonly segmentIndex: number;
  readonly startTime: string;
}

export interface DiscomfortHours {
  readonly moderate: number;
  readonly high: number;
  readonly unknown: number;
}

export interface LegTack {
  readonly legIndex: number;
  readonly tack: "port" | "starboard";
  /** Both tacks are recommended somewhere on this leg. */
  readonly mixed: boolean;
}

export interface DepartureSummary {
  readonly departure: string;
  readonly arrival: string;
  readonly totalHours: number;
  /** true when every segment's forecast is complete (the shared gap rule, `forecastCoverage`). */
  readonly complete: boolean;
  /** Hours slower than the fastest departure with real timing (`hasTiming`); null for one without. Set by withTimeDifferences. */
  readonly slowerThanFastestHours: number | null;
  readonly hazards: readonly SegmentHazard[];
  readonly discomfortHours: Readonly<Record<DiscomfortKind, DiscomfortHours>>;
  readonly nightHours: number;
  /** Hours of forecast gaps of any kind (the shared gap rule): the sum of gapHours. */
  readonly unknownHours: number;
  /** Hours of each kind of gap. */
  readonly gapHours: Readonly<Record<ForecastGap, number>>;
  readonly headline: string;
  readonly legTacks: readonly LegTack[];
}

const hoursOf = (s: SegmentReport): number => (Date.parse(s.endTime) - Date.parse(s.startTime)) / HOUR_MS;
const sum = (xs: readonly number[]): number => xs.reduce((a, b) => a + b, 0);
const chosen = (s: SegmentReport): AssessedOption | undefined => s.options[s.recommended];
const levelOf = (s: SegmentReport, kind: DiscomfortKind): Level | undefined => chosen(s)?.discomfort[kind].level;

interface TackDistance {
  readonly port: number;
  readonly starboard: number;
}

const legTacks = (segments: readonly SegmentReport[]): readonly LegTack[] => {
  const byLeg = segments.reduce<ReadonlyMap<number, TackDistance>>((acc, s) => {
    const tack = chosen(s)?.option.tack;
    if ((s.mode !== "tacking" && s.mode !== "gybing") || (tack !== "port" && tack !== "starboard")) return acc;
    const d = acc.get(s.legIndex) ?? { port: 0, starboard: 0 };
    const next: TackDistance = { ...d, [tack]: d[tack] + s.distanceM };
    return new Map([...acc, [s.legIndex, next]]);
  }, new Map());
  return [...byLeg.entries()]
    .sort(([a], [b]) => a - b)
    .map(([legIndex, d]) => ({
      legIndex,
      tack: d.port > d.starboard ? "port" : "starboard",
      mixed: d.port > 0 && d.starboard > 0,
    }));
};

const hoursWhere = (segments: readonly SegmentReport[], pred: (s: SegmentReport) => boolean): number =>
  sum(segments.filter(pred).map(hoursOf));

const discomfortHoursFor = (segments: readonly SegmentReport[], kind: DiscomfortKind): DiscomfortHours => ({
  moderate: hoursWhere(segments, (s) => levelOf(s, kind) === "moderate"),
  high: hoursWhere(segments, (s) => levelOf(s, kind) === "high"),
  unknown: hoursWhere(segments, (s) => (levelOf(s, kind) ?? "unknown") === "unknown"),
});

const gapHoursOf = (segments: readonly SegmentReport[]): Readonly<Record<ForecastGap, number>> =>
  Object.fromEntries(FORECAST_GAPS.map((g) => [g, hoursWhere(segments, (s) => forecastCoverage(s) === g)])) as Readonly<
    Record<ForecastGap, number>
  >;

interface Stretch {
  readonly kind: DiscomfortKind;
  readonly startIndex: number;
  readonly hours: number;
  readonly highHours: number;
  readonly worst: "moderate" | "high";
}

const isRough = (s: SegmentReport, kind: DiscomfortKind): boolean => {
  const level = levelOf(s, kind);
  return level === "moderate" || level === "high";
};

/**
 * Consecutive segments (by position) at moderate or worse for one kind; a noForecast segment breaks a run. Segments are
 * numbered from 0 without gaps, so a position plus one is the segment number shown elsewhere.
 */
const runsOf = (segments: readonly SegmentReport[], kind: DiscomfortKind): readonly Stretch[] =>
  runsBy(segments, (s) => isRough(s, kind))
    .filter((r) => r.key)
    .map((r) => ({
      kind,
      startIndex: r.startIndex,
      hours: sum(r.items.map((s) => hoursOf(s))),
      highHours: sum(r.items.filter((s) => levelOf(s, kind) === "high").map((s) => hoursOf(s))),
      worst: r.items.some((s) => levelOf(s, kind) === "high") ? "high" : "moderate",
    }));

const kindOrder = (k: DiscomfortKind): number => DISCOMFORT_KINDS.indexOf(k);

/** Per kind the single longest run (first on a tie), kept at 1 h or more, the three longest, in start order. */
const stretchesOf = (segments: readonly SegmentReport[]): readonly Stretch[] => {
  const ranked = DISCOMFORT_KINDS.map((kind) =>
    runsOf(segments, kind).reduce<Stretch | undefined>(
      (best, r) => (best === undefined || Math.round(r.hours) > Math.round(best.hours) ? r : best),
      undefined,
    ),
  )
    .filter((r): r is Stretch => r !== undefined && Math.round(r.hours) >= 1)
    .sort((a, b) => Math.round(b.hours) - Math.round(a.hours) || a.startIndex - b.startIndex || kindOrder(a.kind) - kindOrder(b.kind));
  return ranked.slice(0, 3).sort((a, b) => a.startIndex - b.startIndex || kindOrder(a.kind) - kindOrder(b.kind));
};

const stretchText = (s: Stretch, first: boolean): string => {
  const cap = (word: string): string => (first ? word.charAt(0).toUpperCase() + word.slice(1) : word);
  const where = `${DISCOMFORT_LABEL[s.kind]} for ${Math.round(s.hours)} h from segment ${s.startIndex + 1}`;
  if (s.worst === "moderate") return `${cap("moderate")} ${where}`;
  return s.highHours >= s.hours ? `${cap("high")} ${where}` : `${cap("moderate")} to high ${where}, ${hoursPhrase(s.highHours)} of it high`;
};

const noHazardSentence = (unknownHours: number, totalHours: number): string => {
  if (unknownHours === 0) return "No hazards found throughout.";
  return allUnknown(unknownHours, totalHours)
    ? "No hazards found by the checks that could run."
    : "No hazards where the forecast is complete.";
};

const safetySentence = (hazards: readonly SegmentHazard[], unknownHours: number, totalHours: number): string => {
  if (hazards.length === 0) return noHazardSentence(unknownHours, totalHours);
  const n = new Set(hazards.map((h) => h.segmentIndex)).size;
  const labels = [...new Set(hazards.map((h) => HAZARD_LABEL[h.kind]))];
  return `Safety hazards on ${n} segment${n === 1 ? "" : "s"}: ${labels.join(", ")}.`;
};

const GAP_PHRASE: Readonly<Record<ForecastGap, (hours: string) => string>> = {
  missing: (h) => `no forecast for ${h}`,
  noSeaState: (h) => `sea state unknown for ${h} (wind checks only)`,
  noWaveDirections: (h) => `wave directions unknown for ${h} (wind and height checks only)`,
};

/** "No forecast for 2 h; sea state unknown for 3 h (wind checks only)." Nothing when there is no gap. */
const gapSentence = (gapHours: Readonly<Record<ForecastGap, number>>): readonly string[] => {
  const text = FORECAST_GAPS.filter((g) => gapHours[g] > 0)
    .map((g) => GAP_PHRASE[g](hoursPhrase(gapHours[g])))
    .join("; ");
  return text === "" ? [] : [`${text.charAt(0).toUpperCase()}${text.slice(1)}.`];
};

/** The discomfort sentence, never calm over unknown or short data. null when every hour is unknown. */
const discomfortSentence = (segments: readonly SegmentReport[], stretches: readonly Stretch[], unknownHours: number): string | null => {
  if (stretches.length > 0) return `${stretches.map((x, i) => stretchText(x, i === 0)).join("; ")}.`;
  const anyRough = DISCOMFORT_KINDS.some((k) => segments.some((s) => isRough(s, k)));
  if (anyRough) return "Moderate or worse discomfort, but never for an hour at a stretch.";
  if (unknownHours === 0) return "No moderate or worse discomfort.";
  const totalHours = sum(segments.map(hoursOf));
  return allUnknown(unknownHours, totalHours) ? null : "No moderate or worse discomfort where the forecast is complete.";
};

export function headline(segments: readonly SegmentReport[], s: Pick<DepartureSummary, "hazards" | "unknownHours" | "gapHours">): string {
  if (segments.length === 0) return "No segments to assess.";
  const totalHours = sum(segments.map(hoursOf));
  // A wholly missing forecast has nothing to report: no sentence about hazards, not even a vacuous one.
  if (s.hazards.length === 0 && allUnknown(s.gapHours.missing, totalHours)) {
    return "No forecast to assess for the whole passage.";
  }
  return [
    safetySentence(s.hazards, s.unknownHours, totalHours),
    ...gapSentence(s.gapHours),
    ...[discomfortSentence(segments, stretchesOf(segments), s.unknownHours)].filter((x): x is string => x !== null),
  ].join(" ");
}

export function summarizeDeparture(departureMs: number, segments: readonly SegmentReport[]): DepartureSummary {
  const last = segments[segments.length - 1];
  const arrivalMs = last === undefined ? departureMs : Date.parse(last.endTime);
  const hazards = segments.flatMap((s) => segmentHazards(s).map((h) => ({ ...h, segmentIndex: s.index, startTime: s.startTime })));
  const gapHours = gapHoursOf(segments);
  const unknownHours = sum(FORECAST_GAPS.map((g) => gapHours[g]));
  return {
    departure: new Date(departureMs).toISOString(),
    arrival: new Date(arrivalMs).toISOString(),
    totalHours: (arrivalMs - departureMs) / HOUR_MS,
    complete: segments.length > 0 && !segments.some((s) => isForecastGap(s)),
    slowerThanFastestHours: null,
    hazards,
    discomfortHours: Object.fromEntries(DISCOMFORT_KINDS.map((k) => [k, discomfortHoursFor(segments, k)])) as Readonly<
      Record<DiscomfortKind, DiscomfortHours>
    >,
    nightHours: hoursWhere(segments, (s) => chosen(s)?.conditions.night === true),
    unknownHours,
    gapHours,
    headline: headline(segments, { hazards, unknownHours, gapHours }),
    legTacks: legTacks(segments),
  };
}

/**
 * The times and night hours are real when every segment has a wind forecast (the timeline sails the polar in it).
 * A stretch with wind but no wave data keeps them; a stretch with no forecast is motored at an assumed speed and has
 * no night record, so they are not.
 */
export const hasTiming = (s: Pick<DepartureSummary, "gapHours" | "totalHours">): boolean => s.gapHours.missing === 0 && s.totalHours > 0;

/** Fills slowerThanFastestHours against the fastest departure with real timing; the others stay null. */
export function withTimeDifferences(summaries: readonly DepartureSummary[]): readonly DepartureSummary[] {
  const fastest = Math.min(...summaries.filter(hasTiming).map((s) => s.totalHours));
  return summaries.map((s) => ({
    ...s,
    slowerThanFastestHours: hasTiming(s) && Number.isFinite(fastest) ? s.totalHours - fastest : null,
  }));
}

export type SafetyStatus = "warning" | "caution" | "none";
export type DiscomfortExtent = "briefly" | "part" | "most";

export const EXTENT_TEXT: Readonly<Record<DiscomfortExtent, string>> = {
  briefly: "briefly",
  part: "for part of the trip",
  most: "most of the trip",
} as const;

export interface DiscomfortChip {
  readonly kind: DiscomfortKind;
  readonly level: "moderate" | "high";
  readonly extent: DiscomfortExtent;
  readonly hours: number;
  readonly share: number;
  readonly text: string;
  readonly reason: string;
}

/** Two separate readouts, never combined, never ranked. */
export interface DepartureStatus {
  readonly safety: SafetyStatus;
  readonly safetyLabel: string;
  readonly safetyReason: string;
  /** No hazard was or could be assessed: no segments, no forecast, or no complete part. The label then says so. */
  readonly noData: boolean;
  readonly forecastGaps: boolean;
  readonly gapsLabel: string | null;
  readonly chips: readonly DiscomfortChip[];
}

const SAFETY_LABEL: Readonly<Record<SafetyStatus, string>> = {
  warning: SEVERITY_TITLE.warning,
  caution: SEVERITY_TITLE.caution,
  none: "No hazards found",
};

/** What a passage with no usable data reads as: never "no hazards found". */
type DataState = "ok" | "noSegments" | "noForecast" | "noCompletePart";

const dataStateOf = (s: Pick<DepartureSummary, "totalHours" | "unknownHours" | "gapHours">): DataState => {
  if (!Number.isFinite(s.totalHours) || s.totalHours <= 0) return "noSegments";
  if (allUnknown(s.gapHours.missing, s.totalHours)) return "noForecast";
  return allUnknown(s.unknownHours, s.totalHours) ? "noCompletePart" : "ok";
};

const NO_DATA_TEXT: Readonly<Record<Exclude<DataState, "ok">, { readonly label: string; readonly reason: string }>> = {
  noSegments: { label: "Nothing to assess", reason: "No segments to assess" },
  noForecast: { label: "No forecast to assess", reason: "No forecast for the whole passage" },
  noCompletePart: {
    label: "No complete forecast",
    reason: "No part of the passage has a complete forecast; the checks that could run found no hazard",
  },
};

const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? "" : "s"}`;

const safetyOf = (hazards: readonly SegmentHazard[]): SafetyStatus => {
  if (hazards.some((h) => h.severity === "warning")) return "warning";
  return hazards.length > 0 ? "caution" : "none";
};

const safetyReason = (safety: SafetyStatus, hazards: readonly SegmentHazard[], gaps: boolean): string => {
  if (safety === "none") return gaps ? "No hazards where the forecast is complete" : "No hazards in the forecast";
  const worst = hazards.filter((h) => h.severity === safety);
  const segments = new Set(worst.map((h) => h.segmentIndex)).size;
  const labels = [...new Set(worst.map((h) => HAZARD_LABEL[h.kind]))];
  return `${plural(worst.length, safety)} on ${plural(segments, "segment")}: ${labels.join(", ")}`;
};

const extentOf = (share: number, t: Pick<AppThresholds, "discomfortBrieflyShare" | "discomfortMostShare">): DiscomfortExtent => {
  if (share < t.discomfortBrieflyShare) return "briefly";
  return share >= t.discomfortMostShare ? "most" : "part";
};

const finiteHours = (x: number): boolean => Number.isFinite(x) && x > 0;

const chipFor = (
  kind: DiscomfortKind,
  h: DiscomfortHours,
  totalHours: number,
  t: Pick<AppThresholds, "discomfortBrieflyShare" | "discomfortMostShare">,
): readonly DiscomfortChip[] => {
  const hours = h.moderate + h.high;
  if (!finiteHours(hours) || !finiteHours(totalHours) || !Number.isFinite(h.high)) return [];
  // The hours are a part of the passage; clamp in case the two were summed from different segments.
  const share = Math.min(1, hours / totalHours);
  const level = h.high > 0 ? "high" : "moderate";
  const extent = extentOf(share, t);
  const highNote = h.high > 0 ? ` (high for ${hoursPhrase(h.high)})` : "";
  return [
    {
      kind,
      level,
      extent,
      hours,
      share,
      text: `${DISCOMFORT_LABEL[kind]}: ${level}, ${EXTENT_TEXT[extent]}`,
      reason: `${hoursPhrase(hours)} at moderate or worse, ${Math.round(share * 100)}% of the ${Math.round(totalHours)} h passage${highNote}`,
    },
  ];
};

export function departureStatus(
  s: DepartureSummary,
  t: Pick<AppThresholds, "discomfortBrieflyShare" | "discomfortMostShare">,
): DepartureStatus {
  const data = dataStateOf(s);
  const safety = safetyOf(s.hazards);
  const noData = data !== "ok" && safety === "none" ? NO_DATA_TEXT[data] : null;
  const forecastGaps = data !== "noSegments" && s.unknownHours > 0;
  return {
    safety,
    safetyLabel: noData?.label ?? SAFETY_LABEL[safety],
    safetyReason: noData?.reason ?? safetyReason(safety, s.hazards, forecastGaps),
    noData: noData !== null,
    forecastGaps,
    gapsLabel: forecastGaps ? `Forecast gaps: ${hoursPhrase(s.unknownHours)}` : null,
    chips: DISCOMFORT_KINDS.flatMap((k) => chipFor(k, s.discomfortHours[k], s.totalHours, t)),
  };
}
