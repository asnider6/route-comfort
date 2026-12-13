/**
 * The ETA chain along a route.
 * Each segment starts when the previous one ends; how fast it goes depends on the wind there and then.
 */
import {
  angleDiffRad,
  wrap2Pi,
  wrapPi,
  type ConditionsLookup,
  type PointConditions,
  type SailedOption,
  type SegmentMode,
  mpsToKn,
  radToDeg,
} from "@route-comfort/kernel";
import type { BoatSpeedModel } from "./speedModel";
import type { Segment } from "./segment";
import { madeGoodWithCurrent, type CurrentInput, type CurrentReading, type MadeGood } from "./current";

export type { SailedOption, SegmentMode };

export interface SailingParams {
  speedModel: BoatSpeedModel | null;
  fallbackSpeedMps: number;
  minSailSpeedMps: number;
}

export interface TimedSegment {
  segment: Segment;
  startMs: number;
  endMs: number;
  /** The time the conditions were looked up for (the estimated midpoint time when available). */
  lookupMs: number;
  conditions: PointConditions | undefined;
  mode: SegmentMode;
  alongLegSpeedMps: number;
  options: SailedOption[];
  notes: string[];
  /** The tidal current that was applied to alongLegSpeedMps; absent when none applied. */
  current?: CurrentReading;
}

interface Plan {
  mode: SegmentMode;
  alongLegSpeedMps: number;
  options: SailedOption[];
  notes: string[];
  current?: CurrentReading;
}

const kn = (mps: number): string => `${mpsToKn(mps).toFixed(1)} kn`;

function motoring(bearingRad: number, twaRad: number, params: SailingParams, note: string): Plan {
  return {
    mode: "motoring",
    alongLegSpeedMps: params.fallbackSpeedMps,
    options: [{ tack: "direct", headingRad: bearingRad, twaRad, boatSpeedMps: params.fallbackSpeedMps, longerTack: true }],
    notes: [note],
  };
}

interface SplitInput {
  readonly mode: "tacking" | "gybing";
  readonly twdRad: number;
  readonly bearingRad: number;
  readonly twaAbs: number;
  readonly thetaRad: number;
  readonly boatSpeedMps: number;
}

/** Two tacks (or gybes) at the best VMG angle θ*; made-good speed along the leg is Vs·cos θ* / cos |TWA|. */
function split({ mode, twdRad, bearingRad, twaAbs, thetaRad, boatSpeedMps }: SplitInput): Plan {
  // Upwind both angles are measured from the wind; downwind from dead downwind (supplementary angles).
  const along =
    mode === "tacking"
      ? (boatSpeedMps * Math.cos(thetaRad)) / Math.cos(twaAbs)
      : (boatSpeedMps * Math.cos(Math.PI - thetaRad)) / Math.cos(Math.PI - twaAbs);
  const starboardHeading = wrap2Pi(twdRad - thetaRad);
  const portHeading = wrap2Pi(twdRad + thetaRad);
  const offStarboard = Math.abs(angleDiffRad(starboardHeading, bearingRad));
  const offPort = Math.abs(angleDiffRad(portHeading, bearingRad));
  const starboardLonger = offStarboard <= offPort;
  return {
    mode,
    alongLegSpeedMps: along,
    options: [
      { tack: "starboard", headingRad: starboardHeading, twaRad: thetaRad, boatSpeedMps, longerTack: starboardLonger },
      { tack: "port", headingRad: portHeading, twaRad: -thetaRad, boatSpeedMps, longerTack: !starboardLonger },
    ],
    notes: [],
  };
}

