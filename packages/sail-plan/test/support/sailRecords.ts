import type { ConditionsRecord } from "@route-comfort/sea-state";
import { defaultSailPlanConfig, requiredSail, type SailAtSegment } from "../../src/sailPlan";
import { HEEL_MODERATE as MODERATE, type HeelThresholds as Thresholds } from "../../src/heelThresholds";

/** The sail the default plan requires for a record (no hazards), as assessOption works it out. */
export const sailFor = (r: ConditionsRecord, t: Thresholds = MODERATE): SailAtSegment => requiredSail(r, [], defaultSailPlanConfig(), t);
