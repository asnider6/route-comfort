/** Angle helpers. Every angle in the core passes through these. All values are radians. */

const TWO_PI = 2 * Math.PI;

/**
 * Angles closer than this to a band edge, dead ahead or dead astern count as on it. Headings and
 * directions are built from whole degrees, and subtracting them leaves ~1e-16 rad of noise that
 * would otherwise flip the class on exact edges.
 */
export const ANGLE_TOL_RAD = 1e-9;

/** Wraps an angle into [0, 2π). Use for directions and headings. */
export function wrap2Pi(rad: number): number {
  const r = rad % TWO_PI;
  const positive = r < 0 ? r + TWO_PI : r;
  // A tiny negative remainder plus 2π can round to exactly 2π.
  return positive >= TWO_PI ? 0 : positive;
}

/** Wraps an angle into (−π, π]. Use for relative angles such as TWA. */
export function wrapPi(rad: number): number {
  const r = wrap2Pi(rad);
  return r > Math.PI ? r - TWO_PI : r;
}

/** Signed shortest difference a − b, in (−π, π]. */
export function angleDiffRad(a: number, b: number): number {
  return wrapPi(a - b);
}

/** Interpolates from a to b along the shorter arc; t = 0 gives a, t = 1 gives b. Result in [0, 2π). */
export function interpolateAngleRad(a: number, b: number, t: number): number {
  return wrap2Pi(a + t * angleDiffRad(b, a));
}
