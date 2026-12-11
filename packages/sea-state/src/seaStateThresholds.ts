/**
 * The limits the sea-state rules read, and the roll windows built from them. All SI. These are untested starting
 * points, meant to be tuned.
 */
import { degToRad, knToMps } from "@route-comfort/kernel";

export interface SeaStateThresholds {
  windWarningMps: number;
  gustWarningMps: number;
  headCautionHsM: number;
  headWarningHsM: number;
  beamCautionHsM: number;
  beamWarningHsM: number;
  /** Surfing when V·cos(π−μ) ≥ surfSpeedRatio·c. */
  surfSpeedRatio: number;
  surfCautionSteepness: number;
  followingWarningHsM: number;
  crossSeaMinHsM: number;
  crossSeaMinAngleRad: number;
  /** Roll resonance when Te is within ±rollWindow (a fraction) of the target period. */
  rollWindow: number;
  /** Moderate rolling when Te is within this multiple of rollWindow (it is high within rollWindow itself). */
  rollModerateWindowFactor: number;
  /** How far an estimated roll period may be from the boat's real one, as a fraction (0.25 is ±25%). Widens the roll windows. */
  rollEstimateUncertainty: number;
  minSystemHsM: number;
  ridingWithWavesEpsilon: number;
  /** Knockdown when Hs reaches this fraction of LOA (published limit). */
  knockdownLoaRatio: number;
  /** Significant steepness (Hs / wavelength) from which a sea counts as breaking (judgement; real seas reach about 0.02-0.06). */
  breakingSteepness: number;
  /** Envelope caution starts at this fraction of the design-envelope Hs. */
  envelopeCautionHsFraction: number;
  /** Envelope caution starts this many Beaufort force steps below the limit. */
  envelopeCautionBeaufortMargin: number;
  /** Seasickness counts only for wavelengths at least this many LWL. */
  seasickMinWavelengthLwlRatio: number;
  /** ISO 2631-1 seasickness incidence (%) at which discomfort is low, moderate, high. */
  seasickLowPct: number;
  seasickModeratePct: number;
  seasickHighPct: number;
  /** Slamming needs a wavelength between these multiples of LWL. */
  slamMinWavelengthLwlRatio: number;
  slamMaxWavelengthLwlRatio: number;
  /** Slamming discomfort levels, as ratios of the slam measure. */
  slamLowRatio: number;
  slamModerateRatio: number;
  slamHighRatio: number;
  /** Downwind rolly when Hs is at least this. */
  rollyDownwindHsM: number;
  /** A beam sea this high rolls the boat even away from its roll period (moderate rolling). */
  beamSwellRollHsM: number;
  /** Confused sea is high when the cross-sea measure exceeds the limit by this factor. */
  confusedHighFactor: number;
}

export const SEA_STATE_MODERATE: Readonly<SeaStateThresholds> = Object.freeze({
  windWarningMps: knToMps(30),
  gustWarningMps: knToMps(35),
  headCautionHsM: 1.5,
  headWarningHsM: 2.5,
  beamCautionHsM: 2,
  beamWarningHsM: 3,
  surfSpeedRatio: 0.6,
  surfCautionSteepness: 0.05,
  followingWarningHsM: 3,
  crossSeaMinHsM: 1.0,
  crossSeaMinAngleRad: degToRad(60),
  rollWindow: 0.2,
  rollModerateWindowFactor: 2,
  rollEstimateUncertainty: 0.25,
  minSystemHsM: 0.3,
  ridingWithWavesEpsilon: 0.1,
  knockdownLoaRatio: 0.3,
  breakingSteepness: 0.04,
  envelopeCautionHsFraction: 0.75,
  envelopeCautionBeaufortMargin: 1,
  seasickMinWavelengthLwlRatio: 2,
  seasickLowPct: 2,
  seasickModeratePct: 10,
  seasickHighPct: 30,
  slamMinWavelengthLwlRatio: 0.5,
  slamMaxWavelengthLwlRatio: 2,
  slamLowRatio: 0.5,
  slamModerateRatio: 0.75,
  slamHighRatio: 1,
  rollyDownwindHsM: 2,
  beamSwellRollHsM: 2,
  confusedHighFactor: 1.5,
});

/**
 * The sea-state fields a preset scales: the limits that say how much wind, sea or motion the crew will accept (wind and
 * gust, wave heights, surfing steepness, seasickness and slamming levels, rolly-downwind size). The rest stay the same
 * in every preset, because scaling them would not mean "more or less tolerant": the published knockdown limit, the
 * breaking steepness (a fixed judgement), modelling constants and data filters (minimum system height,
 * riding-with-waves tolerance, roll windows), and angles and ratios that describe geometry or the physics of the boat.
 */
export const SEA_STATE_SCALED_KEYS: readonly (keyof SeaStateThresholds)[] = Object.freeze([
  "windWarningMps",
  "gustWarningMps",
  "headCautionHsM",
  "headWarningHsM",
  "beamCautionHsM",
  "beamWarningHsM",
  "surfCautionSteepness",
  "followingWarningHsM",
  "crossSeaMinHsM",
  "seasickLowPct",
  "seasickModeratePct",
  "seasickHighPct",
  "slamLowRatio",
  "slamModerateRatio",
  "slamHighRatio",
  "rollyDownwindHsM",
  "beamSwellRollHsM",
] as const);

/** The roll resonance windows, as fractions of the roll period: high within `high`, moderate within `moderate`. */
export interface RollWindows {
  readonly high: number;
  readonly moderate: number;
}

/**
 * The roll windows for a boat. When the roll period is only estimated, each window widens by the estimate's
 * uncertainty, added as an independent error (root-sum-square), so resonance at the boat's real period is not missed
 * without flagging every beam sea.
 */
export const rollWindows = (t: SeaStateThresholds, estimated: boolean): RollWindows => {
  const widen = (w: number): number => (estimated ? Math.hypot(w, t.rollEstimateUncertainty) : w);
  return { high: widen(t.rollWindow), moderate: widen(t.rollModerateWindowFactor * t.rollWindow) };
};