function planSegment(segment: Segment, c: PointConditions, params: SailingParams): Plan {
  const bearing = segment.bearingRad;
  const fixed = kn(params.fallbackSpeedMps);
  const { twsMps, twdRad } = c;
  // Unreachable from buildTimeline, whose lookup only passes points with wind; kept for the type narrowing.
  if (twsMps === null || twdRad === null) {
    return motoring(bearing, 0, params, `No wind data: motoring at ${fixed} assumed`);
  }
  const twa = wrapPi(twdRad - bearing);
  const speedModel = params.speedModel;
  if (speedModel === null) return motoring(bearing, twa, params, `No polar: fixed ${fixed}`);

  /** Too slow to sail: a zero speed always motors, whatever minSailSpeedMps says, so no ETA is infinite. */
  const tooSlow = (speedMps: number): boolean => !(speedMps > 0) || speedMps < params.minSailSpeedMps;
  /** Say "light wind" only when the wind is below the polar's lightest column; otherwise give the polar's numbers. */
  const slowNote = (speedMps: number, twaRad: number): string => {
    const reason = speedModel.unavailableReason?.();
    if (reason !== undefined) return `${reason}: motoring at ${fixed} assumed`;
    return twsMps < speedModel.lightestTwsMps
      ? `Light wind (${kn(twsMps)}): motoring at ${fixed} assumed`
      : `Polar gives ${kn(speedMps)} at ${Math.round(Math.abs(radToDeg(twaRad)))}° TWA in ${kn(twsMps)}: motoring at ${fixed} assumed`;
  };
  const twaAbs = Math.abs(twa);
  const up = speedModel.bestVmg(twsMps, "up");
  const down = speedModel.bestVmg(twsMps, "down");

  if (twaAbs < up.angleRad || twaAbs > down.angleRad) {
    const mode = twaAbs < up.angleRad ? "tacking" : "gybing";
    const best = mode === "tacking" ? up : down;
    if (tooSlow(best.boatSpeedMps)) return motoring(bearing, twa, params, slowNote(best.boatSpeedMps, best.angleRad));
    const sailed = split({
      mode,
      twdRad,
      bearingRad: bearing,
      twaAbs,
      thetaRad: best.angleRad,
      boatSpeedMps: best.boatSpeedMps,
    });
    // What sets the ETA is the speed made good along the leg, not the boat speed.
    if (tooSlow(sailed.alongLegSpeedMps)) {
      const angle = Math.round(radToDeg(best.angleRad));
      return motoring(
        bearing,
        twa,
        params,
        `${kn(sailed.alongLegSpeedMps)} made good ${mode} at ${angle}° TWA in ${kn(twsMps)}: motoring at ${fixed} assumed`,
      );
    }
    return sailed;
  }

  const speed = speedModel.speedAt(twsMps, twa);
  if (tooSlow(speed)) return motoring(bearing, twa, params, slowNote(speed, twa));
  return {
    mode: "direct",
    alongLegSpeedMps: speed,
    options: [{ tack: "direct", headingRad: bearing, twaRad: twa, boatSpeedMps: speed, longerTack: true }],
    notes: [],
  };
}

const NM_PER_M = 1 / 1852;

/** Across when the cross component is bigger than the along component; otherwise with or against by the sign of the along component. */
const currentDirection = ({ alongCurrentMps, acrossCurrentMps }: MadeGood): "with" | "against" | "across" => {
  if (Math.abs(alongCurrentMps) < Math.abs(acrossCurrentMps)) return "across";
  return alongCurrentMps >= 0 ? "with" : "against";
};

const currentNote = (current: CurrentReading, throughWaterMps: number, madeGood: MadeGood): string => {
  const { source } = current;
  const where = `${source.stationName}, ${(source.distanceM * NM_PER_M).toFixed(1)} nm away`;
  const kind = source.estimated ? "estimated" : "predicted";
  const speeds = `${kn(throughWaterMps)} through the water`;
  const floorNote = madeGood.floored
    ? `, floored at ${kn(madeGood.alongLegMps)} made good (${speeds} against ${kn(current.driftMps)} of current)`
    : `, ${kn(madeGood.alongLegMps)} made good`;
  return `Current ${kn(current.driftMps)} ${currentDirection(madeGood)} the leg (${kind}, ${where}): ${speeds}${floorNote}`;
};

