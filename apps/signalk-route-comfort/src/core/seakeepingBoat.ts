/** The boat as the sea-state rules see it: five dimensions, each with where it came from, and the physics that needs only those. */
import type { Valued } from "./provenance";
import { knToMps } from "./units";

export type DesignCategory = "A" | "B" | "C" | "D";

/** What the conditions, hazard and discomfort rules read of a boat. A full boat profile satisfies it. */
export interface SeakeepingBoat {
  readonly loaM: Valued<number>;
  readonly lwlM: Valued<number>;
  readonly draftM: Valued<number>;
  readonly rollPeriodS: Valued<number>;
  readonly designCategory: Valued<DesignCategory>;
}

/** ISO 12217-2 design category limits: wind force (Beaufort) and significant wave height (m). */
export const CATEGORY_LIMITS: Readonly<Record<DesignCategory, { readonly beaufort: number | null; readonly hsM: number | null }>> = {
  A: { beaufort: null, hsM: null },
  B: { beaufort: 8, hsM: 4 },
  C: { beaufort: 6, hsM: 2 },
  D: { beaufort: 4, hsM: 0.3 },
} as const;

/**
 * Surf-riding threshold speed (m/s): 1.8·√L knots ÷ cos(π − μ), for following seas only
 * (μ > 135°), per IMO MSC.1/Circ.1228 §4.2.1. Null otherwise. μ is the relative angle already wrapped to [0, π], as
 * `analyzeWave` gives it; a value outside that range is not folded here.
 */
export const surfRidingSpeedMps = (lwlM: number, muRad: number): number | null =>
  muRad > (3 * Math.PI) / 4 ? knToMps((1.8 * Math.sqrt(lwlM)) / Math.cos(Math.PI - muRad)) : null;
