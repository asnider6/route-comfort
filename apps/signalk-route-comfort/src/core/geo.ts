/** Great-circle helpers on a spherical Earth. Positions are degrees; results are SI. */
import { wrap2Pi, wrapPi } from "./angles";
import type { LatLon } from "./types";
import { degToRad, radToDeg } from "./units";

/** Mean Earth radius (IUGG), meters. */
export const EARTH_RADIUS_M = 6371008.8;

/** Central angle between two points, radians (haversine). */
function centralAngleRad(a: LatLon, b: LatLon): number {
  const φ1 = degToRad(a.lat);
  const φ2 = degToRad(b.lat);
  const dφ = φ2 - φ1;
  const dλ = degToRad(b.lon - a.lon);
  const h = Math.sin(dφ / 2) ** 2 + Math.cos(φ1) * Math.cos(φ2) * Math.sin(dλ / 2) ** 2;
  return 2 * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function distanceM(a: LatLon, b: LatLon): number {
  return EARTH_RADIUS_M * centralAngleRad(a, b);
}

/** Initial great-circle bearing from a to b, radians in [0, 2π), 0 = north. */
export function initialBearingRad(a: LatLon, b: LatLon): number {
  const φ1 = degToRad(a.lat);
  const φ2 = degToRad(b.lat);
  const dλ = degToRad(b.lon - a.lon);
  const y = Math.sin(dλ) * Math.cos(φ2);
  const x = Math.cos(φ1) * Math.sin(φ2) - Math.sin(φ1) * Math.cos(φ2) * Math.cos(dλ);
  return wrap2Pi(Math.atan2(y, x));
}

/** The point a given fraction of the way from a to b along the great circle. */
export function intermediatePoint(a: LatLon, b: LatLon, fraction: number): LatLon {
  const δ = centralAngleRad(a, b);
  if (δ < 1e-12) return { lat: a.lat, lon: a.lon };
  const φ1 = degToRad(a.lat);
  const λ1 = degToRad(a.lon);
  const φ2 = degToRad(b.lat);
  const λ2 = degToRad(b.lon);
  const wa = Math.sin((1 - fraction) * δ) / Math.sin(δ);
  const wb = Math.sin(fraction * δ) / Math.sin(δ);
  const x = wa * Math.cos(φ1) * Math.cos(λ1) + wb * Math.cos(φ2) * Math.cos(λ2);
  const y = wa * Math.cos(φ1) * Math.sin(λ1) + wb * Math.cos(φ2) * Math.sin(λ2);
  const z = wa * Math.sin(φ1) + wb * Math.sin(φ2);
  return { lat: radToDeg(Math.atan2(z, Math.hypot(x, y))), lon: radToDeg(Math.atan2(y, x)) };
}

/** The point reached by going distanceM from p on the initial great-circle bearing bearingRad. */
export function destinationPoint(p: LatLon, bearingRad: number, distM: number): LatLon {
  if (distM === 0) return { lat: p.lat, lon: p.lon };
  const δ = distM / EARTH_RADIUS_M;
  const φ1 = degToRad(p.lat);
  const λ1 = degToRad(p.lon);
  const φ2 = Math.asin(Math.sin(φ1) * Math.cos(δ) + Math.cos(φ1) * Math.sin(δ) * Math.cos(bearingRad));
  const λ2 = λ1 + Math.atan2(Math.sin(bearingRad) * Math.sin(δ) * Math.cos(φ1), Math.cos(δ) - Math.sin(φ1) * Math.sin(φ2));
  return { lat: radToDeg(φ2), lon: radToDeg(wrapPi(λ2)) };
}