/** Adds the current to a plan's speed along the leg; the sailed options stay as they are. */
function applyCurrent(segment: Segment, plan: Plan, current: CurrentReading | undefined, minHeadwayMps: number): Plan {
  if (current === undefined || plan.mode === "noForecast") return plan;
  const throughWaterMps = plan.options[0]?.boatSpeedMps ?? plan.alongLegSpeedMps;
  const madeGood = madeGoodWithCurrent({
    kind: plan.mode === "direct" || plan.mode === "motoring" ? "held" : "tacked",
    throughWaterMps,
    sailedAlongLegMps: plan.alongLegSpeedMps,
    legBearingRad: segment.bearingRad,
    current,
    minHeadwayMps,
  });
  return {
    ...plan,
    alongLegSpeedMps: madeGood.alongLegMps,
    notes: [...plan.notes, currentNote(current, throughWaterMps, madeGood)],
    current,
  };
}

const hasWind = (c: PointConditions): boolean =>
  c.twsMps !== null && c.twdRad !== null && Number.isFinite(c.twsMps) && Number.isFinite(c.twdRad);

/** No usable wind and no wave data at all is what the end of a model's horizon looks like. */
const hasData = (c: PointConditions): boolean => hasWind(c) || c.waves !== null || c.combinedHsM !== null;

/**
 * Wind is the primary input, so a point without it is unknown, exactly like a time past the forecast.
 * Waves alone never make a segment rateable: an unknown is never shown as easy.
 */
const NO_FORECAST = "No forecast for this time";
const NO_WIND = "No wind forecast for this time";

export function buildTimeline(
  segments: Segment[],
  departureMs: number,
  rawLookup: ConditionsLookup,
  ...rest: readonly [params: SailingParams, currents?: CurrentInput]
): TimedSegment[] {
  const [params, currents] = rest;
  const lookup: ConditionsLookup = (pos, timeMs) => {
    const c = rawLookup(pos, timeMs);
    return c !== undefined && hasWind(c) ? c : undefined;
  };
  const whyUnknown = (pos: Segment["mid"], timeMs: number): string => {
    const c = rawLookup(pos, timeMs);
    return c !== undefined && hasData(c) ? NO_WIND : NO_FORECAST;
  };
  if (!(params.fallbackSpeedMps > 0) || !Number.isFinite(params.fallbackSpeedMps)) {
    throw new RangeError(`fallback speed must be a positive number, got ${params.fallbackSpeedMps}`);
  }
  const timeSegment = (segment: Segment, startMs: number): TimedSegment => {
    const durationMs = (speedMps: number): number => (segment.distanceM / speedMps) * 1000;
    const atStart = lookup(segment.mid, startMs);
    if (atStart === undefined) {
      const plan: Plan = {
        mode: "noForecast",
        alongLegSpeedMps: params.fallbackSpeedMps,
        options: [],
        notes: [whyUnknown(segment.mid, startMs)],
      };
      return { segment, startMs, endMs: startMs + durationMs(plan.alongLegSpeedMps), lookupMs: startMs, conditions: undefined, ...plan };
    }
    const planAt = (c: PointConditions, timeMs: number): Plan =>
      currents === undefined
        ? planSegment(segment, c, params)
        : applyCurrent(segment, planSegment(segment, c, params), currents.lookup(segment.mid, timeMs), currents.minHeadwayMps);
    // One fixed-point pass: estimate the speed, then re-read the forecast and the current at the midpoint time.
    const estimate = planAt(atStart, startMs);
    const midMs = startMs + durationMs(estimate.alongLegSpeedMps) / 2;
    const atMid = lookup(segment.mid, midMs);
    const plan = atMid === undefined ? estimate : planAt(atMid, midMs);
    return {
      segment,
      startMs,
      endMs: startMs + durationMs(plan.alongLegSpeedMps),
      lookupMs: atMid === undefined ? startMs : midMs,
      conditions: atMid ?? atStart,
      ...plan,
    };
  };
  return segments.reduce<TimedSegment[]>((out, segment) => [...out, timeSegment(segment, out.at(-1)?.endMs ?? departureMs)], []);
}
