import type { ConditionsRecord } from "../../src/core/conditions";
import { defaultSailPlanConfig, requiredSail, type SailAtSegment } from "../../src/core/sailPlan";
import { MODERATE, type Thresholds } from "../../src/core/thresholds";

/** The sail the default plan requires for a record (no hazards), as assessOption works it out. */
export const sailFor = (r: ConditionsRecord, t: Thresholds = MODERATE): SailAtSegment => requiredSail(r, [], defaultSailPlanConfig(), t);
