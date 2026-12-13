/**
 * The view model: turns a stored assessment into what the page shows.
 * Pure and framework-free: no Preact, no DOM, no clock. Components only render what this returns.
 * Safety and discomfort are kept apart, and missing data reads as unknown, never as the lowest level.
 */
import { estimatedFields, type BoatFields, type BoatProfile } from "@route-comfort/boat";
import { hasTiming } from "../src/core/departure";
import { type Level, HAZARD_LABEL, SEVERITY_RANK, SEVERITY_TITLE, type Hazard, POINT_OF_SAIL_LABEL } from "@route-comfort/sea-state";
import { DISCOMFORT_KINDS, DISCOMFORT_LABEL, type DiscomfortKind } from "../src/core/discomfortSet";
import {
  fmtDeg,
  fmtKn,
  fmtM,
  fmtS,
  hoursPhrase,
  sideLabel,
  waveLabel,
  type Provenance,
  type Valued,
  mpsToKn,
  mToNm,
  radToDeg,
} from "@route-comfort/kernel";
import {
  FORECAST_GAPS,
  forecastCoverage,
  GAP_TEXT,
  segmentHazards,
  type AssessedOption,
  type ForecastCoverage,
  type ForecastGap,
  type SegmentReport,
  type StoredConditions,
} from "../src/core/report";
import type { SegmentMode } from "@route-comfort/route-timing";
import { heelPhrase } from "@route-comfort/sail-plan";
import type { Assessment } from "../src/plugin/store";
import { sentenceCase } from "./text";

export type Departure = Assessment["departures"][number];

/** Segment index → chosen option index. Segments missing here show the recommended option. */
export type TackSelection = Readonly<Record<number, number>>;

export interface DepartureCard {
  readonly departureIso: string;
  readonly departure: string;
  readonly totalLabel: string;
  /** Against the quickest complete departure: 'Quickest' 'of these departures', or 'Slower by' '+1 h 20 min' | 'forecast incomplete'. */
  readonly comparison: { readonly label: string; readonly value: string };
  readonly headline: string;
  readonly hasHazard: boolean;
  readonly safetyBadge: { readonly label: string; readonly reason: string; readonly className: string };
  readonly gapsBadge: { readonly label: string } | null;
  readonly chips: readonly { readonly text: string; readonly reason: string; readonly className: string }[];
  readonly discomfortLines: readonly string[];
  readonly nightLabel: string;
  readonly complete: boolean;
  /** "Whole passage", or how many segments have each kind of forecast gap (the shared gap rule). */
  readonly forecastLabel: string;
  /**
   * 'Sail plan: 3 changes (1 at night)' | 'Sail plan: no changes' | 'Sail plan: not sailing' | 'Sail plan: no wind forecast',
   * with ', wind unknown on 2 segments' when part of a plan is unknown.
   */
  readonly sailPlanLine: string;
}

export interface DiscomfortBadge {
  readonly kind: DiscomfortKind;
  readonly label: string;
  readonly level: Level;
  readonly text: string;
}

export interface WorkingLine {
  readonly group: "Wind" | "Waves" | "Boat" | "Current" | "Sail" | "Envelope";
  readonly label: string;
  readonly value: string;
  /** 'forecast' | 'computed' | 'settings' | 'Signal K <path>' | '<model> listing' | an estimate's own text, which begins "estimated …" */
  readonly provenance: string;
}

export interface SegmentRow {
  readonly index: number;
  /** 1-based, as in Freeboard notes. */
  readonly number: number;
  readonly eta: string;
  readonly legLabel: string;
  readonly mode: SegmentMode;
  readonly tackLabel: string;
  readonly hasTackChoice: boolean;
  /** Index of the option shown; -1 when there is none. */
  readonly chosen: number;
  /** The option a "switch tack" control moves to; null when there is no choice. */
  readonly alternative: number | null;
  readonly onBoard: string;
  readonly hazards: readonly Hazard[];
  /** Hazards found only (or worse) on the tack not shown, each with its reason: the boat sails both tacks. */
  readonly otherTack: readonly string[];
  /** The worst severity among the other tack's lines, for styling; null with none. */
  readonly otherTackSeverity: Hazard["severity"] | null;
  readonly safetyLabel: string;
  /** 'safety-none' | 'safety-caution' | 'safety-warning' | 'safety-unknown', or 'safety-none safety-other-<severity>' above another tack's hazard */
  readonly safetyClass: string;
  /** Moderate and above, plus unknown. */
  readonly discomfort: readonly DiscomfortBadge[];
  readonly working: readonly WorkingLine[];
  readonly notes: readonly string[];
}

