/**
 * Discomfort by kind: seasickness, slamming, roll, heel and confused sea, each with a
 * level and a reason with the actual numbers. Kept apart from safety (`hazards.ts`). A pure function
 * of the conditions record; thresholds come from `Thresholds`. Missing data is `unknown`, never `none`.
 */
import { ANGLE_TOL_RAD, angleDiffRad } from "./angles";
import type { ConditionsRecord, WaveConditions } from "./conditions";
import { fmtDeg, fmtHz, fmtM, fmtS, sideLabel, waveLabel } from "./format";
import { SEASICK_SOURCE, seasickPct, verticalAccelRmsMps2, wfWeight } from "./seasickness";
import { rollWindows, type RollWindows, type Thresholds } from "./thresholds";
import { POINT_OF_SAIL_LABEL } from "./wind";

/** The sail carried on a segment, as the sail plan works it out: the heel discomfort reads it. */
export type SailBasis = "heel" | "downwind" | "motoring" | "unknown";

export interface SailAtSegment {
  readonly step: number | null;
  readonly stepName: string | null;
  readonly heelRad: number | null;
  readonly gustHeelRad: number | null;
  readonly gustAwsMps: number | null;
  readonly basis: SailBasis;
  readonly reason: string;
}

export type DiscomfortKind = "seasickness" | "slamming" | "roll" | "heel" | "confusedSea";

export const DISCOMFORT_KINDS: readonly DiscomfortKind[] = ["seasickness", "slamming", "roll", "heel", "confusedSea"] as const;

export type Level = "none" | "low" | "moderate" | "high" | "unknown";

export const LEVEL_RANK: Readonly<Record<Level, number>> = {
  unknown: 0,
  none: 0,
  low: 1,
  moderate: 2,
  high: 3,
} as const;

export interface Discomfort {
  readonly level: Level;
  /** With the numbers; for none, a short "why not". */
  readonly reason: string;
  readonly judgement: boolean;
  /** seasickness only: the predicted percentage. */
  readonly pct?: number;
}

export type DiscomfortSet = Readonly<Record<DiscomfortKind, Discomfort>>;

export const DISCOMFORT_LABEL: Readonly<Record<DiscomfortKind, string>> = {
  seasickness: "seasickness",
  slamming: "slamming",
  roll: "rolling",
  heel: "heel",
  confusedSea: "confused sea",
} as const;

/** Where each kind's rule comes from. Stored once with an assessment, not on every rating. */
export const DISCOMFORT_SOURCE: Readonly<Record<DiscomfortKind, string>> = {
  seasickness: SEASICK_SOURCE,
  slamming: "Ochi's slamming conditions (bow emergence); NORDFORSK 1987 uses 3% slam probability for ships; estimate, no hull model",
  roll: "IMO MSC.1/Circ.1228 (resonance, adapted from ships); judgement for rolly downwind",
  heel: "Heel model calibrated from one reef point, for the sail step the plan carries; the tolerance and the moderate angle are judgement",
  confusedSea: "v1 cross-sea rule; judgement",
};

/** What each kind normally carries; the roll kind is judgement only for its downwind case. */
const JUDGEMENT: Readonly<Record<DiscomfortKind, boolean>> = {
  seasickness: false,
  slamming: false,
  roll: false,
  heel: true,
  confusedSea: true,
};

const make = (
  kind: DiscomfortKind,
  level: Level,
  reason: string,
  extra: Partial<Pick<Discomfort, "judgement" | "pct">> = {},
): Discomfort => ({
  level,
  reason,
  judgement: extra.judgement ?? JUDGEMENT[kind],
  ...(extra.pct === undefined ? {} : { pct: extra.pct }),
});

/** The band a value falls in; a value equal to a threshold takes the higher band. */
const band = (value: number, low: number, moderate: number, high: number): Level => {
  const ladder: readonly (readonly [number, Level])[] = [
    [high, "high"],
    [moderate, "moderate"],
    [low, "low"],
  ];
  return ladder.find(([limit]) => value >= limit)?.[1] ?? "none";
};

/** The highest level first; the first wins a tie. */
const maxBy = <T>(items: readonly T[], score: (t: T) => number): T | null =>
  items.reduce<T | null>((best, item) => (best === null || score(item) > score(best) ? item : best), null);

