/**
 * The limits the sail plan and heel rating read. All SI. These are untested starting points, meant to be tuned.
 */
import { degToRad } from "@route-comfort/kernel";

export interface HeelThresholds {
  /** Heel the skipper will carry: the sail plan reefs to stay within it. */
  heelToleranceRad: number;
  /** Heel above this is moderate discomfort. */
  heelModerateRad: number;
  /** A reef is chosen so the gust heel stays within the tolerance plus this margin. */
  gustMarginRad: number;
}

export const HEEL_MODERATE: Readonly<HeelThresholds> = Object.freeze({
  heelToleranceRad: degToRad(20),
  heelModerateRad: degToRad(15),
  gustMarginRad: degToRad(5),
});

/** The heel fields a preset scales: the heel the skipper will carry. */
export const HEEL_SCALED_KEYS: readonly (keyof HeelThresholds)[] = Object.freeze(["heelToleranceRad"] as const);
