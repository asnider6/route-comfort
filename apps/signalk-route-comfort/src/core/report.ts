/**
 * One segment's assessment: the conditions record, safety hazards, discomfort by kind and the on-board
 * description, per sailed option, plus the choice between tacks.
 */
import type { BoatProfile } from "@route-comfort/boat";
import {
  type SeakeepingBoat,
  buildConditions,
  type ConditionsRecord,
  type RecordInput,
  LEVEL_RANK,
  byHazardOrder,
  evaluateHazards,
  HAZARD_LABEL,
  SEVERITY_RANK,
  SEVERITY_TITLE,
  type Hazard,
} from "@route-comfort/sea-state";
import { describeOnBoard } from "./describe";
import { DISCOMFORT_KINDS, DISCOMFORT_LABEL, discomfortSet, type DiscomfortKind, type DiscomfortSet } from "./discomfortSet";
import { fmtKn, fmtM, type LatLon } from "@route-comfort/kernel";
import {
  heelDiscomfort,
  carriedSail,
  requiredSail,
  type SailAtSegment,
  type SailPlanConfig,
  type SailFlag,
  type ScheduleSegment,
} from "@route-comfort/sail-plan";
import type { Thresholds } from "./thresholds";
import type { CurrentReading, SailedOption, SegmentMode } from "@route-comfort/route-timing";

/**
 * The record as stored and returned: what is not held elsewhere. The boat is held once (`assessment.boat`), and the
 * mode, tack, heading and boat speed are on the segment and its option. Copies of them tripled the stored documents.
 */
export type StoredConditions = Omit<ConditionsRecord, "boat" | "mode" | "tack" | "headingRad" | "boatSpeedMps">;

/** The full record for one option of a segment, put back together from what is stored. */
export const recordFor = (s: Pick<SegmentReport, "mode">, o: AssessedOption, boat: SeakeepingBoat): ConditionsRecord => ({
  ...o.conditions,
  mode: s.mode,
  tack: o.option.tack,
  headingRad: o.option.headingRad,
  boatSpeedMps: o.option.boatSpeedMps,
  boat,
});

export interface AssessedOption {
  readonly option: SailedOption;
  readonly conditions: StoredConditions;
  readonly hazards: readonly Hazard[];
  readonly discomfort: DiscomfortSet;
  readonly onBoard: string;
  /** The sail step for this option: required before the plan is smoothed, carried after. */
  readonly sail: SailAtSegment;
}

export interface SegmentReport {
  readonly index: number;
  readonly legIndex: number;
  readonly start: LatLon;
  readonly end: LatLon;
  readonly mid: LatLon;
  readonly distanceM: number;
  readonly startTime: string;
  readonly endTime: string;
  readonly mode: SegmentMode;
  readonly twsMps: number | null;
  readonly twdRad: number | null;
  readonly gustMps: number | null;
  readonly notes: readonly string[];
  /** The tidal current applied to this segment's timing; absent when none was. */
  readonly current?: CurrentReading;
  readonly options: readonly AssessedOption[];
  /** Index into options; -1 when there are none (noForecast). */
  readonly recommended: number;
}

/** Hazards first (broaching asks for a reef downwind), then the sail step required, then discomfort and the text. */
export function assessOption(input: RecordInput, t: Thresholds, p: SailPlanConfig): AssessedOption {
  const record = buildConditions(input, t);
  const hazards = evaluateHazards(record, t);
  const sail = requiredSail(
    record,
    hazards.map((h) => h.kind),
    p,
    t,
  );
  const discomfort = discomfortSet(record, t, sail);
  const { boat: _boat, mode: _mode, tack: _tack, headingRad: _heading, boatSpeedMps: _speed, ...conditions } = record;
  return {
    option: input.option,
    conditions,
    hazards,
    discomfort,
    onBoard: describeOnBoard(record, discomfort, t, sail),
    sail,
  };
}

