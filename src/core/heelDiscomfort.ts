/**
 * Heel discomfort: the heel the sail step carried puts on the boat, rated against the skipper's
 * tolerance, with the sail plan's reason. A pure function of the conditions record and the sail.
 */
import type { ConditionsRecord } from "./conditions";
import type { Discomfort, Level } from "./discomfort";
import type { SailAtSegment } from "./sailPlan";
import type { HeelThresholds } from "./heelThresholds";
import { POINT_OF_SAIL_LABEL } from "./wind";

export const HEEL_LABEL = "heel";

export const HEEL_SOURCE =
  "Heel model calibrated from one reef point, for the sail step the plan carries; the tolerance and the moderate angle are judgement";

/** Heel is always judgement: it rests on the skipper's tolerance. */
const rated = (level: Level, reason: string): Discomfort => ({ level, reason, judgement: true });

const heelLevel = (heelRad: number, t: HeelThresholds): Level => {
  if (heelRad > t.heelToleranceRad) return "high";
  if (heelRad >= t.heelModerateRad) return "moderate";
  return heelRad > 0 ? "low" : "none";
};

/**
 * Heel in the mean apparent wind for the sail step carried. High only when no step keeps
 * heel within the skipper's tolerance; off the wind and motoring there is no heel to speak of.
 */
export const heelDiscomfort = (r: ConditionsRecord, t: HeelThresholds, sail: SailAtSegment): Discomfort => {
  const wind = r.wind;
  if (wind === null) return rated("unknown", "No wind forecast here");
  if (r.mode === "motoring" || sail.basis === "motoring") return rated("none", "Motoring: no sails up");
  if (sail.basis === "unknown") return rated("unknown", sail.reason);
  if (sail.basis === "downwind")
    return rated(
      "none",
      `Little heel ${wind.pointOfSail === "running" ? "when running" : `on a ${POINT_OF_SAIL_LABEL[wind.pointOfSail].toLowerCase()}`}: ${sail.reason}`,
    );
  const heelRad = sail.heelRad;
  if (heelRad === null) return rated("unknown", sail.reason);
  return rated(heelLevel(heelRad, t), sail.reason);
};
