/**
 * The reefing schedule: turns each segment's required sail step into a
 * passage-long plan. Reefs go in the moment they are needed; they come out only when the lighter
 * step holds, and not in the dark. Pure: a single left fold over the segments in time order.
 */
import { hoursPhrase } from "@route-comfort/kernel";
import type { SailPlanConfig, SailStep } from "./sailPlan";

/** What makes a change harder to do, with its reason in words and numbers (`in a 3.4 m sea (rolling moderate)`). */
export interface SailFlag {
  readonly kind: "night" | "bigSea" | "hazard";
  readonly text: string;
}

export interface ScheduleSegment {
  readonly index: number;
  readonly startMs: number;
  readonly endMs: number;
  readonly night: boolean;
  /** False when motoring. */
  readonly sailing: boolean;
  /** False with no wind forecast; a wave-only gap keeps the plan. */
  readonly windKnown: boolean;
  readonly required: number | null;
  readonly requiredReason: string;
  readonly flags: readonly SailFlag[];
  /** The segment's strong wind hazard on either tack, in a clause with numbers; null when there is none. */
  readonly windHazard: string | null;
  /** The wind that sets the required step, as the step rule reads it (`14 kn apparent`, `25 kn true`); null with no wind. */
  readonly windPhrase: string | null;
}

export interface SailStart {
  readonly atIso: string;
  readonly segmentIndex: number;
  readonly step: number;
  readonly text: string;
}

/**
 * Texts and reasons carry no clock time: the page shows local time and Freeboard UTC, each from `atIso` and
 * `suggestedAtIso`. The reason gives the wind and heel numbers; the step is in `toStep`.
 */
export interface SailChange {
  readonly atIso: string;
  readonly segmentIndex: number;
  readonly fromStep: number;
  readonly toStep: number;
  readonly kind: "reef" | "shakeOut";
  readonly reason: string;
  readonly suggestedAtIso: string | null;
  readonly suggestedSegmentIndex: number | null;
  readonly flags: readonly SailFlag[];
}

/** Why a lighter step was not taken: kept on the segment that put the carried step in. */
export interface SailHold {
  readonly segmentIndex: number;
  readonly reason: string;
}

export interface UnknownStretch {
  readonly fromIso: string;
  readonly toIso: string;
  readonly firstSegment: number;
  readonly lastSegment: number;
}

export interface SailSchedule {
  readonly steps: readonly SailStep[];
  /** Per input segment; null where not sailing or the wind is unknown. */
  readonly carried: readonly (number | null)[];
  readonly starts: readonly SailStart[];
  readonly changes: readonly SailChange[];
  /** Additive to the original shape: the reasons a shake-out was held back. */
  readonly holds: readonly SailHold[];
  readonly unknown: readonly UnknownStretch[];
  readonly calibrationLabel: string;
  readonly caveat: string;
}

export const TIMING_CAVEAT = "Timing assumes your polar's speeds; the effect of reefing on speed isn't modelled.";

const HOUR_MS = 3_600_000;

const iso = (ms: number): string => new Date(ms).toISOString();

const stepName = (p: SailPlanConfig, i: number): string => p.steps[i]?.name ?? `step ${i + 1}`;

interface Fold {
  readonly carried: readonly (number | null)[];
  readonly starts: readonly SailStart[];
  readonly changes: readonly SailChange[];
  readonly holds: readonly SailHold[];
  readonly unknown: readonly UnknownStretch[];
  /** Array position where the current sailing run began; null when not in a run. */
  readonly runStart: number | null;
  /** Segment index that put in the step now carried. */
  readonly origin: number;
  /** A shake-out was wanted at night and is waiting for daylight. */
  readonly waitingForLight: boolean;
  /** The `origin` whose kept reef is already recorded, so each reef is explained once. */
  readonly heldOrigin: number;
}

