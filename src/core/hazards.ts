/**
 * Safety hazards by kind. A pure function from the conditions record to a list of
 * hazards, at most one per kind (the worst across wave systems). Every hazard carries a reason with
 * the actual numbers; its source is the one for its kind (`HAZARD_SOURCE`). Thresholds come from `SeaStateThresholds`; none are hard-coded here.
 */
import { CATEGORY_LIMITS } from "./seakeepingBoat";
import type { ConditionsRecord, WaveConditions } from "./conditions";
import { fmtKn, fmtKnVs, fmtM, fmtS, fmtSteep, sideLabel, waveLabel } from "./format";
import { rollWindows, type SeaStateThresholds } from "./seaStateThresholds";
import type { WaveKind } from "./types";

export type HazardSeverity = "caution" | "warning";

export interface Hazard {
  readonly kind: HazardKind;
  readonly severity: HazardSeverity;
  readonly reason: string;
  /** How far the worst condition is past its limit, comparable only between hazards of one kind: higher is worse. */
  readonly magnitude: number;
  readonly wave?: WaveKind;
}

export const HAZARD_LABEL: Readonly<Record<HazardKind, string>> = {
  outsideDesignEnvelope: "outside the design envelope",
  breakingSeas: "breaking seas",
  broaching: "broaching",
  heavyRolling: "heavy rolling",
  strongWind: "strong wind",
  bigSeaDirectionUnknown: "big sea, direction unknown",
} as const;

/** A severity as the app names it, so safety never reads like a discomfort level: "Safety warning". */
export const SEVERITY_TITLE: Readonly<Record<HazardSeverity, string>> = {
  caution: "Safety caution",
  warning: "Safety warning",
} as const;

export const SEVERITY_RANK: Readonly<Record<HazardSeverity, number>> = {
  caution: 1,
  warning: 2,
} as const;

/** The kinds in the order they are listed within a severity. */
export const HAZARD_ORDER = [
  "outsideDesignEnvelope",
  "breakingSeas",
  "broaching",
  "heavyRolling",
  "strongWind",
  "bigSeaDirectionUnknown",
] as const;

export type HazardKind = (typeof HAZARD_ORDER)[number];

const SOURCE_ENVELOPE = "ISO 12217-2 design categories";
const SOURCE_BREAKING =
  "Model tests after the 1979 Fastnet (Wolfson Unit, Southampton; USYRU/SNAME): breaking beam seas 30% of LOA capsized some yachts, 60% all; largest wave by the Rayleigh distribution (secondary sources)";
const SOURCE_BROACHING = "IMO MSC.1/Circ.1228 §4.2.1, with a wave-speed test";
const SOURCE_ROLLING = "IMO MSC.1/Circ.1228 §3.2–3.3, §4.2.3";
const SOURCE_WIND = "Beaufort scale; thresholds are judgement";
const SOURCE_BIG_SEA = "Judgement: without wave directions, the angle to the boat cannot be checked";

/** Where each kind's rule comes from. Stored once with an assessment, not on every hazard. */
export const HAZARD_SOURCE: Readonly<Record<HazardKind, string>> = {
  outsideDesignEnvelope: SOURCE_ENVELOPE,
  breakingSeas: SOURCE_BREAKING,
  broaching: SOURCE_BROACHING,
  heavyRolling: SOURCE_ROLLING,
  strongWind: SOURCE_WIND,
  bigSeaDirectionUnknown: SOURCE_BIG_SEA,
};

const BEAM_SIDED = ["beam", "quarter"] as const;
const isBeamOrQuarter = (w: WaveConditions): boolean => (BEAM_SIDED as readonly string[]).includes(w.angleClass);

/** The more severe of two hazards; the first wins a tie. */
const worse = (a: Hazard | null, b: Hazard | null): Hazard | null => {
  if (a === null) return b;
  if (b === null) return a;
  return SEVERITY_RANK[b.severity] > SEVERITY_RANK[a.severity] ? b : a;
};

