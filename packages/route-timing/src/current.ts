import { angleDiffRad, wrap2Pi, type LatLon } from "@route-comfort/kernel";

export interface CurrentSource {
  readonly stationId: string;
  readonly stationName: string;
  readonly distanceM: number;
  readonly estimated: boolean;
}

/** `setRad` is the direction the water flows towards. */
export interface CurrentReading {
  readonly setRad: number;
  readonly driftMps: number;
  readonly source: CurrentSource;
}

export type CurrentLookup = (pos: LatLon, timeMs: number) => CurrentReading | undefined;

export interface CurrentInput {
  readonly lookup: CurrentLookup;
  readonly minHeadwayMps: number;
}

export interface CurrentSample {
  readonly timeMs: number;
  readonly uMps: number | null;
  readonly vMps: number | null;
}

export interface CurrentSeries {
  readonly mid: LatLon;
  readonly source: CurrentSource;
  readonly samples: readonly CurrentSample[];
}

const sameSpot = (a: LatLon, b: LatLon): boolean => a.lat === b.lat && a.lon === b.lon;

const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

const reading = (u: number, v: number, source: CurrentSource): CurrentReading | undefined =>
  Number.isFinite(u) && Number.isFinite(v) ? { setRad: wrap2Pi(Math.atan2(u, v)), driftMps: Math.hypot(u, v), source } : undefined;

const readingAt = (series: CurrentSeries, timeMs: number): CurrentReading | undefined => {
  const next = series.samples.findIndex((s) => s.timeMs >= timeMs);
  const b = next < 0 ? undefined : series.samples[next];
  const a = next <= 0 ? undefined : series.samples[next - 1];
  if (b === undefined) return undefined;
  if (b.timeMs === timeMs) return b.uMps === null || b.vMps === null ? undefined : reading(b.uMps, b.vMps, series.source);
  if (a === undefined || a.uMps === null || a.vMps === null || b.uMps === null || b.vMps === null) return undefined;
  const t = (timeMs - a.timeMs) / (b.timeMs - a.timeMs);
  return reading(lerp(a.uMps, b.uMps, t), lerp(a.vMps, b.vMps, t), series.source);
};

/** Looks a reading up by the exact midpoint of a segment, interpolating u and v linearly in time. Never returns NaN. */
export const currentLookupFrom =
  (series: readonly CurrentSeries[]): CurrentLookup =>
  (pos, timeMs) => {
    const match = series.find((s) => sameSpot(s.mid, pos));
    return match === undefined ? undefined : readingAt(match, timeMs);
  };

export interface MadeGood {
  readonly alongLegMps: number;
  readonly floored: boolean;
  readonly alongCurrentMps: number;
  readonly acrossCurrentMps: number;
}

/**
 * Speed made good along a leg with a current. Held (direct or motoring) keeps the heading that cancels the
 * cross current: sqrt(s^2 - across^2) + along. Tacked adds the along-leg current to today's made-good speed.
 * Second-order effect left out: the heading change needed to hold the leg is not fed back into the polar.
 */
export function madeGoodWithCurrent(i: {
  readonly kind: "held" | "tacked";
  readonly throughWaterMps: number;
  readonly sailedAlongLegMps: number;
  readonly legBearingRad: number;
  readonly current: Pick<CurrentReading, "setRad" | "driftMps">;
  readonly minHeadwayMps: number;
}): MadeGood {
  const rel = angleDiffRad(i.current.setRad, i.legBearingRad);
  const alongCurrentMps = i.current.driftMps * Math.cos(rel);
  const acrossCurrentMps = i.current.driftMps * Math.sin(rel);
  const cannotHold = i.kind === "held" && i.throughWaterMps <= Math.abs(acrossCurrentMps);
  const raw =
    i.kind === "held"
      ? Math.sqrt(Math.max(0, i.throughWaterMps ** 2 - acrossCurrentMps ** 2)) + alongCurrentMps
      : i.sailedAlongLegMps + alongCurrentMps;
  const floored = cannotHold || !(raw >= i.minHeadwayMps);
  return { alongLegMps: floored ? i.minHeadwayMps : raw, floored, alongCurrentMps, acrossCurrentMps };
}