const EMPTY: Fold = {
  carried: [],
  starts: [],
  changes: [],
  holds: [],
  unknown: [],
  runStart: null,
  origin: -1,
  waitingForLight: false,
  heldOrigin: -1,
};

const isKnown = (s: ScheduleSegment): boolean => s.sailing && s.windKnown && s.required !== null;

/** Whether a lighter step than `carried` holds across the next `minHoldHours`; else why not. */
type HoldCheck =
  | { readonly holds: true; readonly target: number; readonly targetReason: string; readonly targetWind: string | null }
  | { readonly holds: false; readonly why: string };

const checkHold = (segments: readonly ScheduleSegment[], i: number, carried: number, p: SailPlanConfig): HoldCheck => {
  const here = segments[i];
  if (here === undefined) return { holds: false, why: "kept: forecast unknown" };
  const limitMs = here.startMs + p.minHoldHours * HOUR_MS;
  const window = segments.slice(i).filter((s, k) => k === 0 || s.startMs < limitMs);
  const last = window[window.length - 1];
  if (window.some((s) => !isKnown(s))) return { holds: false, why: `kept: forecast unknown within ${hoursPhrase(p.minHoldHours)}` };
  if (last === undefined || last.endMs < limitMs) return { holds: false, why: `kept: forecast ends within ${hoursPhrase(p.minHoldHours)}` };
  const hazardous = window.find((s) => s.windHazard !== null);
  if (hazardous?.windHazard !== undefined && hazardous.windHazard !== null)
    return { holds: false, why: `kept: strong wind hazard: ${hazardous.windHazard}` };
  const setter = window.reduce((deepest, s) => ((s.required ?? 0) > (deepest.required ?? 0) ? s : deepest));
  const target = setter.required ?? 0;
  const back = window.find((s) => (s.required ?? 0) >= carried);
  return target < carried
    ? { holds: true, target, targetReason: setter.requiredReason, targetWind: setter.windPhrase }
    : {
        holds: false,
        why: `kept: wind back above the ${stepName(p, carried - 1)} limit in ${hoursPhrase(((back?.startMs ?? here.startMs) - here.startMs) / HOUR_MS)}`,
      };
};

/** The start of the last daylight segment of this run within `duskLeadHours` before the reef. */
const duskSegment = (segments: readonly ScheduleSegment[], runStart: number, i: number, p: SailPlanConfig): ScheduleSegment | null => {
  const here = segments[i];
  if (here === undefined) return null;
  const earliestMs = here.startMs - p.duskLeadHours * HOUR_MS;
  return (
    segments
      .slice(runStart, i)
      .filter((s) => !s.night && s.startMs >= earliestMs)
      .at(-1) ?? null
  );
};

/** A kept reef is explained once, dated at the segment where it was first kept. */
const addHold = (f: Fold, s: ScheduleSegment, why: string): Pick<Fold, "holds" | "heldOrigin"> =>
  f.heldOrigin === f.origin
    ? { holds: f.holds, heldOrigin: f.heldOrigin }
    : { holds: [...f.holds, { segmentIndex: s.index, reason: why }], heldOrigin: f.origin };

/** The segment being folded in, where it sits in the route, and the plan. */
interface FoldStep {
  readonly segments: readonly ScheduleSegment[];
  readonly pos: number;
  readonly s: ScheduleSegment;
  readonly p: SailPlanConfig;
}

const startFold = (f: Fold, { pos, s, p }: FoldStep, required: number): Fold => {
  const first = pos === 0;
  const name = stepName(p, required);
  return {
    ...f,
    carried: [...f.carried, required],
    starts: [
      ...f.starts,
      {
        atIso: iso(s.startMs),
        segmentIndex: s.index,
        step: required,
        text: first ? `Leave with the ${name}` : `Set sail with the ${name}`,
      },
    ],
    runStart: pos,
    origin: s.index,
    waitingForLight: false,
  };
};

