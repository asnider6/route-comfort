/**
 * Test support: boat polars in the ORC/OpenCPN CSV layout shared with signalk-weather-routing:
 * a header row of TWS values (kn), then one row per TWA (degrees) with boat speeds (kn).
 */
import { wrapPi, degToRad, knToMps, radToDeg } from "@route-comfort/kernel";
import type { BoatSpeedModel } from "../../src/speedModel";

export interface Polar {
  /** Strictly increasing. */
  twsMps: number[];
  /** Strictly increasing, within [0, π]. */
  twaRad: number[];
  /** speedMps[twaIdx][twsIdx] */
  speedMps: number[][];
}

function detectSeparator(headerLine: string): string {
  if (headerLine.includes(";")) return ";";
  if (headerLine.includes("\t")) return "\t";
  return ",";
}

function splitCells(line: string, sep: string): string[] {
  const cells = line.split(sep).map((c) => c.trim());
  const used = cells.reduce((count, c, i) => (c === "" ? count : i + 1), 0);
  return cells.slice(0, used);
}

function parseNumber(cell: string, lineNo: number): number {
  const n = Number(cell);
  if (!Number.isFinite(n)) throw new Error(`Polar line ${lineNo}: "${cell}" is not a number`);
  return n;
}

function assertIncreasing(values: readonly number[], what: string, lineNos: readonly number[]): void {
  values.forEach((value, i) => {
    if (i > 0 && value <= (values[i - 1] ?? NaN)) {
      throw new Error(`Polar line ${lineNos[i] ?? "?"}: ${what} must be strictly increasing`);
    }
  });
}

/**
 * A blank cell means "no data": fill it by interpolating along its TWS column between the
 * nearest known rows on either side. With no known value on one side (e.g. tighter than the boat can point), 0.
 */
function fillBlanks(raw: (number | null)[][], twaDeg: number[]): number[][] {
  const known = (i: number, j: number): number | null => raw[i]?.[j] ?? null;
  return raw.map((row, i) =>
    row.map((cell, j) => {
      if (cell !== null) return cell;
      const knownRows = raw.flatMap((_, k) => (known(k, j) === null ? [] : [k]));
      const lo = knownRows.filter((k) => k < i).at(-1) ?? -1;
      const hi = knownRows.find((k) => k > i) ?? raw.length;
      const a = known(lo, j);
      const b = known(hi, j);
      const ta = twaDeg[lo];
      const tb = twaDeg[hi];
      const t = twaDeg[i];
      if (a === null || b === null || ta === undefined || tb === undefined || t === undefined) return 0;
      return a + ((t - ta) / (tb - ta)) * (b - a);
    }),
  );
}

export function parsePolar(text: string): Polar {
  const lines = text
    .split(/\r?\n/)
    .map((line, i) => ({ line: line.trim(), lineNo: i + 1 }))
    .filter((l) => l.line !== "");
  const [header, ...rows] = lines;
  if (header === undefined) throw new Error("Polar is empty");

  const sep = detectSeparator(header.line);
  const twsKn = splitCells(header.line, sep)
    .slice(1)
    .map((c) => parseNumber(c, header.lineNo));
  if (twsKn.length < 2) throw new Error(`Polar line ${header.lineNo}: needs at least 2 TWS columns`);
  assertIncreasing(
    twsKn,
    "TWS columns",
    twsKn.map(() => header.lineNo),
  );
  if (rows.length < 2) throw new Error("Polar needs at least 2 angle rows");

  const parsedRows = rows.map(({ line, lineNo }) => {
    const [angleCell = "", ...speedCells] = splitCells(line, sep);
    if (speedCells.length > twsKn.length) {
      throw new Error(`Polar line ${lineNo}: more speeds than TWS columns`);
    }
    if (angleCell === "") throw new Error(`Polar line ${lineNo}: missing TWA`);
    return {
      twa: parseNumber(angleCell, lineNo),
      speeds: twsKn.map((_, j) => {
        const cell = speedCells[j] ?? "";
        return cell === "" ? null : knToMps(parseNumber(cell, lineNo));
      }),
    };
  });
  const twaDeg = parsedRows.map((r) => r.twa);
  const raw = parsedRows.map((r) => r.speeds);
  assertIncreasing(
    twaDeg,
    "TWA rows",
    rows.map((r) => r.lineNo),
  );
  if ((twaDeg[0] ?? -1) < 0 || (twaDeg[twaDeg.length - 1] ?? 181) > 180) {
    throw new Error("Polar TWA rows must lie between 0 and 180 degrees");
  }
  const speedMps = fillBlanks(raw, twaDeg);

  return { twsMps: twsKn.map(knToMps), twaRad: twaDeg.map(degToRad), speedMps };
}

