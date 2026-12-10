import { ANGLE_TOL_RAD, wrapPi } from "./angles";
import { degToRad } from "./units";

export type PointOfSail = "closeHauled" | "closeReach" | "beamReach" | "broadReach" | "running";

export const POINT_OF_SAIL_LABEL: Readonly<Record<PointOfSail, string>> = {
  closeHauled: "Close-hauled",
  closeReach: "Close reach",
  beamReach: "Beam reach",
  broadReach: "Broad reach",
  running: "Running",
} as const;

/** Apparent wind from true wind and boat speed. TWA and AWA are positive with wind on starboard. */
export function apparentWind(twsMps: number, twaRad: number, boatSpeedMps: number): { readonly awsMps: number; readonly awaRad: number } {
  const along = twsMps * Math.cos(twaRad) + boatSpeedMps;
  const across = twsMps * Math.sin(twaRad);
  return {
    awsMps: Math.sqrt(twsMps * twsMps + boatSpeedMps * boatSpeedMps + 2 * twsMps * boatSpeedMps * Math.cos(twaRad)),
    awaRad: wrapPi(Math.atan2(across, along)),
  };
}

const CLOSE_HAULED_MAX = degToRad(60);
const CLOSE_REACH_MAX = degToRad(80);
const BEAM_REACH_MAX = degToRad(110);
const BROAD_REACH_MAX = degToRad(150);

/** Bands on |TWA|: < 60° close-hauled, < 80° close reach, ≤ 110° beam reach, ≤ 150° broad reach, else running. */
export function pointOfSail(twaRad: number): PointOfSail {
  const a = Math.abs(wrapPi(twaRad));
  if (a < CLOSE_HAULED_MAX - ANGLE_TOL_RAD) return "closeHauled";
  if (a < CLOSE_REACH_MAX - ANGLE_TOL_RAD) return "closeReach";
  if (a <= BEAM_REACH_MAX + ANGLE_TOL_RAD) return "beamReach";
  if (a <= BROAD_REACH_MAX + ANGLE_TOL_RAD) return "broadReach";
  return "running";
}