const reefFold = (f: Fold, { segments, pos, s, p }: FoldStep, carried: number, required: number): Fold => {
  const dusk = s.night && f.runStart !== null ? duskSegment(segments, f.runStart, pos, p) : null;
  return {
    ...f,
    carried: [...f.carried, required],
    changes: [
      ...f.changes,
      {
        atIso: iso(s.startMs),
        segmentIndex: s.index,
        fromStep: carried,
        toStep: required,
        kind: "reef",
        reason: s.requiredReason,
        suggestedAtIso: dusk === null ? null : iso(dusk.startMs),
        suggestedSegmentIndex: dusk === null ? null : dusk.index,
        flags: s.flags,
      },
    ],
    origin: s.index,
    waitingForLight: false,
  };
};

const lighterFold = (f: Fold, { segments, pos, s, p }: FoldStep, carried: number): Fold => {
  const keep = (why: string, waiting: boolean): Fold => ({
    ...f,
    carried: [...f.carried, carried],
    ...addHold(f, s, why),
    waitingForLight: waiting,
  });
  const check = checkHold(segments, pos, carried, p);
  if (!check.holds) return keep(check.why, false);
  const target = check.target;
  if (s.night && p.holdReefsUntilDaylight)
    return keep(
      `kept through the night: the ${stepName(p, target)} would suit ${check.targetWind ?? "the forecast wind"}, shaking out at first light`,
      true,
    );
  const lightHeld = f.waitingForLight ? "; held until first light" : "";
  return {
    ...f,
    carried: [...f.carried, target],
    changes: [
      ...f.changes,
      {
        atIso: iso(s.startMs),
        segmentIndex: s.index,
        fromStep: carried,
        toStep: target,
        kind: "shakeOut",
        reason: `${check.targetReason}, holding for ${hoursPhrase(p.minHoldHours)}${lightHeld}`,
        suggestedAtIso: null,
        suggestedSegmentIndex: null,
        flags: s.flags,
      },
    ],
    origin: s.index,
    waitingForLight: false,
  };
};

const unknownFold = (f: Fold, segments: readonly ScheduleSegment[], pos: number, s: ScheduleSegment): Fold => {
  const prev = segments[pos - 1];
  const extends_ = prev !== undefined && prev.sailing && !prev.windKnown;
  const last = f.unknown[f.unknown.length - 1];
  const unknown =
    extends_ && last !== undefined
      ? [...f.unknown.slice(0, -1), { ...last, toIso: iso(s.endMs), lastSegment: s.index }]
      : [...f.unknown, { fromIso: iso(s.startMs), toIso: iso(s.endMs), firstSegment: s.index, lastSegment: s.index }];
  return { ...f, carried: [...f.carried, null], unknown, runStart: null, waitingForLight: false };
};

const step =
  (segments: readonly ScheduleSegment[], p: SailPlanConfig) =>
  (f: Fold, s: ScheduleSegment, pos: number): Fold => {
    if (!s.sailing) return { ...f, carried: [...f.carried, null], runStart: null, waitingForLight: false };
    if (!isKnown(s)) return unknownFold(f, segments, pos, s);
    const required = s.required ?? 0;
    const carried = f.carried[pos - 1] ?? null;
    const at: FoldStep = { segments, pos, s, p };
    if (carried === null) return startFold(f, at, required);
    if (required > carried) return reefFold(f, at, carried, required);
    if (required < carried) return lighterFold(f, at, carried);
    return { ...f, carried: [...f.carried, carried], waitingForLight: false };
  };

export const sailSchedule = (segments: readonly ScheduleSegment[], p: SailPlanConfig): SailSchedule => {
  const fold = segments.reduce(step(segments, p), EMPTY);
  return {
    steps: p.steps,
    carried: fold.carried,
    starts: fold.starts,
    changes: fold.changes,
    holds: fold.holds,
    unknown: fold.unknown,
    calibrationLabel: p.calibration.label,
    caveat: TIMING_CAVEAT,
  };
};
