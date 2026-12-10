/**
 * Heel model calibrated from one reef point. Heeling moment grows with wind pressure
 * (AWS²) and with the sail area's heeling fraction; the righting moment is taken as proportional
 * to sin φ · cos² φ, so sin φ / cos² φ = k · m · AWS², solved in closed form.
 */
import { fmtDegVs } from "./format";
import { degToRad, mpsToKn, radToDeg } from "./units";

export interface HeelCalibration {
  readonly k: number;
  readonly awsMps: number;
  readonly heelRad: number;
  readonly source: "owner" | "default";
  readonly label: string;
}

/** Heel above this is shown as "over 45°". */
export const HEEL_DISPLAY_MAX_RAD = degToRad(45);

const calibrationLabel = (source: "owner" | "default", awsMps: number, heelRad: number): string =>
  source === "owner"
    ? `owner's reef point, ${Math.round(mpsToKn(awsMps))} kn apparent at ${Math.round(radToDeg(heelRad))}°`
    : "default reef point (no owner reef point set)";

/** Throws a RangeError for a wind of zero or less (and for NaN): the reef point would divide by zero. */
export const calibrate = (awsMps: number, heelRadAtReefPoint: number, source: "owner" | "default"): HeelCalibration => {
  if (!(awsMps > 0)) throw new RangeError(`the reef point's apparent wind must be greater than 0 (got ${awsMps})`);
  return {
    k: Math.sin(heelRadAtReefPoint) / Math.cos(heelRadAtReefPoint) ** 2 / awsMps ** 2,
    awsMps,
    heelRad: heelRadAtReefPoint,
    source,
    label: calibrationLabel(source, awsMps, heelRadAtReefPoint),
  };
};

/** Heeling moment scales faster than area: the centre of effort also sits higher. */
export const heelingFraction = (areaFraction: number): number => areaFraction ** 1.5;

/** Heel angle for a step's sail-area fraction (1 = full sail) at apparent wind speed `awsMps`. */
export const heelRad = (c: HeelCalibration, areaFraction: number, awsMps: number): number => {
  const x = c.k * heelingFraction(areaFraction) * awsMps ** 2;
  return x <= 0 ? 0 : Math.asin((-1 + Math.sqrt(1 + 4 * x * x)) / (2 * x));
};

export const fmtHeel = (rad: number): string =>
  rad > HEEL_DISPLAY_MAX_RAD ? `over ${Math.round(radToDeg(HEEL_DISPLAY_MAX_RAD))}°` : `${Math.round(radToDeg(rad))}°`;

/**
 * Heel in a sentence: "about 19°", or "over 45°" past the display limit (never "about over 45°"). Given a limit the
 * heel is compared with, a heel that rounds onto it shows a decimal ("about 20.3°", against a 20° tolerance).
 */
export const heelPhrase = (rad: number, limitRad?: number): string =>
  rad > HEEL_DISPLAY_MAX_RAD ? fmtHeel(rad) : `about ${limitRad === undefined ? fmtHeel(rad) : fmtDegVs(rad, limitRad)}`;