const worstSeverity = (o: AssessedOption): number => Math.max(0, ...o.hazards.map((h) => SEVERITY_RANK[h.severity]));

/** An unknown level ranks with none: a segment with no data on a kind is not preferred or avoided because of it. */
const worstDiscomfort = (o: AssessedOption): number => Math.max(0, ...DISCOMFORT_KINDS.map((k) => LEVEL_RANK[o.discomfort[k].level]));

/** Negative when a is the better option. */
const compareOptions = (a: AssessedOption, b: AssessedOption): number =>
  worstSeverity(a) - worstSeverity(b) ||
  a.hazards.length - b.hazards.length ||
  worstDiscomfort(a) - worstDiscomfort(b) ||
  Number(b.option.longerTack) - Number(a.option.longerTack) ||
  Number(b.option.tack === "starboard") - Number(a.option.tack === "starboard");

/**
 * Fewer/less severe hazards (worst severity, then count), then lower worst discomfort (LEVEL_RANK), then the
 * longer tack, then starboard. -1 for no options.
 */
export function chooseOption(options: readonly AssessedOption[]): number {
  return options.reduce((best, o, i) => (best === -1 || compareOptions(o, options[best] as AssessedOption) < 0 ? i : best), -1);
}

/**
 * The sail an option carries at the plan's step. To windward and reaching, heel is worked out again at that step;
 * downwind the step changes but heel does not. A deeper step than the option needs says what it needs on its own.
 * An unchanged step keeps the required sail and its reason, and so does a carried step lighter than the one required:
 * the sail never goes lighter than the segment needs.
 */
const atCarriedStep = (r: ConditionsRecord, sail: SailAtSegment, step: number, p: SailPlanConfig): SailAtSegment => {
  if (sail.step === null || step <= sail.step) return sail;
  const needs = `on its own this segment needs the ${p.steps[sail.step]?.name ?? sail.stepName ?? "a lighter step"}`;
  const carried = p.steps[step]?.name ?? `step ${step + 1}`;
  if (sail.basis === "heel") {
    const at = carriedSail(r, step, p);
    return { ...at, reason: `${at.reason}; ${needs}` };
  }
  return {
    ...sail,
    step,
    stepName: carried,
    reason: `Carrying the ${carried} from the sail plan; ${needs}: ${sail.reason}`,
  };
};

/** What pass 2 of the sail plan needs besides the segment and its step. */
export interface CarriedSailContext {
  readonly boat: BoatProfile;
  readonly sailPlan: SailPlanConfig;
  readonly thresholds: Thresholds;
}

/**
 * Pass 2 of the sail plan: each option carries the plan's step for the segment (unchanged when `step` is null), so
 * heel and the on-board text describe the sail actually up. The tack is chosen again on the new ratings.
 */
export function withCarriedSail(s: SegmentReport, step: number | null, context: CarriedSailContext): SegmentReport {
  if (step === null) return s;
  const { boat, sailPlan: p, thresholds: t } = context;
  const options = s.options.map((o): AssessedOption => {
    const record = recordFor(s, o, boat);
    const sail = atCarriedStep(record, o.sail, step, p);
    if (sail === o.sail) return o;
    const discomfort: DiscomfortSet = { ...o.discomfort, heel: heelDiscomfort(record, t, sail) };
    return { ...o, sail, discomfort, onBoard: describeOnBoard(record, discomfort, t, sail) };
  });
  return { ...s, options, recommended: chooseOption(options) };
}

/** A hazard on one of a segment's options, tagged with the tack it is on. */
export interface TackHazard extends Hazard {
  readonly tack: SailedOption["tack"];
  /** The worst of this kind is not on the option shown: it is only there, or worse there, on the other tack. */
  readonly otherTackOnly: boolean;
}

/**
 * A segment's hazards across every option, each kind at its worst severity, tagged with its tack. On a
 * tacking or gybing segment the boat sails both tacks, so a hazard on either one is a hazard of the segment. A tie
 * goes to the option shown (the recommended one unless given), so a single-option segment is unchanged.
 */