const where = (w: WaveConditions): string => `${waveLabel(w.kind)} ${sideLabel(w.side, w.angleClass)}`;

const isHeadOrBow = (w: WaveConditions): boolean => w.angleClass === "head" || w.angleClass === "bow";
const isBeamOrQuarter = (w: WaveConditions): boolean => w.angleClass === "beam" || w.angleClass === "quarter";
const isQuarterOrFollowing = (w: WaveConditions): boolean => w.angleClass === "quarter" || w.angleClass === "following";

/** Run a kind's rule over the wave systems, or report `unknown` when there is no breakdown. */
const withWaves =
  (kind: DiscomfortKind, rule: (waves: readonly WaveConditions[], r: ConditionsRecord, t: Thresholds) => Discomfort) =>
  (r: ConditionsRecord, t: Thresholds): Discomfort =>
    r.waves === null
      ? make(
          kind,
          "unknown",
          r.combinedOnly === null ? "No wave forecast here" : `${fmtM(r.combinedOnly.hsM)} combined sea, direction and period unknown`,
        )
      : rule(r.waves, r, t);

const isLongEnough = (w: WaveConditions, t: Thresholds): boolean => w.lambdaOverLwl >= t.seasickMinWavelengthLwlRatio;

const systemText = (w: WaveConditions): string => `${fmtM(w.heightM)} ${waveLabel(w.kind)} at ${fmtS(w.periodS)}`;

/** Why no system feeds the seasickness model, each case in its own words with its numbers. */
const noSeasicknessReason = (waves: readonly WaveConditions[], r: ConditionsRecord, t: Thresholds): string => {
  const riding = waves.filter((w) => isLongEnough(w, t) && w.encounterFreqHz === null);
  const shortText = `No waves long enough to move the whole boat (at least ${t.seasickMinWavelengthLwlRatio}× the ${fmtM(r.boat.lwlM.value)} waterline length)`;
  if (waves.length === 0) return `No wave system of ${fmtM(t.minSystemHsM)} or more`;
  if (riding.length === 0) return shortText;
  const ridingText = `${riding.map(systemText).join("; ")} ${riding.length === 1 ? "is" : "are"} riding with the boat, so ${riding.length === 1 ? "it does" : "they do"} not lift and drop it`;
  return riding.length === waves.length
    ? ridingText
    : `${ridingText}; the others are too short to move the whole boat (under ${t.seasickMinWavelengthLwlRatio}× the ${fmtM(r.boat.lwlM.value)} waterline length)`;
};

const seasickness = withWaves("seasickness", (waves, r, t) => {
  const contributions = waves.flatMap((w) =>
    isLongEnough(w, t) && w.encounterFreqHz !== null && w.encounterPeriodS !== null
      ? [
          {
            w,
            fe: w.encounterFreqHz,
            te: w.encounterPeriodS,
            accel: verticalAccelRmsMps2(w.heightM, w.encounterFreqHz),
            weighted: wfWeight(w.encounterFreqHz) * verticalAccelRmsMps2(w.heightM, w.encounterFreqHz),
          },
        ]
      : [],
  );
  const top = maxBy(contributions, (c) => c.weighted);
  if (top === null) return make("seasickness", "none", noSeasicknessReason(waves, r, t));
  const weighted = Math.sqrt(contributions.reduce((sum, c) => sum + c.weighted * c.weighted, 0));
  const pct = seasickPct(weighted);
  const level = band(pct, t.seasickLowPct, t.seasickModeratePct, t.seasickHighPct);
  const shown = pct < 0.5 ? "Under 1" : `About ${Math.round(pct)}`;
  const extra = contributions.length > 1 ? `; ${contributions.length} systems add together` : "";
  return make(
    "seasickness",
    level,
    `${shown}% of an unadapted crew seasick within 2 h: ${fmtM(top.w.heightM)} ${waveLabel(top.w.kind)} met every ${fmtS(top.te)} (${fmtHz(top.fe)}), vertical acceleration about ${top.accel.toFixed(2)} m/s²${extra}${
      level === "none" ? `; below the ${t.seasickLowPct}% that counts as low` : ""
    }`,
    { pct },
  );
});

