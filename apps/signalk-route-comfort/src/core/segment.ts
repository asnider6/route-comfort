/** Splits a route into short great-circle segments. */
import { distanceM, initialBearingRad, intermediatePoint } from "./geo";
import type { LatLon } from "./types";
import { nmToM } from "./units";

export interface Segment {
  index: number;
  legIndex: number;
  start: LatLon;
  end: LatLon;
  mid: LatLon;
  distanceM: number;
  bearingRad: number;
}

/** A route that can't be assessed as given. The message is safe to show to the user. */
export type RouteError = Error & { readonly name: "RouteError" };

export const routeError = (message: string): RouteError => Object.assign(new Error(message), { name: "RouteError" as const });

export const isRouteError = (e: unknown): e is RouteError => e instanceof Error && e.name === "RouteError";

/** Legs shorter than this are duplicate waypoints and are skipped. */
const MIN_LEG_M = 1;
const SPLIT_SLACK_M = 0.01;

/** min(segmentMaxNm, fallback speed × segmentMaxMinutes), in meters. */
export function segmentMaxLengthM(segmentMaxNm: number, fallbackSpeedKn: number, segmentMaxMinutes: number): number {
  return nmToM(Math.min(segmentMaxNm, (fallbackSpeedKn * segmentMaxMinutes) / 60));
}

/**
 * Each leg is cut into ceil(length / maxLengthM) equal parts. Leg endpoints are the route's own
 * waypoints, so consecutive segments share exact coordinates.
 */
export function segmentRoute(points: LatLon[], maxLengthM: number): Segment[] {
  if (!(maxLengthM > 0) || !Number.isFinite(maxLengthM)) {
    throw new RangeError(`segment length must be a positive number of meters, got ${maxLengthM}`);
  }
  points.forEach((p, i) => {
    const ok = Number.isFinite(p.lat) && Number.isFinite(p.lon) && Math.abs(p.lat) <= 90 && Math.abs(p.lon) <= 180;
    if (!ok) throw routeError(`waypoint ${i + 1} has an invalid position (${p.lat}, ${p.lon})`);
  });
  const legs = points
    .slice(0, -1)
    .flatMap((a, i) => {
      const b = points[i + 1];
      return b === undefined ? [] : [{ a, b, legLength: distanceM(a, b) }];
    })
    .filter((leg) => leg.legLength >= MIN_LEG_M);
  const segments = legs
    .flatMap(({ a, b, legLength }, legIndex) => {
      // Haversine is good to fractions of a millimeter, so a leg that is an exact multiple of the cap can
      // measure a hair over it. Allow 1 cm of slack so it doesn't gain an extra segment.
      const parts = Math.max(1, Math.ceil((legLength - SPLIT_SLACK_M) / maxLengthM));
      const cut = (k: number): LatLon => (k === parts ? b : intermediatePoint(a, b, k / parts));
      return Array.from({ length: parts }, (_, n) => {
        const start = n === 0 ? a : cut(n);
        const end = cut(n + 1);
        return {
          legIndex,
          start,
          end,
          mid: intermediatePoint(start, end, 0.5),
          distanceM: distanceM(start, end),
          bearingRad: initialBearingRad(start, end),
        };
      });
    })
    .map((segment, index): Segment => ({ index, ...segment }));
  if (segments.length === 0) throw routeError("route needs at least two distinct points");
  return segments;
}