export function segmentHazards(s: SegmentReport, shown: number = s.recommended): readonly TackHazard[] {
  const tagged = s.options.flatMap((o, i) => o.hazards.map((h): TackHazard => ({ ...h, tack: o.option.tack, otherTackOnly: i !== shown })));
  const rank = (h: TackHazard): number => SEVERITY_RANK[h.severity] * 2 + Number(!h.otherTackOnly);
  const worstByKind = tagged.reduce<ReadonlyMap<Hazard["kind"], TackHazard>>((acc, h) => {
    const held = acc.get(h.kind);
    return held !== undefined && rank(held) >= rank(h) ? acc : new Map([...acc, [h.kind, h]]);
  }, new Map());
  return [...worstByKind.values()].sort(byHazardOrder);
}

/**
 * How much of a segment's forecast the checks could use: the one gap rule. Every layer (rows, lanes,
 * Freeboard, the departure's unknown hours, completeness, badge and headline) reads it, because a chart or table
 * with no mark over a gap reads as calm.
 * - missing: no forecast for the segment, or nothing known about its discomfort (every kind unknown) and no hazard;
 * - noSeaState: wind but no wave data at all, so only the wind checks ran;
 * - noWaveDirections: wind and a combined sea height with no direction or period, so only wind and height checks ran;
 * - complete: wind and a breakdown of the sea by system.
 */
export type ForecastCoverage = "complete" | "noWaveDirections" | "noSeaState" | "missing";
export type ForecastGap = Exclude<ForecastCoverage, "complete">;

export const FORECAST_GAPS: readonly ForecastGap[] = ["missing", "noSeaState", "noWaveDirections"] as const;

/** The gap for the option shown (the recommended one unless given). */
export const forecastCoverage = (s: SegmentReport, shown: number = s.recommended): ForecastCoverage => {
  const o = s.options[shown];
  if (o === undefined || (o.hazards.length === 0 && DISCOMFORT_KINDS.every((k) => o.discomfort[k].level === "unknown"))) {
    return "missing";
  }
  if (o.conditions.waves !== null) return "complete";
  return o.conditions.combinedOnly === null ? "noSeaState" : "noWaveDirections";
};

export const isForecastGap = (s: SegmentReport, shown: number = s.recommended): boolean => forecastCoverage(s, shown) !== "complete";

/** What each gap is, in a few words, for a row's safety cell, a note or a headline. */
export const GAP_TEXT: Readonly<Record<ForecastGap, string>> = {
  missing: "No forecast",
  noSeaState: "Sea state unknown (wind checks only)",
  noWaveDirections: "Wave directions unknown (wind and height checks only)",
} as const;

/** The option needing the deepest step; null when none has a step. */
const deepestOption = (options: readonly AssessedOption[]): AssessedOption | null =>
  options.reduce<AssessedOption | null>(
    (deepest, o) => (o.sail.step !== null && (deepest?.sail.step ?? -1) < o.sail.step ? o : deepest),
    null,
  );

/** The wind the sail rule reads for an option: apparent up to a beam reach, true downwind; null with no wind. */
const windPhraseOf = (o: AssessedOption | null): string | null => {
  const wind = o?.conditions.wind ?? null;
  if (o === null || wind === null) return null;
  if (o.sail.basis === "heel") return `${fmtKn(wind.awsMps)} apparent`;
  return o.sail.basis === "downwind" ? `${fmtKn(wind.twsMps)} true` : null;
};

const SEA_KINDS: readonly DiscomfortKind[] = ["roll", "confusedSea"] as const;

const lowerFirst = (text: string): string => text.charAt(0).toLowerCase() + text.slice(1);

/** The sea kinds rated moderate or worse on an option, worst level first. */
const roughSea = (o: AssessedOption): readonly DiscomfortKind[] =>
  SEA_KINDS.filter((k) => LEVEL_RANK[o.discomfort[k].level] >= LEVEL_RANK.moderate);

