/**
 * What an assessment and a survey share: the request's types and errors, the tolerance resolved over the
 * settings, how the boat joins a route, and the points to assess.
 */
import type { AssessConfig } from "../core/assess";
import { type JoinRule, distanceM, isRouteError, routeFromHere, segmentRoute } from "@route-comfort/route-timing";
import { resolveThresholds, type Preset } from "../core/thresholds";
import { M_PER_NM, type LatLon } from "@route-comfort/kernel";
import { isBoatLengthMissing } from "@route-comfort/boat";
import type { ForecastMeta } from "@route-comfort/open-meteo";
import type { Here } from "./here";
import type { SpeedModelRead } from "./polarManagement";
import type { ServiceDeps } from "./service";
import { overridesToSi, retiredOverrideWarnings, toAssessConfig, type UserThresholds } from "./settings";

/** Segments per route: about 1000 nm at the default 5 nm segments, and a fair day's work for a Pi. */
export const MAX_SEGMENTS = 1000;
const PRESETS: readonly string[] = ["conservative", "moderate", "bold"];

/** An error with the HTTP status the REST layer should answer with. */
export type ServiceError = Error & { readonly name: "ServiceError"; readonly status: 400 | 404 | 409 | 429 | 500 | 502 | 503 };

export const serviceError = (status: ServiceError["status"], message: string): ServiceError =>
  Object.assign(new Error(message), { name: "ServiceError" as const, status });

export const isServiceError = (e: unknown): e is ServiceError => e instanceof Error && e.name === "ServiceError";

/** A start from a position already resolved: replays an earlier "here" assessment at the same point and time. */
export interface FixedStart {
  readonly position: LatLon;
  /** ISO 8601. */
  readonly departure: string;
  readonly routePointIndex: number;
  readonly reverse: boolean;
}

export interface AssessRequest {
  /** Required unless `from` is "here" and a route is active. */
  routeId?: string;
  /** ISO 8601. Defaults to now + each of the departureOffsetsHours setting. Not together with `from`. */
  departures?: string[];
  /** Start from the boat's position now, or from a fixed start; the rest of the route is assessed. */
  from?: "here" | FixedStart;
  /** Over the settings: the preset replaces theirs, the overrides (user units) are merged over theirs. */
  tolerance?: { preset?: Preset; overrides?: Partial<UserThresholds> };
}

/** "2026-12-03T06:00:00.000Z" → "2026-12-03 06:00 UTC". */
const fmtRun = (iso: string): string => `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC`;

export function advisoryText(meta: ForecastMeta): string {
  const runs = meta.runs.map((r) => {
    if (r.runTime === null) return `${r.model} (run time unknown)`;
    return `${r.model} run ${r.approximate ? "about " : ""}${fmtRun(r.runTime)}`;
  });
  return `Advisory only. Based on the ${meta.provider} forecast: ${runs.join(", ")}. ` + "Thresholds are provisional rules of thumb.";
}

export const errorMessage = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** Run a step, answering any error it throws with this status (or the status chosen for that error) and the error's message. */
export const failingWith = async <T>(
  status: ServiceError["status"] | ((e: unknown) => ServiceError["status"]),
  step: () => T | Promise<T>,
): Promise<T> => {
  try {
    return await step();
  } catch (e) {
    throw serviceError(typeof status === "function" ? status(e) : status, errorMessage(e));
  }
};

/** How many segments segmentRoute would make, without making them. */
const segmentCount = (points: readonly LatLon[], maxLengthM: number): number =>
  points.slice(1).reduce((n, b, i) => {
    const a = points[i];
    return a === undefined ? n : n + Math.ceil(distanceM(a, b) / maxLengthM);
  }, 0);

/** The midpoint of each segment; a route the segmenter rejects is the request's fault. */
const midpointsOf = (points: readonly LatLon[], maxLengthM: number): LatLon[] => {
  try {
    return segmentRoute([...points], maxLengthM).map((s) => s.mid);
  } catch (e) {
    if (isRouteError(e)) throw serviceError(400, e.message);
    throw e;
  }
};

