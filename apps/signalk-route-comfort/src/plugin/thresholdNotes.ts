/**
 * What each limit means and where it comes from, for the Admin UI. The values shown
 * are computed from the thresholds, so a changed preset changes the text; only the wording is written here.
 */
import { resolveThresholds, SCALED_KEYS, type Preset, type Thresholds } from "../core/thresholds";
import { mpsToKn, radToDeg } from "@route-comfort/kernel";

interface Note {
  readonly meaning: string;
  readonly basis: string;
}

const SLAM_BASIS = "Judgement, after Ochi's bow-emergence condition; the bow depth is estimated";
const SLAM_DEPTH = "At 1, the wave troughs reach the estimated bow depth (half the draft).";
const SEASICK_BASIS = "The prediction is ISO 2631-1 Annex D; the band is judgement";
const ENVELOPE_BASIS = "Judgement for the margin; the category limits are from ISO 12217-2";
const KEPT = "Judgement, kept from v1";
const SIZE_UNKNOWN = "When the forecast gives a sea height but no direction,";

export const THRESHOLD_NOTES: Readonly<Record<keyof Thresholds, Note>> = {
  windWarningMps: {
    meaning: "Sustained wind above this is a strong-wind caution: heavy loads on rig and gear.",
    basis: "Judgement, on the Beaufort scale: 30 kn is the top of force 7",
  },
  gustWarningMps: {
    meaning: "Gusts above this are a strong-wind warning.",
    basis: "Judgement, on the Beaufort scale: 35 kn is gale force 8",
  },
  headCautionHsM: {
    meaning: `${SIZE_UNKNOWN} a sea above the smaller of this and the beam caution height is a caution.`,
    basis: KEPT,
  },
  headWarningHsM: {
    meaning: `${SIZE_UNKNOWN} a sea above the smallest of this and the beam and following warning heights is a warning.`,
    basis: KEPT,
  },
  beamCautionHsM: {
    meaning: `${SIZE_UNKNOWN} a sea above the smaller of this and the head caution height is a caution.`,
    basis: KEPT,
  },
  beamWarningHsM: {
    meaning: `${SIZE_UNKNOWN} a sea above the smallest of this and the head and following warning heights is a warning.`,
    basis: KEPT,
  },
  followingWarningHsM: {
    meaning:
      "Following or quartering seas this high, in surfing conditions, make broaching a warning rather than a caution. Also used for seas of unknown direction.",
    basis: KEPT,
  },
  surfSpeedRatio: {
    meaning: "Broaching needs the boat moving down-wave at this fraction of the wave's speed or more.",
    basis: KEPT,
  },
  surfCautionSteepness: {
    meaning: "Broaching needs a following sea steeper than this (height ÷ wavelength).",
    basis: KEPT,
  },
  crossSeaMinHsM: {
    meaning: "Each of two crossing wave systems must be at least this high to make a confused sea.",
    basis: KEPT,
  },
  crossSeaMinAngleRad: {
    meaning: "Two wave systems whose directions differ by this much or more make a confused sea.",
    basis: KEPT,
  },
  confusedHighFactor: {
    meaning: "A confused sea is high when both systems are at least this many times the minimum height above.",
    basis: "Judgement",
  },
  rollWindow: {
    meaning: "Rolling resonance counts when the wave encounter period is within this fraction of the roll period (0.2 is ±20%).",
    basis: "Judgement; the resonance itself is from IMO MSC.1/Circ.1228, written for ships",
  },
  rollModerateWindowFactor: {
    meaning:
      "Rolling is moderate when the encounter period is within this many times the roll resonance window of the roll period (2 is twice as wide).",
    basis: "Judgement",
  },
  rollEstimateUncertainty: {
    meaning:
      "When the roll period is estimated rather than timed, both roll windows widen by this fraction, added as an independent error: 0.25 turns ±20% and ±40% into about ±32% and ±47%. 0 turns the widening off.",
    basis:
      "Judgement: the ship formula behind the estimate was 30% short of the one yacht with a measured roll period, before the assumed GM was calibrated to it",
  },
  motionMinHsM: {
    meaning:
      "A wave system at least this high is big enough to name in the on-board description's motion words (pitching, corkscrewing, surging). It only chooses words: nothing is rated from it.",
    basis: "Judgement: a wording filter, not a comfort or safety limit",
  },
  minSystemHsM: {
    meaning: "Wave systems lower than this are ignored.",
    basis: "A data filter, not a comfort or safety limit",
  },
  ridingWithWavesEpsilon: {
    meaning:
      "When the boat keeps pace with the waves to within this fraction, it is riding with them and the encounter period is left undefined.",
    basis: "A numerical cut-off, not a comfort or safety limit",
  },
  knockdownLoaRatio: {
    meaning:
      "A breaking sea on the beam or quarter this high, as a fraction of the boat's length overall, can capsize it: a warning at the significant height, a caution when the largest likely wave reaches it.",
    basis:
      "Published limit: model tests after the 1979 Fastnet race, where breaking beam seas 30% of LOA high capsized some yachts and 60% capsized all (secondary sources)",
  },
  breakingSteepness: {
    meaning: "Wave systems steeper than this (height ÷ wavelength) have breaking crests.",
    basis:
      "Judgement: real seas reach a significant steepness of about 0.02-0.06 (Banner et al. 2000; fully developed sea spectra); the theoretical 1/7 limit applied to the largest wave almost never fires.",
  },
  envelopeCautionHsFraction: {
    meaning: "A total sea above this fraction of your design category's wave height is a caution.",
    basis: ENVELOPE_BASIS,
  },
  envelopeCautionBeaufortMargin: {
    meaning: "Wind within this many Beaufort forces of your design category's limit is a caution.",
    basis: ENVELOPE_BASIS,
  },
  seasickMinWavelengthLwlRatio: {
    meaning:
      "Only waves at least this many waterline lengths long count toward seasickness: the boat rises and falls with them. Shorter waves count toward slamming.",
    basis: "Judgement, from the physics of a hull following the surface",
  },
  seasickLowPct: {
    meaning: "Seasickness is low when at least this percentage of an unadapted crew is predicted to be seasick within 2 hours.",
    basis: SEASICK_BASIS,
  },
  seasickModeratePct: {
    meaning: "Seasickness is moderate when at least this percentage of an unadapted crew is predicted to be seasick within 2 hours.",
    basis: SEASICK_BASIS,
  },
  seasickHighPct: {
    meaning: "Seasickness is high when at least this percentage of an unadapted crew is predicted to be seasick within 2 hours.",
    basis: SEASICK_BASIS,
  },
  slamMinWavelengthLwlRatio: {
    meaning: "Slamming counts for head or bow waves at least this many waterline lengths long.",
    basis: "Judgement: pitching is largest for waves about as long as the boat",
  },
  slamMaxWavelengthLwlRatio: {
    meaning: "Slamming counts for head or bow waves at most this many waterline lengths long.",
    basis: "Judgement: pitching is largest for waves about as long as the boat",
  },
  slamLowRatio: {
    meaning: `Slamming is low when the wave height reaches this fraction of the draft. ${SLAM_DEPTH}`,
    basis: SLAM_BASIS,
  },
  slamModerateRatio: {
    meaning: `Slamming is moderate when the wave height reaches this fraction of the draft. ${SLAM_DEPTH}`,
    basis: SLAM_BASIS,
  },
  slamHighRatio: {
    meaning: `Slamming is high when the wave height reaches this fraction of the draft. ${SLAM_DEPTH}`,
    basis: SLAM_BASIS,
  },
  rollyDownwindHsM: {
    meaning: "Running or broad reaching, quartering or following seas at least this high make rolling moderate.",
    basis: "Judgement",
  },
  beamSwellRollHsM: {
    meaning: "A sea at least this high on the beam makes rolling moderate, even when its period is far from the boat's roll period.",
    basis: "Judgement; MCA stability guidance: beam waves roll a boat even away from resonance",
  },
  heelToleranceRad: {
    meaning: "The heel angle you will carry before reefing; the sail plan reefs to stay within it.",
    basis: "Judgement (practitioner sources): tune it to your boat and crew",
  },
  heelModerateRad: {
    meaning: "Heel above this angle is moderate discomfort.",
    basis: "Judgement (practitioner sources)",
  },
  gustMarginRad: {
    meaning: "A reef is chosen so the heel in gusts stays within the tolerance plus this margin.",
    basis: "Judgement (practitioner sources)",
  },
  wetAwsMps: {
    meaning: "In head or bow seas, apparent wind above this means spray on deck (said in the on-board description).",
    basis: "Judgement: a boat with high freeboard or a good dodger can raise it",
  },
  wetMinHsM: {
    meaning: "In head or bow seas, waves at least this high are needed for spray on deck.",
    basis: "Judgement",
  },
  discomfortBrieflyShare: {
    meaning: 'A kind of discomfort at moderate or worse for less than this share of the passage is described as "briefly".',
    basis: "Judgement: not changed by the presets",
  },
  discomfortMostShare: {
    meaning:
      'A kind of discomfort at moderate or worse for at least this share of the passage is described as "most of the trip"; in between, "for part of the trip".',
    basis: "Judgement: not changed by the presets",
  },
};

const PRESETS: readonly Preset[] = ["conservative", "moderate", "bold"];

/** A threshold in the units the settings form uses: knots, degrees, or as it is. */
const userValue = (key: keyof Thresholds, si: number): number => {
  if (key.endsWith("Mps")) return mpsToKn(si);
  return key.endsWith("Rad") ? radToDeg(si) : si;
};

/** Two decimals, trailing zeros dropped. */
const show = (n: number): string => String(Math.round(n * 100) / 100);

/** The Admin UI description of one limit: its meaning, its value in each preset, and where it comes from. */
export const thresholdDescription = (
  key: keyof Thresholds,
  presetValues: (preset: Preset) => Thresholds = (preset) => resolveThresholds(preset),
): string => {
  const { meaning, basis } = THRESHOLD_NOTES[key];
  const valueIn = (preset: Preset): string => show(userValue(key, presetValues(preset)[key]));
  return SCALED_KEYS.includes(key)
    ? `${meaning} Presets: ${PRESETS.map((p) => `${p} ${valueIn(p)}`).join(" · ")}. ${basis}. Leave blank to use your preset.`
    : `${meaning} ${valueIn("moderate")} in every preset. ${basis}. Leave blank to use it.`;
};