const worst = (hazards: readonly (Hazard | null)[]): Hazard | null => hazards.reduce<Hazard | null>(worse, null);

const where = (w: WaveConditions): string => `${waveLabel(w.kind)} ${sideLabel(w.side, w.angleClass)}`;

interface Part {
  readonly severity: HazardSeverity;
  readonly text: string;
  /** The reading as a ratio of its limit. */
  readonly ratio: number;
}

/** One hazard from the parts that apply: the highest severity, with the reasons of that severity. */
const fromParts = (kind: HazardKind, parts: readonly Part[]): Hazard | null => {
  const top = Math.max(0, ...parts.map((p) => SEVERITY_RANK[p.severity]));
  const severity: HazardSeverity = top === SEVERITY_RANK.warning ? "warning" : "caution";
  return top === 0
    ? null
    : {
        kind,
        severity,
        reason: parts
          .filter((p) => p.severity === severity)
          .map((p) => p.text)
          .join("; "),
        magnitude: Math.max(...parts.filter((p) => p.severity === severity).map((p) => p.ratio)),
      };
};

type CategoryLimits = (typeof CATEGORY_LIMITS)[keyof typeof CATEGORY_LIMITS];

/** The total sea against the category's wave limit: above it is a warning, above a fraction of it a caution. */
const hsParts = (r: ConditionsRecord, t: SeaStateThresholds, limits: CategoryLimits, label: string): readonly Part[] => {
  const { hsRatio } = r.envelope;
  if (hsRatio === null || r.totalHsM === null || limits.hsM === null) return [];
  if (hsRatio > 1) {
    return [
      { severity: "warning", ratio: hsRatio, text: `Total sea ${fmtM(r.totalHsM)} is above the ${fmtM(limits.hsM)} limit for ${label}` },
    ];
  }
  if (hsRatio > t.envelopeCautionHsFraction) {
    return [
      {
        severity: "caution",
        ratio: hsRatio,
        text: `Total sea ${fmtM(r.totalHsM)} is above ${Math.round(t.envelopeCautionHsFraction * 100)}% of the ${fmtM(limits.hsM)} limit for ${label}`,
      },
    ];
  }
  return [];
};

/** The wind force against the category's Beaufort limit: above it is a warning, within a margin of it a caution. */
const windParts = (r: ConditionsRecord, t: SeaStateThresholds, limits: CategoryLimits, label: string): readonly Part[] => {
  const { beaufortMargin } = r.envelope;
  if (beaufortMargin === null || r.wind === null || limits.beaufort === null) return [];
  if (beaufortMargin < 0) {
    return [
      {
        severity: "warning",
        ratio: r.wind.beaufort / limits.beaufort,
        text: `Wind force ${r.wind.beaufort} is above the force ${limits.beaufort} limit for ${label}`,
      },
    ];
  }
  if (beaufortMargin <= t.envelopeCautionBeaufortMargin) {
    return [
      {
        severity: "caution",
        ratio: r.wind.beaufort / limits.beaufort,
        text: `Wind force ${r.wind.beaufort} is within ${t.envelopeCautionBeaufortMargin} ${t.envelopeCautionBeaufortMargin === 1 ? "force" : "forces"} of the force ${limits.beaufort} limit for ${label}`,
      },
    ];
  }
  return [];
};

const outsideEnvelope = (r: ConditionsRecord, t: SeaStateThresholds): Hazard | null => {
  const { category } = r.envelope;
  const limits = CATEGORY_LIMITS[category];
  const assumed = r.boat.designCategory.provenance.kind === "estimated" ? " (category assumed from the capsize screening rule)" : "";
  const label = `design category ${category}${assumed}`;
  return fromParts("outsideDesignEnvelope", [...hsParts(r, t, limits, label), ...windParts(r, t, limits, label)]);
};

const lower = (s: HazardSeverity): HazardSeverity | null => (s === "warning" ? "caution" : null);

