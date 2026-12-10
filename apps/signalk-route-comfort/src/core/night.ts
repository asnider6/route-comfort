import SunCalc from "suncalc";
import type { LatLon } from "./types";
import { degToRad } from "./units";

/** Sunrise/sunset altitude: the sun's upper limb on the horizon, with refraction. */
const SUNSET_ALTITUDE_RAD = degToRad(-0.833);

/** Night is between sunset and sunrise at this position. */
export function isNight(pos: LatLon, timeMs: number): boolean {
  return SunCalc.getPosition(new Date(timeMs), pos.lat, pos.lon).altitude < SUNSET_ALTITUDE_RAD;
}
