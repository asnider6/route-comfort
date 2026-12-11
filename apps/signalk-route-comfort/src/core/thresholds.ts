/**
 * The thresholds the app composes from the sea-state, heel and app-only limits, and the presets that scale them. All
 * SI. These are untested starting points, meant to be tuned.
 */
import { HEEL_MODERATE, HEEL_SCALED_KEYS, type HeelThresholds } from "@route-comfort/sail-plan";
import { SEA_STATE_MODERATE, SEA_STATE_SCALED_KEYS, type SeaStateThresholds } from "@route-comfort/sea-state";
import { knToMps } from "@route-comfort/kernel";

/** The limits only the app reads: the on-board wording and the trip summary. */
export interface AppThresholds {
  /** A system this tall is big enough to mention in the motion words. Only chooses words; nothing is rated from it. */
  motionMinHsM: number;
  /** Wet deck when apparent wind is at least this and Hs at least wetMinHsM. */
  wetAwsMps: number;
  wetMinHsM: number;
  /** A discomfort kind is "briefly" below this share of the passage at moderate or worse. */
  discomfortBrieflyShare: number;
  /** ... and "most of the trip" at or above this share. */
  discomfortMostShare: number;
}

export const APP_MODERATE: Readonly<AppThresholds> = Object.freeze({
  motionMinHsM: 1,
  wetAwsMps: knToMps(15),
  wetMinHsM: 1,
  discomfortBrieflyShare: 0.2,
  discomfortMostShare: 0.6,
});

/** The app fields a preset scales: how much spray the crew will accept. */
export const APP_SCALED_KEYS: readonly (keyof AppThresholds)[] = Object.freeze(["wetAwsMps", "wetMinHsM"] as const);

export type Thresholds = SeaStateThresholds & HeelThresholds & AppThresholds;

export type Preset = "conservative" | "moderate" | "bold";

export const MODERATE: Readonly<Thresholds> = Object.freeze({ ...SEA_STATE_MODERATE, ...HEEL_MODERATE, ...APP_MODERATE });

/**
 * Threshold names the v1 rules used and the conditions-on-board rules do not.
 * An override with one of these names is no longer accepted; the settings layer can say so.
 */
export const RETIRED_THRESHOLDS: readonly string[] = Object.freeze([
  "windCautionMps",
  "headCautionSteepness",
  "beamWarningSteepness",
  "followingWarningSteepness",
  "steepCaution",
  "steepWarning",
  "seasickMinHz",
  "seasickMaxHz",
  "seasickMinHsM",
  // Heel now comes from the sail plan's heel model.
  "heelModerateAwsMps",
  "heelHighAwsMps",
]);

/**
 * The fields a preset scales: the limits that say how much wind, sea, motion, heel or spray the crew will accept. Each
 * part lists its own; the rest stay the same in every preset (see the sea-state list for why).
 */
export const SCALED_KEYS: readonly (keyof Thresholds)[] = Object.freeze([
  ...SEA_STATE_SCALED_KEYS,
  ...HEEL_SCALED_KEYS,
  ...APP_SCALED_KEYS,
] as const);

const PRESET_FACTOR: Record<Preset, number> = { conservative: 0.75, moderate: 1, bold: 1.25 };

/** The limits that are percentages of a crew. */
const PERCENT_KEYS = ["seasickLowPct", "seasickModeratePct", "seasickHighPct"] as const;

export function resolveThresholds(preset: Preset, overrides: Partial<Thresholds> = {}): Thresholds {
  const factor = PRESET_FACTOR[preset];
  const scaled = Object.fromEntries(SCALED_KEYS.map((key) => [key, MODERATE[key] * factor]));
  const entries = (Object.entries(overrides) as readonly (readonly [string, number | undefined])[]).flatMap(([key, value]) => {
    if (!(key in MODERATE)) throw new RangeError(`unknown threshold "${key}"`);
    if (value === undefined) return [];
    // A NaN or negative limit would silently switch its rule off.
    if (!Number.isFinite(value) || value < 0) {
      throw new RangeError(`threshold ${key} must be a finite number ≥ 0, got ${value}`);
    }
    return [[key, value] as const];
  });
  const t: Thresholds = { ...MODERATE, ...scaled, ...Object.fromEntries(entries) };
  // Seasickness incidence is a share of a crew and is capped at 100, so a limit above that could never be reached.
  const overPct = PERCENT_KEYS.find((key) => t[key] > 100);
  if (overPct !== undefined) throw new RangeError(`threshold ${overPct} is a percentage and must be at most 100, got ${t[overPct]}`);
  if (!(t.ridingWithWavesEpsilon > 0) || !Number.isFinite(t.ridingWithWavesEpsilon)) {
    throw new RangeError(`ridingWithWavesEpsilon must be a positive number, got ${t.ridingWithWavesEpsilon}`);
  }
  return t;
}
