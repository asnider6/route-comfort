/** Number and label formatting for reason strings. SI in, display units out. */
import { mpsToKn, radToDeg } from "./units";
import type { AngleClass, WaveKind, WaveSide } from "./types";

/** One decimal, with a trailing ".0" dropped. */
const oneDp = (x: number): string => {
  const s = x.toFixed(1);
  return s.endsWith(".0") ? s.slice(0, -2) : s;
};

export const fmtKn = (mps: number): string => `${Math.round(mpsToKn(mps))} kn`;

/**
 * A value that a reason compares with a limit, in display units. When the rounded value equals the rounded limit it
 * gets decimals, so "above the 25 kn limit" never follows "25 kn": one decimal, or two when one still rounds onto the limit.
 */
const against = (value: number, limit: number, unit: string): string => {
  const whole = Math.round(value);
  const limitWhole = Math.round(limit);
  const decimals = (): string => (Number(value.toFixed(1)) !== limitWhole ? oneDp(value) : value.toFixed(2));
  const shown = whole !== limitWhole || Math.abs(value - whole) < 1e-6 ? String(whole) : decimals();
  return `${shown}${unit}`;
};

/** Wind speed for a reason that compares it with a limit (a reef point, a gust limit). */
export const fmtKnVs = (mps: number, limitMps: number): string => against(mpsToKn(mps), mpsToKn(limitMps), " kn");

/** Heel angle for a reason that compares it with a tolerance. */
export const fmtDegVs = (rad: number, limitRad: number): string => against(radToDeg(rad), radToDeg(limitRad), "°");
export const fmtM = (m: number): string => `${oneDp(m)} m`;
export const fmtS = (s: number): string => `${oneDp(s)} s`;
export const fmtHz = (hz: number): string => `${hz.toFixed(2)} Hz`;
export const fmtSteep = (x: number): string => x.toFixed(3);
/** The text as a sentence: one full stop at the end, never two. */
export const asSentence = (text: string): string => (text.endsWith(".") ? text : `${text}.`);

/** Whole hours, or "under 1 h" when it rounds to 0: the one rule for every hours-of-gap or stretch text. */
export const hoursPhrase = (hours: number): string => (Math.round(hours) >= 1 ? `${Math.round(hours)} h` : "under 1 h");
export const fmtDeg = (rad: number): string => `${((Math.round(radToDeg(rad)) % 360) + 360) % 360}°`;

const WAVE_LABELS: Record<WaveKind, string> = {
  windSea: "wind sea",
  primarySwell: "primary swell",
  secondarySwell: "secondary swell",
  tertiarySwell: "tertiary swell",
};
export const waveLabel = (kind: WaveKind): string => WAVE_LABELS[kind];

/** "on the starboard beam", "on the port bow", "ahead", "astern". */
export function sideLabel(side: WaveSide, cls: AngleClass): string {
  if (cls === "head") return "ahead";
  if (cls === "following") return "astern";
  if (side === "ahead" || side === "astern") return side;
  return `on the ${side} ${cls}`;
}