const slamming = withWaves("slamming", (waves, r, t) => {
  const draftM = r.boat.draftM.value;
  const worst = maxBy(
    waves
      .filter((w) => isHeadOrBow(w) && w.lambdaOverLwl >= t.slamMinWavelengthLwlRatio && w.lambdaOverLwl <= t.slamMaxWavelengthLwlRatio)
      .map((w) => ({ w, ratio: w.heightM / draftM })),
    (c) => c.ratio,
  );
  if (worst === null) {
    return make("slamming", "none", "No head or bow seas of a length that makes the bow slam");
  }
  const level = band(worst.ratio, t.slamLowRatio, t.slamModerateRatio, t.slamHighRatio);
  return make(
    "slamming",
    level,
    level === "none"
      ? `${where(worst.w)}: ${fmtM(worst.w.heightM)} at ${fmtS(worst.w.periodS)} is only ${worst.ratio.toFixed(2)} of the ${fmtM(draftM)} draft, below the ${t.slamLowRatio} that counts as low (bow depth estimated as half the draft)`
      : `${where(worst.w)}: ${fmtM(worst.w.heightM)} at ${fmtS(worst.w.periodS)}, ${worst.w.lambdaOverLwl.toFixed(1)}× the waterline length, is ${worst.ratio.toFixed(2)} of the ${fmtM(draftM)} draft (wave amplitude against a bow depth estimated as half the draft)`,
  );
});

interface RollCandidate {
  readonly level: Level;
  readonly reason: string;
  readonly judgement: boolean;
}

/** How far an encounter period is off the roll period, against the two windows (each a fraction of the roll period). */
export const resonanceLevel = (off: number, rollPeriodS: number, windows: RollWindows): Level => {
  if (off <= windows.high * rollPeriodS) return "high";
  return off <= windows.moderate * rollPeriodS ? "moderate" : "none";
};

const roll = withWaves("roll", (waves, r, t) => {
  const rollPeriod = r.boat.rollPeriodS;
  const isEstimated = rollPeriod.provenance.kind === "estimated";
  const estimated = isEstimated ? " (roll period estimated; time it at the dock)" : "";
  const windows = rollWindows(t, isEstimated);
  const windowsText = `high within ${Math.round(windows.high * 100)}%, moderate within ${Math.round(windows.moderate * 100)}%${
    isEstimated ? ", wider because the roll period is estimated; time it at the dock" : ""
  }`;
  const resonance = waves.flatMap((w): readonly RollCandidate[] => {
    const te = w.encounterPeriodS;
    if (te === null || !isBeamOrQuarter(w)) return [];
    const off = Math.abs(te - rollPeriod.value);
    const pctOff = Math.round((off / rollPeriod.value) * 100);
    const level = resonanceLevel(off, rollPeriod.value, windows);
    return level === "none"
      ? []
      : [
          {
            level,
            judgement: false,
            reason: `${where(w)}: encounter period ${fmtS(te)} is ${pctOff}% from the ${fmtS(rollPeriod.value)} roll period (${windowsText})`,
          },
        ];
  });
  const beamSwell: readonly RollCandidate[] = waves
    .filter((w) => w.angleClass === "beam" && w.heightM >= t.beamSwellRollHsM)
    .map((w) => ({
      level: "moderate",
      judgement: true,
      reason: `${where(w)}: ${fmtM(w.heightM)} at ${fmtS(w.periodS)} (from ${fmtM(t.beamSwellRollHsM)}) rolls the boat even away from the ${fmtS(rollPeriod.value)} roll period${estimated} (judgement)`,
    }));
  const bigDownwindSea = maxBy(
    waves.filter((w) => isQuarterOrFollowing(w) && w.heightM >= t.rollyDownwindHsM),
    (w) => w.heightM,
  );
  const onARun = r.wind !== null && (r.wind.pointOfSail === "broadReach" || r.wind.pointOfSail === "running");
  const downwindWave = onARun ? bigDownwindSea : null;
  const downwind: readonly RollCandidate[] =
    downwindWave === null
      ? []
      : [
          {
            level: "moderate",
            judgement: true,
            reason: `${where(downwindWave)}: ${fmtM(downwindWave.heightM)} at ${fmtS(downwindWave.periodS)} on a downwind run (from ${fmtM(t.rollyDownwindHsM)}); rolly downwind (judgement)`,
          },
        ];
  const worst = maxBy([...resonance, ...beamSwell, ...downwind], (c) => LEVEL_RANK[c.level]);
  if (worst !== null) return make("roll", worst.level, worst.reason, { judgement: worst.judgement });
  if (r.wind === null && bigDownwindSea !== null) {
    return make(
      "roll",
      "unknown",
      `${fmtM(bigDownwindSea.heightM)} ${waveLabel(bigDownwindSea.kind)} ${sideLabel(bigDownwindSea.side, bigDownwindSea.angleClass)}; no wind forecast, so point of sail unknown`,
    );
  }
  return make("roll", "none", `No beam or quarter seas near the roll period (${fmtS(rollPeriod.value)}) and no big following sea on a run`);
});