/** The assessment config for this request: settings, polar, boat, then the preset and overrides. 500 for broken settings, 409 for a boat with no length, 400 for a bad tolerance. */
export async function configFor(
  tolerance: AssessRequest["tolerance"],
  deps: Pick<ServiceDeps, "settings" | "speedModel" | "boatSources">,
): Promise<{
  readonly config: AssessConfig;
  readonly preset: Preset;
  readonly overrides: ReturnType<typeof overridesToSi>;
  readonly warnings: readonly string[];
  /** What the boat's polar is, and which of its calls failed while the timeline ran; read the failures after timing. */
  readonly speed: SpeedModelRead;
}> {
  // Settings first: if they are broken it's the server's problem, not the request's. A boat with no length is the skipper's to fill in.
  const settings = deps.settings();
  const speed = deps.speedModel();
  const base = await failingWith(
    (e) => (isBoatLengthMissing(e) ? 409 : 500),
    () => toAssessConfig(settings, speed.model, deps.boatSources()),
  );

  const preset: unknown = tolerance?.preset ?? settings.tolerance.preset;
  if (typeof preset !== "string" || !PRESETS.includes(preset)) {
    throw serviceError(400, `tolerance.preset must be one of ${PRESETS.join(", ")}, got ${JSON.stringify(preset)}`);
  }
  const requested: unknown = tolerance?.overrides;
  if (requested !== undefined && (typeof requested !== "object" || requested === null || Array.isArray(requested))) {
    throw serviceError(400, `tolerance.overrides must be an object, got ${JSON.stringify(requested)}`);
  }
  const { overrides, retiredWarnings, thresholds } = await failingWith(400, () => {
    const overrides = overridesToSi({ ...settings.tolerance.overrides, ...tolerance?.overrides });
    // Settings already warned about their own retired keys (in base.warnings); only the request's new ones are added.
    const retiredWarnings = retiredOverrideWarnings(tolerance?.overrides).filter((w) => !base.warnings.includes(w));
    return { overrides, retiredWarnings, thresholds: resolveThresholds(preset as Preset, overrides) };
  });
  return {
    config: { ...base.config, thresholds },
    preset: preset as Preset,
    overrides,
    warnings: [...speed.warnings, ...base.warnings, ...retiredWarnings],
    speed,
  };
}

/** The one warning for polar calls that failed while the route was timed; none when every call was answered. */
export const speedFailureWarnings = (speed: SpeedModelRead, fallbackSpeedKn: number): readonly string[] => {
  const reasons = speed.failures();
  return reasons.length === 0
    ? []
    : [
        `Polar Management stopped answering during this assessment (${reasons.join(", ")}): the affected segments motor at the fixed ${fallbackSpeedKn.toFixed(1)} kn.`,
      ];
};

/** How the boat joins this route: the course's next point if it is the active route and names one, else the nearest waypoint. */
export const joinRuleFor = (here: Here, routeId: string): JoinRule => {
  const following = here.activeRoute !== null && here.activeRoute.routeId === routeId ? here.activeRoute : null;
  return following !== null && following.nextPoint !== null
    ? { kind: "nextPoint", nextPoint: following.nextPoint, reverse: following.reverse }
    : { kind: "nearest" };
};

/** A boat far from the route would be timed along a straight connector that is nonsense: 409, so the skipper can pick another route or move. */
const refuseFarJoin = (position: LatLon, joinPoint: LatLon | undefined, maxJoinM: number): void => {
  const distM = joinPoint === undefined ? 0 : distanceM(position, joinPoint);
  if (distM > maxJoinM) {
    throw serviceError(
      409,
      `The boat is ${Math.round(distM / M_PER_NM)} nm from the point where it would join the route; the limit is ${Number((maxJoinM / M_PER_NM).toFixed(1))} nm (setting maxJoinNm)`,
    );
  }
};

/** The points to assess, from the route's first point or joined from a position. A route the segmenter rejects, at its end, or over MAX_SEGMENTS throws a 400 with today's messages. */
export function pointsToAssess(
  points: readonly LatLon[],
  start: { readonly position: LatLon; readonly rule: JoinRule } | undefined,
  segmentMaxLengthM: number,
  maxJoinM: number,
): {
  readonly points: LatLon[];
  readonly mids: LatLon[];
  readonly join: { readonly routePointIndex: number; readonly reverse: boolean } | undefined;
} {
  const joined = (() => {
    try {
      return start === undefined ? undefined : routeFromHere(start.position, points, start.rule);
    } catch (e) {
      throw serviceError(400, errorMessage(e));
    }
  })();
  if (start !== undefined && joined !== undefined) refuseFarJoin(start.position, points[joined.join.routePointIndex], maxJoinM);
  const route = joined === undefined ? [...points] : [...joined.points];
  const count = segmentCount(route, segmentMaxLengthM);
  if (count > MAX_SEGMENTS) {
    const nm = Number((segmentMaxLengthM / 1852).toFixed(2));
    throw serviceError(
      400,
      `Route needs ${count} segments at ${nm} nm; at most ${MAX_SEGMENTS}. ` + "Split the route, or use longer segments (segmentMaxNm).",
    );
  }
  return { points: route, mids: midpointsOf(route, segmentMaxLengthM), join: joined?.join };
}