/** A warning when the significant height reaches the knockdown length, a caution when only the largest expected wave does. */
const breakingSeverity = (w: WaveConditions, limitM: number): HazardSeverity | null => {
  if (w.heightM >= limitM) return "warning";
  return w.largestWaveM >= limitM ? "caution" : null;
};

const breakingOne = (w: WaveConditions, r: ConditionsRecord, t: SeaStateThresholds): Hazard | null => {
  if (w.steepness < t.breakingSteepness) return null;
  const limitM = t.knockdownLoaRatio * r.boat.loaM.value;
  const full = breakingSeverity(w, limitM);
  const bowOrHead = w.angleClass === "head" || w.angleClass === "bow";
  const severity = full !== null && bowOrHead ? lower(full) : full;
  const pct = Math.round(t.knockdownLoaRatio * 100);
  if (severity === null) return null;
  return {
    kind: "breakingSeas",
    severity,
    reason: `${where(w)}: ${fmtM(w.heightM)} at ${fmtS(w.periodS)} is steep (${fmtSteep(w.steepness)}, breaking from ${fmtSteep(t.breakingSteepness)}); ${
      full === "warning" ? `Hs is` : `the largest expected wave ${fmtM(w.largestWaveM)} is`
    } at least ${pct}% of the boat's ${fmtM(r.boat.loaM.value)} length (${fmtM(limitM)}), where model tests capsized some yachts${bowOrHead ? "; one level lower from ahead" : ""}`,
    magnitude: w.steepness,
    wave: w.kind,
  };
};

/**
 * Broaching needs a surf-riding speed, which exists only for following and quartering seas (μ above 135°), and a boat
 * fast enough to be carried by the wave. The height that makes it a warning is the following-sea limit, which is also
 * what a sea of unknown direction is judged against.
 */
const broachingOne = (w: WaveConditions, r: ConditionsRecord, t: SeaStateThresholds): Hazard | null => {
  const surf = w.surfRidingSpeedMps;
  const v = r.boatSpeedMps;
  const fastEnough = surf !== null && (w.ridingWithWaves || (v >= surf && w.downWaveSpeedMps >= t.surfSpeedRatio * w.celerityMps));
  if (surf === null || !fastEnough || !(w.steepness > t.surfCautionSteepness)) return null;
  return {
    kind: "broaching",
    severity: w.heightM > t.followingWarningHsM ? "warning" : "caution",
    reason: `${where(w)}: ${fmtM(w.heightM)} at ${fmtS(w.periodS)} (steepness ${fmtSteep(w.steepness)}); ${
      w.ridingWithWaves
        ? `the boat at ${fmtKn(v)} is riding with the waves (wave speed ${fmtKn(w.celerityMps)})`
        : `boat ${fmtKn(v)} is at or above the surf-riding speed ${fmtKn(surf)}, and ${fmtKn(w.downWaveSpeedMps)} down-wave is at least ${Math.round(t.surfSpeedRatio * 100)}% of the wave speed ${fmtKn(w.celerityMps)}`
    }`,
    magnitude: w.steepness,
    wave: w.kind,
  };
};

const rollingOne = (w: WaveConditions, r: ConditionsRecord, t: SeaStateThresholds): Hazard | null => {
  const te = w.encounterPeriodS;
  const roll = r.boat.rollPeriodS;
  const isEstimated = roll.provenance.kind === "estimated";
  const window = rollWindows(t, isEstimated).high;
  const synchronous = te !== null && isBeamOrQuarter(w) && Math.abs(te - roll.value) <= window * roll.value;
  const parametric = te !== null && Math.abs(te - roll.value / 2) <= (window * roll.value) / 2;
  // Rolling only threatens a knockdown in seas big enough to cause one: the same size floor as breaking seas.
  const bigEnough = w.largestWaveM >= t.knockdownLoaRatio * r.boat.loaM.value;
  if (te === null || w.steepness < t.breakingSteepness || !bigEnough || !(synchronous || parametric)) return null;
  return {
    kind: "heavyRolling",
    severity: isEstimated ? "caution" : "warning",
    reason: `${where(w)}: encounter period ${fmtS(te)} is within ${Math.round(window * 100)}% of ${
      synchronous
        ? `the roll period ${fmtS(roll.value)} (synchronous rolling)`
        : `half the roll period ${fmtS(roll.value / 2)} (parametric rolling)`
    }, in a steep sea (${fmtSteep(w.steepness)}, largest wave about ${fmtM(w.largestWaveM)}, at least ${Math.round(t.knockdownLoaRatio * 100)}% of the boat's length)${
      isEstimated ? " (window wider because the roll period is estimated; time it at the dock)" : ""
    } (adapted from ships)`,
    magnitude: w.steepness,
    wave: w.kind,
  };
};