const MINUTES_PER_HOUR = 60;

/** "13 h 20 min"; "45 min" under an hour. */
export function formatDuration(hours: number): string {
  const total = Math.round(hours * MINUTES_PER_HOUR);
  const h = Math.floor(total / MINUTES_PER_HOUR);
  const m = total % MINUTES_PER_HOUR;
  return h === 0 ? `${m} min` : `${h} h ${String(m).padStart(2, "0")} min`;
}

export const formatTime = (iso: string, timeZone: string): string =>
  new Intl.DateTimeFormat("en-US", {
    timeZone,
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(new Date(iso));

/** "18:10": the dusk line sits beside the change's own date and time, a few hours earlier. */
export const formatClock = (iso: string, timeZone: string): string =>
  new Intl.DateTimeFormat("en-US", { timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(iso));

const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? "" : "s"}`;

const PART_ONLY = " (forecast part only)";
const NONE_IN_PART = "None in the forecast part";

/** For a departure with stretches that have no forecast, a figure covers the forecast part only and must say so. */
const partial = (label: string | null, complete: boolean): string => {
  if (complete) return label ?? "None";
  return label === null ? NONE_IN_PART : `${label}${PART_ONLY}`;
};

const durationOrNull = (hours: number): string | null => (Math.round(hours * MINUTES_PER_HOUR) === 0 ? null : formatDuration(hours));

function comparison(slowerHours: number | null): DepartureCard["comparison"] {
  if (slowerHours === null) return { label: "Slower by", value: "forecast incomplete" };
  return Math.round(slowerHours * MINUTES_PER_HOUR) === 0
    ? { label: "Quickest", value: "of these departures" }
    : { label: "Slower by", value: `+${formatDuration(slowerHours)}` };
}

const GAP_COUNT_TEXT: Readonly<Record<ForecastGap, string>> = {
  missing: "without a forecast",
  noSeaState: "with the sea state unknown",
  noWaveDirections: "with wave directions unknown",
};

/** "Whole passage", or "2 of 10 segments without a forecast, 3 with the sea state unknown". */
function forecastLabel(d: Departure): string {
  if (d.summary.complete) return "Whole passage";
  const coverage = d.segments.map((s) => forecastCoverage(s));
  const total = d.segments.length;
  if (total === 0) return "No segments";
  return FORECAST_GAPS.map((g) => ({ g, n: coverage.filter((c) => c === g).length }))
    .filter(({ n }) => n > 0)
    .map(({ g, n }, i) => (i === 0 ? `${n} of ${total} segments ${GAP_COUNT_TEXT[g]}` : `${n} ${GAP_COUNT_TEXT[g]}`))
    .join(", ");
}

/** "Shilshole to Neah Bay, assessed Wed, Dec 2, 16:00": which route and run the page is showing. */
export const resultHeading = (a: Readonly<Assessment>, timeZone: string): string =>
  `${a.routeName ?? a.routeId}, assessed ${formatTime(a.createdAt, timeZone)}`;

const discomfortLine = (kind: DiscomfortKind, d: Departure): readonly string[] => {
  const h = d.summary.discomfortHours[kind];
  const parts = (
    [
      ["moderate", h.moderate],
      ["high", h.high],
      ["unknown", h.unknown],
    ] as const
  )
    .filter(([, hours]) => Number.isFinite(hours) && hours > 0)
    .map(([level, hours]) => `${hoursPhrase(hours)} ${level}`);
  return parts.length === 0 ? [] : [`${sentenceCase(DISCOMFORT_LABEL[kind])}: ${parts.join(", ")}`];
};

/** Not sailing when every segment motors; otherwise nothing carried means the wind is unknown. No colour judgement. */
function sailPlanLine(d: Departure): string {
  const { carried, changes, starts, unknown } = d.sailPlan;
  const nothingCarried = carried.every((c) => c === null);
  const motoringEverywhere = d.segments.length > 0 && d.segments.every((s) => s.options[s.recommended]?.sail.basis === "motoring");
  const atNight = changes.filter((c) => c.flags.some((f) => f.kind === "night")).length;
  const unknownSegments = unknown.reduce((n, u) => n + u.lastSegment - u.firstSegment + 1, 0);
  const partlyUnknown = unknownSegments > 0 ? `, wind unknown on ${plural(unknownSegments, "segment")}` : "";
  const summary = ((): string => {
    if (nothingCarried) return motoringEverywhere ? "not sailing" : "no wind forecast";
    if (changes.length > 0) return `${plural(changes.length, "change")}${atNight > 0 ? ` (${atNight} at night)` : ""}${partlyUnknown}`;
    return starts.length > 0 ? `no changes${partlyUnknown}` : "no wind forecast";
  })();
  return `Sail plan: ${summary}`;
}

function card(d: Departure, timeZone: string): DepartureCard {
  const { summary: s, status } = d;
  return {
    departureIso: s.departure,
    departure: formatTime(s.departure, timeZone),
    totalLabel: formatDuration(s.totalHours),
    comparison: comparison(s.slowerThanFastestHours),
    headline: s.headline,
    hasHazard: s.hazards.length > 0,
    safetyBadge: {
      label: status.safetyLabel,
      reason: status.safetyReason,
      className: status.noData ? "badge-unknown" : `badge-${status.safety}`,
    },
    gapsBadge: status.gapsLabel === null ? null : { label: status.gapsLabel },
    chips: status.chips.map((c) => ({ text: c.text, reason: c.reason, className: `chip-${c.level}` })),
    discomfortLines: DISCOMFORT_KINDS.flatMap((k) => discomfortLine(k, d)),
    nightLabel: partial(durationOrNull(s.nightHours), hasTiming(s)),
    complete: s.complete,
    forecastLabel: forecastLabel(d),
    sailPlanLine: sailPlanLine(d),
  };
}

/** One card per departure, in time order. */
export const departureCards = (a: Readonly<Assessment>, timeZone: string): readonly DepartureCard[] =>
  [...a.departures].sort((x, y) => Date.parse(x.summary.departure) - Date.parse(y.summary.departure)).map((d) => card(d, timeZone));

// --- Sail plan --------------------------------------------------------------------------------------------

export interface SailPlanItem {
  readonly time: string;
  /** 1-based, as in the segment table. */
  readonly segment: number;
  readonly text: string;
  /** Why, with numbers, without repeating the text; empty when the text already says it. */
  readonly reason: string;
  /** The dusk suggestion line, or null. */
  readonly suggestion: string | null;
  readonly flags: readonly string[];
}

interface Timed {
  readonly ms: number;
  /** Ties at one time: the start or change first, then what was kept, then unknown. */
  readonly rank: number;
  readonly item: SailPlanItem;
}

/** The reefing schedule as the page lists it: the calibration and caveat once, then every event in time order. */
export function sailPlanView(
  d: Departure,
  timeZone: string,
): { readonly header: readonly string[]; readonly items: readonly SailPlanItem[] } {
  const plan = d.sailPlan;
  const nameOf = (i: number): string => plan.steps[i]?.name ?? `step ${i + 1}`;
  const item = (iso: string, segmentIndex: number, rank: number, rest: Omit<SailPlanItem, "time" | "segment">): Timed => ({
    ms: Date.parse(iso),
    rank,
    item: { time: formatTime(iso, timeZone), segment: segmentIndex + 1, ...rest },
  });
  const timed: readonly Timed[] = [
    ...plan.starts.map((s) => item(s.atIso, s.segmentIndex, 0, { text: s.text, reason: "", suggestion: null, flags: [] })),
    ...plan.changes.map((c) =>
      item(c.atIso, c.segmentIndex, 1, {
        text: `${c.kind === "reef" ? "Reef" : "Shake out"} to the ${nameOf(c.toStep)}`,
        reason: c.reason,
        suggestion:
          c.suggestedAtIso === null || c.suggestedSegmentIndex === null
            ? null
            : `Suggested at dusk, ${formatClock(c.suggestedAtIso, timeZone)} (segment ${c.suggestedSegmentIndex + 1}): needed from ${formatClock(c.atIso, timeZone)}`,
        flags: c.flags.map((f) => f.text),
      }),
    ),
    ...plan.holds.flatMap((h) => {
      const at = d.segments[h.segmentIndex]?.startTime;
      return at === undefined ? [] : [item(at, h.segmentIndex, 2, { text: h.reason, reason: "", suggestion: null, flags: [] })];
    }),
    ...plan.unknown.map((u) =>
      item(u.fromIso, u.firstSegment, 3, {
        text: `No wind forecast: sail step unknown (${u.firstSegment === u.lastSegment ? "segment" : "segments"} ${u.firstSegment === u.lastSegment ? u.firstSegment + 1 : `${u.firstSegment + 1}–${u.lastSegment + 1}`})`,
        reason: "",
        suggestion: null,
        flags: [],
      }),
    ),
  ];
  return {
    header: [plan.calibrationLabel, plan.caveat],
    items: [...timed].sort((a, b) => a.ms - b.ms || a.rank - b.rank).map((t) => t.item),
  };
}

// --- Segments ---------------------------------------------------------------------------------------------

const toDeg = (rad: number): number => Math.round(radToDeg(rad));
/** Signed TWA: negative is wind on the port side; dead ahead or astern has no side. */
const twaText = (d: number): string => (Math.abs(d) % 180 === 0 ? `${Math.abs(d)}°` : `${Math.abs(d)}° ${d < 0 ? "port" : "stbd"}`);

const NO_FORECAST_TEXT = "No forecast for this segment: conditions unknown.";

function tackLabel(s: SegmentReport, chosen: number): string {
  const tack = s.options[chosen]?.option.tack;
  if (s.mode === "noForecast" || tack === undefined) return "No forecast";
  if (s.mode === "motoring") return "Motoring";
  if (tack === "direct") return "Direct";
  const side = tack === "port" ? "Port" : "Starboard";
  const manoeuvre = s.mode === "gybing" ? "gybe" : "tack";
  return `${side} ${manoeuvre}${chosen === s.recommended ? " (recommended)" : ""}`;
}

const chosenOption = (s: SegmentReport, selection: TackSelection): number => {
  const pick = selection[s.index];
  return pick !== undefined && s.options[pick] !== undefined ? pick : s.recommended;
};

const worstSeverity = (hazards: readonly Hazard[]): Hazard["severity"] | null =>
  hazards.reduce<Hazard["severity"] | null>((w, h) => (w === null || SEVERITY_RANK[h.severity] > SEVERITY_RANK[w] ? h.severity : w), null);

/**
 * The hazards shown; else the gap (never "None" where a check could not run); else None, which says "on this tack"
 * when the other tack has a hazard, so the cell never reads clear above a warning.
 */
function safetyOf(
  hazards: readonly Hazard[],
  coverage: ForecastCoverage,
  otherTack: readonly Hazard[],
): { readonly label: string; readonly className: string } {
  if (hazards.length > 0) {
    const worst = hazards.reduce((w, h) => (SEVERITY_RANK[h.severity] > SEVERITY_RANK[w.severity] ? h : w));
    const kinds = [...new Set(hazards.map((h) => HAZARD_LABEL[h.kind]))];
    return { label: `${SEVERITY_TITLE[worst.severity]}: ${kinds.join(", ")}`, className: `safety-${worst.severity}` };
  }
  if (coverage === "complete") {
    const other = worstSeverity(otherTack);
    return other === null
      ? { label: "None", className: "safety-none" }
      : { label: "None on this tack", className: `safety-none safety-other-${other}` };
  }
  return { label: coverage === "missing" ? "Unknown" : GAP_TEXT[coverage], className: "safety-unknown" };
}

const SHOWN_LEVELS: readonly Level[] = ["moderate", "high", "unknown"];

const discomfortBadges = (picked: AssessedOption | undefined): readonly DiscomfortBadge[] =>
  DISCOMFORT_KINDS.flatMap((kind) => {
    const level: Level = picked?.discomfort[kind].level ?? "unknown";
    const label = sentenceCase(DISCOMFORT_LABEL[kind]);
    return SHOWN_LEVELS.includes(level) ? [{ kind, label, level, text: `${label}: ${level}` }] : [];
  });

// Provenance, in words.
const PROVENANCE_TEXT: { readonly [K in Provenance["kind"]]: (p: Extract<Provenance, { kind: K }>) => string } = {
  entered: () => "settings",
  signalK: (p) => `Signal K ${p.path}`,
  model: (p) => `${p.model} listing`,
  // Each estimate's text already says how it was estimated ("estimated with IMO A.562 from ...").
  estimated: (p) => p.from,
};
const provenanceText = (p: Provenance): string => (PROVENANCE_TEXT[p.kind] as (p: Provenance) => string)(p);

/** "estimated (typically ±7.6%)" for a dimension, else just "estimated": the long reason is in the working. */
const shortProvenance = (p: Provenance): string => {
  if (p.kind !== "estimated") return provenanceText(p);
  return p.typicalErrorPct === undefined ? "estimated" : `estimated (typically ±${p.typicalErrorPct.toFixed(1)}%)`;
};

const trimmed = (n: number, digits: number): string => String(Number(n.toFixed(digits)));

const FIGURES: readonly { readonly field: keyof BoatFields; readonly label: string; readonly format: (v: number | string) => string }[] = [
  { field: "loaM", label: "Length overall", format: (v) => `${trimmed(Number(v), 2)} m` },
  { field: "lwlM", label: "Waterline length", format: (v) => `${trimmed(Number(v), 2)} m` },
  { field: "beamM", label: "Beam", format: (v) => `${trimmed(Number(v), 2)} m` },
  { field: "draftM", label: "Draft", format: (v) => `${trimmed(Number(v), 2)} m` },
  { field: "displacementKg", label: "Displacement", format: (v) => `${Math.round(Number(v))} kg` },
  { field: "ballastKg", label: "Ballast", format: (v) => `${Math.round(Number(v))} kg` },
  { field: "designYear", label: "Design year", format: (v) => String(v) },
  { field: "keelType", label: "Keel type", format: (v) => String(v) },
  { field: "designCategory", label: "Design category", format: (v) => String(v) },
  { field: "rollPeriodS", label: "Roll period", format: (v) => `${trimmed(Number(v), 1)} s` },
];

const fieldValues = (b: BoatProfile): Readonly<Record<keyof BoatFields, Valued<number | string> | null>> => ({
  loaM: b.loaM,
  lwlM: b.lwlM,
  beamM: b.beamM,
  draftM: b.draftM,
  displacementKg: b.displacementKg,
  ballastKg: b.ballastKg,
  designYear: b.designYear,
  keelType: b.keelType,
  designCategory: b.designCategory,
  rollPeriodS: b.rollPeriodS,
});

const boatFigures = (b: BoatProfile): readonly { readonly label: string; readonly value: string; readonly provenance: Provenance }[] => {
  const values = fieldValues(b);
  return FIGURES.flatMap((f) => {
    const v = values[f.field];
    return v === null ? [] : [{ label: f.label, value: f.format(v.value), provenance: v.provenance }];
  });
};

const fmtField = (field: keyof BoatFields, value: number): string => FIGURES.find((f) => f.field === field)?.format(value) ?? String(value);
const labelOf = (field: keyof BoatFields): string => FIGURES.find((f) => f.field === field)?.label ?? field;

/** Where each of the boat's figures came from, the polar that timed the route if there was one, then one line per disagreement between sources. */
export const boatSourcesLines = (a: Readonly<Assessment>): readonly string[] => [
  ...boatFigures(a.boat).map((f) => `${f.label} ${f.value}: ${shortProvenance(f.provenance)}`),
  ...(a.polar === undefined
    ? []
    : [`Polar: ${a.polar.name ?? "unnamed"} (${a.polar.provider}, performance factor ${a.polar.performanceFactor})`]),
  ...a.boat.conflicts.map((c) => `${labelOf(c.field)}: ${c.values.map((v) => `${v.source} ${fmtField(c.field, v.value)}`).join(", ")}`),
];

/** The boat model any figure came from, if one is picked. */
const pickedModel = (b: BoatProfile): string | undefined =>
  Object.values(fieldValues(b))
    .flatMap((v) => (v !== null && v.provenance.kind === "model" ? [v.provenance.model] : []))
    .at(0);

/** What to do about estimated figures: the picked model does not list them, or no model is picked. */
const estimatesAdvice = (model: string | undefined): string =>
  model === undefined
    ? "Enter them in the plugin settings, set them in Signal K, or pick your boat model to replace them."
    : `The boat model "${model}" does not list them: enter them in the plugin settings or set them in Signal K to replace them.`;

/** The estimated figures and what to do about them; null when the boat is fully known. */
export function estimatesBanner(a: Readonly<Assessment>): string | null {
  const fields = estimatedFields(a.boat);
  return fields.length === 0 ? null : `Using estimates for: ${fields.join(", ")}. ${estimatesAdvice(pickedModel(a.boat))}`;
}

const line = (group: WorkingLine["group"], label: string, value: string, provenance: string): WorkingLine => ({
  group,
  label,
  value,
  provenance,
});

const windLines = (c: StoredConditions): readonly WorkingLine[] =>
  c.wind === null
    ? [line("Wind", "Wind", "unknown: no wind forecast here", "forecast")]
    : [
        line("Wind", "True wind speed", `${fmtKn(c.wind.twsMps)} (Beaufort ${c.wind.beaufort})`, "forecast"),
        ...(c.wind.gustMps === null ? [] : [line("Wind", "Gust", fmtKn(c.wind.gustMps), "forecast")]),
        line("Wind", "True wind direction", `from ${fmtDeg(c.wind.twdRad)}`, "forecast"),
        line("Wind", "True wind angle", twaText(toDeg(c.wind.twaRad)), "computed"),
        line("Wind", "Apparent wind", `${fmtKn(c.wind.awsMps)} at ${twaText(toDeg(c.wind.awaRad))}`, "computed"),
        line("Wind", "Point of sail", POINT_OF_SAIL_LABEL[c.wind.pointOfSail], "computed"),
      ];

const waveLines = (c: StoredConditions): readonly WorkingLine[] => {
  if (c.waves === null) {
    return c.combinedOnly === null
      ? [line("Waves", "Waves", "unknown: no wave forecast here", "forecast")]
      : [
          line(
            "Waves",
            "Combined sea",
            `${fmtM(c.combinedOnly.hsM)}; direction and period unknown`,
            c.combinedOnly.source === null ? "forecast" : `forecast (${c.combinedOnly.source})`,
          ),
        ];
  }
  return [
    ...(c.waves.length === 0 ? [line("Waves", "Waves", "no system at or above the minimum height", "forecast")] : []),
    ...c.waves.flatMap((w) => [
      line("Waves", sentenceCase(waveLabel(w.kind)), `${fmtM(w.heightM)} at ${fmtS(w.periodS)} from ${fmtDeg(w.fromRad)}`, "forecast"),
      line(
        "Waves",
        `${sentenceCase(waveLabel(w.kind))} on the boat`,
        `${sideLabel(w.side, w.angleClass)}${w.encounterPeriodS === null ? "" : `, met every ${fmtS(w.encounterPeriodS)}`}, wavelength ${Math.round(w.wavelengthM)} m`,
        "computed",
      ),
    ]),
    ...(c.totalHsM === null ? [] : [line("Waves", "Total sea", fmtM(c.totalHsM), "computed")]),
  ];
};

/** The boat's figures come from the assessment's one copy of the profile. */
const boatLines = (option: AssessedOption["option"], boat: BoatProfile): readonly WorkingLine[] => [
  line("Boat", "Heading", `${((toDeg(option.headingRad) % 360) + 360) % 360}°`, "computed"),
  line("Boat", "Boat speed", `${trimmed(mpsToKn(option.boatSpeedMps), 1)} kn`, "computed"),
  ...boatFigures(boat).map((f) => line("Boat", f.label, f.value, provenanceText(f.provenance))),
];

const envelopeLines = (c: StoredConditions): readonly WorkingLine[] => [
  line(
    "Envelope",
    "Sea against the category",
    c.envelope.hsRatio === null
      ? `no limit to compare (category ${c.envelope.category} or no wave data)`
      : `${Math.round(c.envelope.hsRatio * 100)}% of the category ${c.envelope.category} wave height limit`,
    "computed",
  ),
  line(
    "Envelope",
    "Wind against the category",
    c.envelope.beaufortMargin === null
      ? `no limit to compare (category ${c.envelope.category} or no wind)`
      : `${c.envelope.beaufortMargin} Beaufort ${Math.abs(c.envelope.beaufortMargin) === 1 ? "force" : "forces"} of margin to the category ${c.envelope.category} limit`,
    "computed",
  ),
];

/** The tidal current applied to the segment's timing: where it comes from, how strong and which way the water flows. */
const currentLines = (current: SegmentReport["current"]): readonly WorkingLine[] =>
  current === undefined
    ? []
    : [
        line(
          "Current",
          "Current",
          `${current.source.stationName}, ${trimmed(mToNm(current.source.distanceM), 1)} nm away: ${trimmed(mpsToKn(current.driftMps), 1)} kn setting ${fmtDeg(current.setRad)}`,
          current.source.estimated ? "estimated (a subordinate station, with offsets from a reference station)" : "predicted",
        ),
      ];

/** The step the option carries and its heel, or the reason there is none (motoring, unknown wind). */
const sailLines = (picked: AssessedOption): readonly WorkingLine[] => {
  const { stepName, heelRad, reason } = picked.sail;
  return [line("Sail", "Sail", stepName !== null && heelRad !== null ? `${stepName}, heeling ${heelPhrase(heelRad)}` : reason, "computed")];
};

const workingLines = (picked: AssessedOption | undefined, boat: BoatProfile, current: SegmentReport["current"]): readonly WorkingLine[] =>
  picked === undefined
    ? []
    : [
        ...windLines(picked.conditions),
        ...waveLines(picked.conditions),
        ...boatLines(picked.option, boat),
        ...currentLines(current),
        ...sailLines(picked),
        ...envelopeLines(picked.conditions),
      ];

/** The reasons, with their numbers, behind every flag: hazards first, then discomfort at moderate or worse or unknown. */
const reasonNotes = (picked: AssessedOption | undefined): readonly string[] =>
  picked === undefined
    ? []
    : [
        ...picked.hazards.map((h) => `${SEVERITY_TITLE[h.severity]}: ${h.reason}`),
        ...DISCOMFORT_KINDS.flatMap((k) => {
          const d = picked.discomfort[k];
          return SHOWN_LEVELS.includes(d.level) ? [`${sentenceCase(DISCOMFORT_LABEL[k])} (${d.level}): ${d.reason}`] : [];
        }),
      ];

function segmentRow(s: SegmentReport, selection: TackSelection, timeZone: string, boat: BoatProfile): SegmentRow {
  const chosen = chosenOption(s, selection);
  const picked = s.options[chosen];
  // The same gap rule as the Freeboard notes and the departure summary, applied to the option shown.
  const hazards = picked?.hazards ?? [];
  const otherTack = segmentHazards(s, chosen).filter((h) => h.otherTackOnly);
  const safety = safetyOf(hazards, forecastCoverage(s, chosen), otherTack);
  return {
    index: s.index,
    number: s.index + 1,
    eta: formatTime(s.startTime, timeZone),
    legLabel: `Leg ${s.legIndex + 1}`,
    mode: s.mode,
    tackLabel: tackLabel(s, chosen),
    hasTackChoice: s.options.length > 1,
    chosen: picked === undefined ? -1 : chosen,
    alternative: s.options.length > 1 ? (chosen + 1) % s.options.length : null,
    onBoard: picked?.onBoard ?? NO_FORECAST_TEXT,
    hazards,
    otherTack: otherTack.map((h) => `On the other tack: ${h.severity}: ${HAZARD_LABEL[h.kind]}: ${h.reason}`),
    otherTackSeverity: worstSeverity(otherTack),
    safetyLabel: safety.label,
    safetyClass: safety.className,
    discomfort: discomfortBadges(picked),
    working: workingLines(picked, boat, s.current),
    notes: [...reasonNotes(picked), ...s.notes],
  };
}

/**
 * One row per segment, showing the chosen tack where there is a choice, else the recommended one. `boat` is the
 * assessment's boat profile, which the working's boat lines show.
 */
export const segmentRows = (d: Readonly<Departure>, selection: TackSelection, timeZone: string, boat: BoatProfile): readonly SegmentRow[] =>
  d.segments.map((s) => segmentRow(s, selection, timeZone, boat));

const HOUR_MS = 3600_000;

/** The plugin's default departure offsets (DEFAULT_SETTINGS); a test keeps the two in step. */
export const DEFAULT_OFFSETS_HOURS: readonly number[] = [0, 6, 12, 24];

/** How far the zone's wall clock is ahead of UTC at this instant, in ms. */
function zoneOffsetMs(ms: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "numeric",
    second: "numeric",
    hourCycle: "h23",
  }).formatToParts(new Date(ms));
  const part = (type: Intl.DateTimeFormatPartTypes): number => Number(parts.find((p) => p.type === type)?.value);
  const wallAsUtc = Date.UTC(part("year"), part("month") - 1, part("day"), part("hour"), part("minute"), part("second"));
  return wallAsUtc - Math.floor(ms / 1000) * 1000;
}

/** A wall-clock time held in UTC fields, as a datetime-local value ("2026-12-03T07:00"). */
const wallToInput = (wallMs: number): string => new Date(wallMs).toISOString().slice(0, 16);

/** The departure inputs a new page starts with: the next whole local hour, plus each offset. */
export function defaultDepartureInputs(nowMs: number, offsetsHours: readonly number[], timeZone: string): readonly string[] {
  const nextHour = Math.ceil((nowMs + zoneOffsetMs(nowMs, timeZone)) / HOUR_MS) * HOUR_MS;
  return offsetsHours.map((h) => wallToInput(nextHour + h * HOUR_MS));
}

const LOCAL_INPUT = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/;

/** A datetime-local value read as a time in `timeZone`, as ISO 8601 UTC; null when it isn't one. */
export function localInputToIso(value: string, timeZone: string): string | null {
  const m = LOCAL_INPUT.exec(value.trim());
  if (m === null) return null;
  const [y, mo, d, h, mi] = m.slice(1).map(Number) as [number, number, number, number, number];
  const wallAsUtc = Date.UTC(y, mo - 1, d, h, mi);
  // Two passes, because the offset to use is the one at the answer, which may differ across a DST change.
  const first = wallAsUtc - zoneOffsetMs(wallAsUtc, timeZone);
  return new Date(wallAsUtc - zoneOffsetMs(first, timeZone)).toISOString();
}

/** The departures to send; undefined when none are filled in, so the plugin uses its configured offsets. */
export function requestDepartures(inputs: readonly string[], timeZone: string): readonly string[] | undefined {
  const isos = inputs.flatMap((v) => {
    const iso = localInputToIso(v, timeZone);
    return iso === null ? [] : [iso];
  });
  return isos.length === 0 ? undefined : isos;
}

/** Who runs each forecast model, by model-name prefix (Open-Meteo's naming). */
const PROVIDERS: readonly (readonly [RegExp, string])[] = [
  [/^meteofrance/, "Météo-France"],
  [/^(gfs|ncep|hrrr)/, "NOAA"],
  [/^ecmwf/, "ECMWF"],
  [/^(icon|dwd)/, "DWD"],
  [/^gem/, "Environment and Climate Change Canada"],
  [/^(ukmo|metoffice)/, "Met Office"],
  [/^jma/, "JMA"],
];

const modelCredit = (model: string): string => {
  const provider = PROVIDERS.find(([re]) => re.test(model))?.[1];
  return provider === undefined ? model : `${provider} (${model})`;
};

export interface CreditParts {
  readonly before: string;
  readonly link: string;
  readonly href: string;
  readonly after: string;
}

/** The CC BY 4.0 credit the data's licence requires, in parts so the page can link Open-Meteo. */
export const creditParts = (models: readonly string[]): CreditParts => ({
  before: "Forecast data from ",
  link: "Open-Meteo.com",
  href: "https://open-meteo.com/",
  after: `, CC BY 4.0, free for non-commercial use only. Models: ${models.map(modelCredit).join(", ")}.`,
});

export const creditLine = (models: readonly string[]): string => {
  const p = creditParts(models);
  return `${p.before}${p.link}${p.after}`;
};