const seaRank = (o: AssessedOption): number => Math.max(0, ...roughSea(o).map((k) => LEVEL_RANK[o.discomfort[k].level]));

/** `in a 3.4 m sea (rolling high, confused sea moderate)`, from the option with the worst sea on either tack. */
const bigSeaFlag = (options: readonly AssessedOption[]): readonly SailFlag[] => {
  const worst = options.reduce<AssessedOption | null>((w, o) => (seaRank(o) > (w === null ? 0 : seaRank(w)) ? o : w), null);
  if (worst === null) return [];
  const kinds = roughSea(worst);
  const levels = kinds.map((k) => `${DISCOMFORT_LABEL[k]} ${worst.discomfort[k].level}`).join(", ");
  const hsM = worst.conditions.totalHsM ?? worst.conditions.combinedOnly?.hsM ?? null;
  const first = kinds[0];
  const text =
    hsM !== null
      ? `in a ${fmtM(hsM)} sea (${levels})`
      : `in a rough sea (${levels}: ${first === undefined ? "" : lowerFirst(worst.discomfort[first].reason)})`;
  return [{ kind: "bigSea", text }];
};

/** A hazard's first reason clause, lower-cased: `following sea 2.1 m at 6.0 s`. */
const hazardClause = (h: Hazard): string => lowerFirst(h.reason.split("; ")[0] ?? h.reason);

/**
 * `safety caution: broaching (following sea 2.1 m at 6.0 s)`: each kind at its worst across tacks, with its first reason.
 * A reason with brackets of its own follows a comma instead, so the text never nests brackets.
 */
const hazardText = (h: Hazard): string => {
  const clause = hazardClause(h);
  const title = `${lowerFirst(SEVERITY_TITLE[h.severity])}: ${HAZARD_LABEL[h.kind]}`;
  return clause.includes("(") ? `${title}, ${clause}` : `${title} (${clause})`;
};

const hazardFlags = (s: SegmentReport): readonly SailFlag[] =>
  segmentHazards(s).map((h) => ({
    kind: "hazard",
    text: hazardText(h),
  }));

/** The first clause of the segment's strong wind hazard on either tack, or null: a shake-out waits for it to pass. */
const windHazardOf = (s: SegmentReport): string | null => {
  const h = segmentHazards(s).find((x) => x.kind === "strongWind");
  return h === undefined ? null : hazardClause(h);
};

/** What makes a change on this segment harder to do, each flag with its reason in numbers. */
const flagsOf = (s: SegmentReport): readonly SailFlag[] => [
  ...(s.options[s.recommended]?.conditions.night === true ? [{ kind: "night", text: "at night" } as const] : []),
  ...bigSeaFlag(s.options),
  ...hazardFlags(s),
];

/**
 * What the reefing schedule needs from each segment. Tacks sail the same true wind angle, so
 * they normally agree; if not, the deeper step is required. Only a segment with no wind splits the plan: sail choice
 * rests on wind, so a wave-only gap keeps its plan.
 */
export const scheduleSegments = (segments: readonly SegmentReport[]): readonly ScheduleSegment[] =>
  segments.map((s): ScheduleSegment => {
    const deepestOpt = deepestOption(s.options);
    const deepest = deepestOpt?.sail ?? null;
    const shown = s.options[s.recommended];
    return {
      index: s.index,
      startMs: Date.parse(s.startTime),
      endMs: Date.parse(s.endTime),
      night: shown?.conditions.night ?? false,
      sailing: s.mode !== "motoring",
      windKnown: s.options.some((o) => o.conditions.wind !== null),
      required: deepest?.step ?? null,
      requiredReason: deepest?.reason ?? shown?.sail.reason ?? "No forecast",
      flags: flagsOf(s),
      windHazard: windHazardOf(s),
      windPhrase: windPhraseOf(deepestOpt),
    };
  });
