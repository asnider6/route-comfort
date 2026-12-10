/**
 * Deep-water wave physics and wave-vs-boat geometry.
 * Conventions: wave direction is where the waves come FROM; μ = 0 is head seas, μ = π following seas.
 */
import { ANGLE_TOL_RAD, wrapPi } from "./angles";
import { isValidWaveSystem, type AngleClass, type WaveKind, type WaveSide, type WaveSystem } from "./types";

export { isValidWaveSystem, type AngleClass, type WaveSide };
import { degToRad } from "./units";

/** Standard gravity, m/s². */
export const G = 9.80665;

export const celerityMps = (periodS: number): number => (G * periodS) / (2 * Math.PI);
export const wavelengthM = (periodS: number): number => (G * periodS * periodS) / (2 * Math.PI);
export const steepness = (heightM: number, periodS: number): number => heightM / wavelengthM(periodS);

/** Where a wave system meets the boat: μ in [0, π] and the side it comes from. */
export function relativeWaveAngle(fromRad: number, headingRad: number): { muRad: number; side: WaveSide } {
  const signed = wrapPi(fromRad - headingRad);
  const muRad = Math.abs(signed);
  if (muRad <= ANGLE_TOL_RAD) return { muRad: 0, side: "ahead" };
  if (Math.PI - muRad <= ANGLE_TOL_RAD) return { muRad: Math.PI, side: "astern" };
  return { muRad, side: signed > 0 ? "starboard" : "port" };
}

const HEAD_MAX = degToRad(45);
const BOW_MAX = degToRad(70);
const BEAM_MAX = degToRad(110);
const QUARTER_MAX = degToRad(160);

/** Bands: head < 45°, bow < 70°, beam ≤ 110°, quarter ≤ 160°, following above. */
export function angleClass(muRad: number): AngleClass {
  if (muRad < HEAD_MAX - ANGLE_TOL_RAD) return "head";
  if (muRad < BOW_MAX - ANGLE_TOL_RAD) return "bow";
  if (muRad <= BEAM_MAX + ANGLE_TOL_RAD) return "beam";
  if (muRad <= QUARTER_MAX + ANGLE_TOL_RAD) return "quarter";
  return "following";
}

/**
 * Te = T / |1 + V·cos μ / c|. When the denominator is within epsilon of zero the boat is
 * riding with the waves: Te is undefined and reported as null.
 */
export function encounterPeriod(
  periodS: number,
  boatSpeedMps: number,
  muRad: number,
  epsilon: number,
): { periodS: number | null; ridingWithWaves: boolean } {
  const denominator = 1 + (boatSpeedMps * Math.cos(muRad)) / celerityMps(periodS);
  // <= and the finiteness check keep an exact match riding even if epsilon is set to 0.
  if (!(Math.abs(denominator) > epsilon) || !Number.isFinite(denominator)) {
    return { periodS: null, ridingWithWaves: true };
  }
  return { periodS: periodS / Math.abs(denominator), ridingWithWaves: false };
}

export interface WaveAnalysis {
  kind: WaveKind;
  heightM: number;
  periodS: number;
  fromRad: number;
  muRad: number;
  side: WaveSide;
  angleClass: AngleClass;
  celerityMps: number;
  wavelengthM: number;
  steepness: number;
  encounterPeriodS: number | null;
  encounterFreqHz: number | null;
  ridingWithWaves: boolean;
}

export function analyzeWave(system: WaveSystem, headingRad: number, boatSpeedMps: number, epsilon: number): WaveAnalysis {
  const { muRad, side } = relativeWaveAngle(system.fromRad, headingRad);
  const encounter = encounterPeriod(system.periodS, boatSpeedMps, muRad, epsilon);
  return {
    kind: system.kind,
    heightM: system.heightM,
    periodS: system.periodS,
    fromRad: system.fromRad,
    muRad,
    side,
    angleClass: angleClass(muRad),
    celerityMps: celerityMps(system.periodS),
    wavelengthM: wavelengthM(system.periodS),
    steepness: steepness(system.heightM, system.periodS),
    encounterPeriodS: encounter.periodS,
    encounterFreqHz: encounter.periodS === null ? null : 1 / encounter.periodS,
    ridingWithWaves: encounter.ridingWithWaves,
  };
}