/** Index i with xs[i] ≤ x ≤ xs[i+1] and the fraction between them, or undefined outside the range. */
function bracket(xs: number[], x: number): { i: number; t: number } | undefined {
  const i = xs.slice(0, -1).findIndex((lo, k) => x >= lo && x <= (xs[k + 1] ?? NaN));
  if (i === -1) return undefined;
  const lo = xs[i] ?? NaN;
  const hi = xs[i + 1] ?? NaN;
  return { i, t: (x - lo) / (hi - lo) };
}

const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

/** Speed through the water at one TWS column, interpolated across angles; 0 outside the angle range. */
function speedInColumn(polar: Polar, j: number, twaAbs: number): number {
  const b = bracket(polar.twaRad, twaAbs);
  if (b === undefined) return 0;
  const lo = polar.speedMps[b.i]?.[j] ?? 0;
  const hi = polar.speedMps[b.i + 1]?.[j] ?? 0;
  return lerp(lo, hi, b.t);
}

/**
 * Bilinear polar lookup. Port and starboard are symmetric. Above the highest TWS the highest
 * column is used; below the lowest, speed scales linearly to 0 at 0 TWS; outside the angle range it is 0.
 */
export function speedAt(polar: Polar, twsMps: number, twaRad: number): number {
  if (!(twsMps > 0)) return 0;
  const twaAbs = Math.abs(wrapPi(twaRad));
  const tws = polar.twsMps;
  const last = tws.length - 1;
  const first = tws[0] ?? NaN;
  if (twsMps <= first) return speedInColumn(polar, 0, twaAbs) * (twsMps / first);
  if (twsMps >= (tws[last] ?? NaN)) return speedInColumn(polar, last, twaAbs);
  const b = bracket(tws, twsMps);
  if (b === undefined) return 0;
  return lerp(speedInColumn(polar, b.i, twaAbs), speedInColumn(polar, b.i + 1, twaAbs), b.t);
}

export interface VmgResult {
  angleRad: number;
  boatSpeedMps: number;
  /** Speed made good directly up or down wind; always ≥ 0. */
  vmgMps: number;
}

/**
 * Best VMG angle, sampled at whole degrees across the polar's angle range (upwind below 90°,
 * downwind above). If the polar has no usable angles in that half, returns 0 (upwind) or π
 * (downwind) with zero speed, so callers never split into tacks or gybes.
 */
export function bestVmg(polar: Polar, twsMps: number, dir: "up" | "down"): VmgResult {
  const minDeg = Math.ceil(radToDeg(polar.twaRad[0] ?? 0) - 1e-9);
  const maxDeg = Math.floor(radToDeg(polar.twaRad[polar.twaRad.length - 1] ?? 0) + 1e-9);
  const [from, to] = dir === "up" ? [minDeg, Math.min(89, maxDeg)] : [Math.max(91, minDeg), maxDeg];
  const sign = dir === "up" ? 1 : -1;

  const none: VmgResult = { angleRad: dir === "up" ? 0 : Math.PI, boatSpeedMps: 0, vmgMps: 0 };
  return Array.from({ length: Math.max(0, to - from + 1) }, (_, k): VmgResult => {
    const angleRad = degToRad(from + k);
    const boatSpeedMps = speedAt(polar, twsMps, angleRad);
    return { angleRad, boatSpeedMps, vmgMps: sign * boatSpeedMps * Math.cos(angleRad) };
  }).reduce((best, candidate) => (candidate.vmgMps > best.vmgMps ? candidate : best), none);
}

/** The polar table as the speed model the timeline reads. */
const polarSpeedModel = (polar: Polar): BoatSpeedModel => ({
  speedAt: (twsMps, twaRad) => speedAt(polar, twsMps, twaRad),
  bestVmg: (twsMps, dir) => {
    const { angleRad, boatSpeedMps } = bestVmg(polar, twsMps, dir);
    return { angleRad, boatSpeedMps };
  },
  lightestTwsMps: polar.twsMps[0] ?? 0,
});

/** A speed model read from polar CSV text, for tests. */
export const tableSpeedModel = (csvText: string): BoatSpeedModel => polarSpeedModel(parsePolar(csvText));
