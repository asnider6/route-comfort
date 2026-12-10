/** Types shared across the pure core. Units are SI; positions are degrees (Signal K convention). */

export interface LatLon {
  /** Degrees, north positive. */
  lat: number;
  /** Degrees, east positive. */
  lon: number;
}

export type WaveKind = "windSea" | "primarySwell" | "secondarySwell" | "tertiarySwell";

export interface WaveSystem {
  kind: WaveKind;
  heightM: number;
  periodS: number;
  /** Direction the waves come from, radians in [0, 2π). */
  fromRad: number;
}

export interface PointConditions {
  twsMps: number | null;
  /** Direction the wind comes from, radians in [0, 2π). */
  twdRad: number | null;
  gustMps: number | null;
  combinedHsM: number | null;
  /** Where combinedHsM came from when it isn't the primary wave model, e.g. "ECMWF WAM". */
  combinedHsSource?: string;
  /** null means there is no wave data at this point (sheltered water or outside the wave model). */
  waves: WaveSystem[] | null;
}

/** Synchronous forecast lookup. undefined means the time or place is outside the forecast. */
export type ConditionsLookup = (pos: LatLon, timeMs: number) => PointConditions | undefined;

export type WaveSide = "port" | "starboard" | "ahead" | "astern";
export type AngleClass = "head" | "bow" | "beam" | "quarter" | "following";

/**
 * The contract every WaveSystem must meet before analysis: finite height ≥ 0, finite period > 0,
 * finite direction. Sources drop systems that fail it; the rules skip them too.
 */
export function isValidWaveSystem(s: WaveSystem): boolean {
  return Number.isFinite(s.heightM) && s.heightM >= 0 && Number.isFinite(s.periodS) && s.periodS > 0 && Number.isFinite(s.fromRad);
}

/** How a segment is sailed, and the course and speed of the option sailed. */
export type SegmentMode = "direct" | "tacking" | "gybing" | "motoring" | "noForecast";

export interface SailedOption {
  tack: "port" | "starboard" | "direct";
  headingRad: number;
  /** Signed TWA: positive = wind on the starboard side. */
  twaRad: number;
  boatSpeedMps: number;
  /** The tack whose heading is closer to the leg, i.e. the one sailed longer (starboard on a tie). */
  longerTack: boolean;
}