const heelLevel = (heelRad: number, t: Thresholds): Level => {
  if (heelRad > t.heelToleranceRad) return "high";
  if (heelRad >= t.heelModerateRad) return "moderate";
  return heelRad > 0 ? "low" : "none";
};

/**
 * Heel in the mean apparent wind for the sail step carried. High only when no step keeps
 * heel within the skipper's tolerance; off the wind and motoring there is no heel to speak of.
 */
export const heelDiscomfort = (r: ConditionsRecord, t: Thresholds, sail: SailAtSegment): Discomfort => {
  const wind = r.wind;
  if (wind === null) return make("heel", "unknown", "No wind forecast here");
  if (r.mode === "motoring" || sail.basis === "motoring") return make("heel", "none", "Motoring: no sails up");
  if (sail.basis === "unknown") return make("heel", "unknown", sail.reason);
  if (sail.basis === "downwind")
    return make(
      "heel",
      "none",
      `Little heel ${wind.pointOfSail === "running" ? "when running" : `on a ${POINT_OF_SAIL_LABEL[wind.pointOfSail].toLowerCase()}`}: ${sail.reason}`,
    );
  const heelRad = sail.heelRad;
  if (heelRad === null) return make("heel", "unknown", sail.reason);
  return make("heel", heelLevel(heelRad, t), sail.reason);
};

/** Ranks a pair that makes the sea high above any that does not: more than any wave height, so only its own height breaks a tie. */
const HIGH_PAIR_RANK = 1000;

const confusedSea = withWaves("confusedSea", (waves, _r, t) => {
  const big = waves.filter((w) => w.heightM >= t.crossSeaMinHsM);
  const pairs = big
    .flatMap((a, i) =>
      big.slice(i + 1).map((b) => ({
        first: a.heightM >= b.heightM ? a : b,
        second: a.heightM >= b.heightM ? b : a,
        apartRad: Math.abs(angleDiffRad(a.fromRad, b.fromRad)),
      })),
    )
    .filter((p) => p.apartRad >= t.crossSeaMinAngleRad - ANGLE_TOL_RAD)
    .map((p) => ({
      ...p,
      high: p.second.heightM >= t.confusedHighFactor * t.crossSeaMinHsM,
    }));
  const worst = maxBy(pairs, (p) => (p.high ? HIGH_PAIR_RANK : 0) + p.second.heightM);
  return worst === null
    ? make(
        "confusedSea",
        "none",
        `No two wave systems crossing (two of at least ${fmtM(t.crossSeaMinHsM)} from directions ${Math.round((t.crossSeaMinAngleRad * 180) / Math.PI)}° or more apart)`,
      )
    : make(
        "confusedSea",
        worst.high ? "high" : "moderate",
        `Cross sea: ${fmtM(worst.first.heightM)} ${waveLabel(worst.first.kind)} from ${fmtDeg(worst.first.fromRad)} and ${fmtM(worst.second.heightM)} ${waveLabel(worst.second.kind)} from ${fmtDeg(worst.second.fromRad)} (${fmtDeg(worst.apartRad)} apart${worst.high ? `; both at least ${fmtM(t.confusedHighFactor * t.crossSeaMinHsM)}` : ""})`,
      );
});

const EVALUATORS: Readonly<Record<DiscomfortKind, (r: ConditionsRecord, t: Thresholds, sail: SailAtSegment) => Discomfort>> = {
  seasickness,
  slamming,
  roll,
  heel: heelDiscomfort,
  confusedSea,
};

/** One discomfort rating per kind; heel reads the sail step carried. */
export function evaluateDiscomfort(r: ConditionsRecord, t: Thresholds, sail: SailAtSegment): DiscomfortSet {
  return Object.fromEntries(DISCOMFORT_KINDS.map((k) => [k, EVALUATORS[k](r, t, sail)])) as DiscomfortSet;
}
