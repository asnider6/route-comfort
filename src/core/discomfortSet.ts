/**
 * The full discomfort set a segment is rated with: the sea's motion (seasickness, slamming, roll,
 * confused sea) and the heel the sail plan carries, in one fixed order.
 */
import type { ConditionsRecord } from "./conditions";
import { SEA_MOTION_LABEL, SEA_MOTION_SOURCE, evaluateDiscomfort, type Discomfort, type SeaMotionKind } from "./discomfort";
import { HEEL_LABEL, HEEL_SOURCE, heelDiscomfort } from "./heelDiscomfort";
import type { HeelThresholds } from "./heelThresholds";
import type { SailAtSegment } from "./sailPlan";
import type { SeaStateThresholds } from "./seaStateThresholds";

export type DiscomfortKind = SeaMotionKind | "heel";

export const DISCOMFORT_KINDS: readonly DiscomfortKind[] = ["seasickness", "slamming", "roll", "heel", "confusedSea"] as const;

export type DiscomfortSet = Readonly<Record<DiscomfortKind, Discomfort>>;

export const DISCOMFORT_LABEL: Readonly<Record<DiscomfortKind, string>> = {
  seasickness: SEA_MOTION_LABEL.seasickness,
  slamming: SEA_MOTION_LABEL.slamming,
  roll: SEA_MOTION_LABEL.roll,
  heel: HEEL_LABEL,
  confusedSea: SEA_MOTION_LABEL.confusedSea,
} as const;

/** Where each kind's rule comes from. Stored once with an assessment, not on every rating. */
export const DISCOMFORT_SOURCE: Readonly<Record<DiscomfortKind, string>> = {
  seasickness: SEA_MOTION_SOURCE.seasickness,
  slamming: SEA_MOTION_SOURCE.slamming,
  roll: SEA_MOTION_SOURCE.roll,
  heel: HEEL_SOURCE,
  confusedSea: SEA_MOTION_SOURCE.confusedSea,
};

/** One discomfort rating per kind; heel reads the sail step carried. */
export const discomfortSet = (r: ConditionsRecord, t: SeaStateThresholds & HeelThresholds, sail: SailAtSegment): DiscomfortSet => {
  const sea = evaluateDiscomfort(r, t);
  return {
    seasickness: sea.seasickness,
    slamming: sea.slamming,
    roll: sea.roll,
    heel: heelDiscomfort(r, t, sail),
    confusedSea: sea.confusedSea,
  };
};