const strongWind = (r: ConditionsRecord, t: SeaStateThresholds): Hazard | null => {
  const wind = r.wind;
  if (wind === null) return null;
  if (wind.gustMps !== null && wind.gustMps > t.gustWarningMps) {
    return {
      kind: "strongWind",
      severity: "warning",
      magnitude: wind.gustMps,
      reason: `Gusts ${fmtKnVs(wind.gustMps, t.gustWarningMps)} are above the ${fmtKn(t.gustWarningMps)} limit (wind ${fmtKn(wind.twsMps)}) (judgement)`,
    };
  }
  return wind.twsMps > t.windWarningMps
    ? {
        kind: "strongWind",
        severity: "caution",
        magnitude: wind.twsMps,
        reason: `Wind ${fmtKnVs(wind.twsMps, t.windWarningMps)} is above the ${fmtKn(t.windWarningMps)} limit (judgement)`,
      }
    : null;
};

const bigSeaSeverity = (hsM: number, warningHsM: number, cautionHsM: number): HazardSeverity | null => {
  if (hsM > warningHsM) return "warning";
  return hsM > cautionHsM ? "caution" : null;
};

const bigSeaUnknown = (r: ConditionsRecord, t: SeaStateThresholds): Hazard | null => {
  const hs = r.combinedOnly?.hsM;
  const warningHsM = Math.min(t.headWarningHsM, t.beamWarningHsM, t.followingWarningHsM);
  const cautionHsM = Math.min(t.headCautionHsM, t.beamCautionHsM);
  const severity: HazardSeverity | null = hs === undefined ? null : bigSeaSeverity(hs, warningHsM, cautionHsM);
  const from = r.combinedOnly?.source;
  if (hs === undefined || severity === null) return null;
  return {
    kind: "bigSeaDirectionUnknown",
    severity,
    magnitude: hs,
    reason: `Combined sea ${fmtM(hs)}${from === null || from === undefined ? "" : ` (${from})`} with no direction or period is above the ${fmtM(
      severity === "warning" ? warningHsM : cautionHsM,
    )} ${severity} height; it could meet the boat on the bow or beam, so it is rated on height alone`,
  };
};

/** Warnings first, then in HazardKind order. */
export const byHazardOrder = (a: Hazard, b: Hazard): number =>
  SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity] || HAZARD_ORDER.indexOf(a.kind) - HAZARD_ORDER.indexOf(b.kind);

/** At most one hazard per kind (the worst across systems), warnings first, then in HazardKind order. */
export function evaluateHazards(r: ConditionsRecord, t: SeaStateThresholds): readonly Hazard[] {
  const waves = r.waves ?? [];
  const all: readonly (Hazard | null)[] = [
    outsideEnvelope(r, t),
    worst(waves.map((w) => breakingOne(w, r, t))),
    worst(waves.map((w) => broachingOne(w, r, t))),
    worst(waves.map((w) => rollingOne(w, r, t))),
    strongWind(r, t),
    bigSeaUnknown(r, t),
  ];
  return all.filter((h): h is Hazard => h !== null).sort(byHazardOrder);
}
