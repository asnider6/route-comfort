/**
 * Runs one assessment end to end: route → segments → forecast for every midpoint over
 * [earliest departure, latest departure + maxPassageHours] → assessRoute → stored document.
 */
import { randomUUID } from "node:crypto";
import { assessRoute } from "../core/assess";
import { DISCOMFORT_SOURCE } from "../core/discomfortSet";
import type { JoinRule } from "@route-comfort/route-timing";
import { HAZARD_SOURCE } from "@route-comfort/sea-state";
import { nmToM, type LatLon } from "@route-comfort/kernel";
import type { SeaStateSource } from "@route-comfort/open-meteo";
import { fetchCurrents, type CurrentsApi } from "./currents";
import type { FreeboardWriter } from "./freeboard";
import type { Here } from "./here";
import type { SpeedModelRead } from "./polarManagement";
import {
  advisoryText,
  configFor,
  failingWith,
  isServiceError,
  joinRuleFor,
  MAX_SEGMENTS,
  pointsToAssess,
  serviceError,
  speedFailureWarnings,
  type AssessRequest,
  type FixedStart,
  type ServiceError,
} from "./inputs";
import { runSurvey, type Survey, type SurveyRequest } from "./survey";
import { MAX_DEPARTURES, type BoatSourcesRead, type PluginSettings } from "./settings";
import { SCHEMA_VERSION, type Assessment, type AssessmentStore } from "./store";

const HOUR_MS = 3_600_000;
export { advisoryText, isServiceError, MAX_SEGMENTS, serviceError, type AssessRequest, type FixedStart, type ServiceError };

export interface AssessmentService {
  assess(req: AssessRequest): Promise<Assessment>;
  /** Several routes from one start, summary cells only; nothing is stored. Shares the one-at-a-time lock with assess. */
  survey(req: SurveyRequest): Promise<Survey>;
  /**
   * Draw one departure of a stored assessment on the chart, replacing that route's earlier notes.
   * The setting is checked before the lookups on purpose: with drawing off no request can succeed, and the 400
   * tells the user what to change.
   */
  showOnChart(assessmentId: string, departureIso: string): Promise<void>;
  /** Remove a route's notes from the chart. Allowed with drawing turned off, so stale notes can always go. */
  clearChart(routeId: string): Promise<void>;
}

export interface ServiceDeps {
  getRoute(id: string): Promise<{ name: string | null; points: LatLon[] } | undefined>;
  source: SeaStateSource;
  store: AssessmentStore;
  settings: () => PluginSettings;
  /** The boat speed model from the active polar, if any; read once per request. */
  speedModel: () => SpeedModelRead;
  /** The tidal-currents service, if it is running; read once per request. */
  currents: () => CurrentsApi | undefined;
  /** The boat's Signal K figures, chosen model and their warnings; called once per assessment. */
  boatSources: () => BoatSourcesRead;
  now: () => number;
  /** Where the boat is and the route it follows; read once per "here" assessment. */
  here: () => Promise<Here>;
  freeboard: FreeboardWriter;
}

function departureTimes(req: AssessRequest, settings: PluginSettings, nowMs: number): number[] {
  const given: unknown = req.departures;
  if (given === undefined) return settings.departureOffsetsHours.map((h) => nowMs + h * HOUR_MS);
  if (!Array.isArray(given) || given.length === 0) {
    throw serviceError(400, "departures must be a non-empty list of ISO 8601 times");
  }
  if (given.length > MAX_DEPARTURES) {
    throw serviceError(400, `at most ${MAX_DEPARTURES} departures at a time, got ${given.length}`);
  }
  return given.map((d: unknown) => {
    const ms = typeof d === "string" ? Date.parse(d) : Number.NaN;
    if (!Number.isFinite(ms)) throw serviceError(400, `departure ${JSON.stringify(d)} is not an ISO 8601 time`);
    return ms;
  });
}

const isLatLon = (v: unknown): v is LatLon =>
  typeof v === "object" && v !== null && Number.isFinite((v as Partial<LatLon>).lat) && Number.isFinite((v as Partial<LatLon>).lon);

/** Where an assessment from a position starts, resolved from the request and the boat's state. */
interface ResolvedStart {
  readonly routeId: string;
  readonly position: LatLon;
  readonly departureMs: number;
  readonly rule: JoinRule;
  /** The name to report when the route is not on the server, if it is the route the boat is following. */
  readonly activeName: string | null | undefined;
}

async function resolveStart(
  req: AssessRequest,
  from: "here" | FixedStart,
  deps: Pick<ServiceDeps, "here">,
  nowMs: number,
): Promise<ResolvedStart> {
  if (req.departures !== undefined) throw serviceError(400, "from and departures cannot be given together");
  const given: unknown = req.routeId;
  if (given !== undefined && (typeof given !== "string" || given === "")) throw serviceError(400, "routeId must be a route id");
  if (from !== "here") {
    const raw = from as unknown;
    const fixed: Partial<FixedStart> = typeof raw === "object" && raw !== null ? raw : {};
    const departureMs = typeof fixed.departure === "string" ? Date.parse(fixed.departure) : Number.NaN;
    if (typeof given !== "string") throw serviceError(400, "routeId is required with a fixed start");
    if (!isLatLon(fixed.position) || !Number.isInteger(fixed.routePointIndex) || typeof fixed.reverse !== "boolean") {
      throw serviceError(400, 'from must be "here" or { position, departure, routePointIndex, reverse }');
    }
    if (!Number.isFinite(departureMs)) throw serviceError(400, `departure ${JSON.stringify(fixed.departure)} is not an ISO 8601 time`);
    return {
      routeId: given,
      position: fixed.position,
      departureMs,
      rule: { kind: "index", routePointIndex: fixed.routePointIndex as number, reverse: fixed.reverse },
      activeName: undefined,
    };
  }
  const here = await failingWith(500, () => deps.here());
  if (here.position === null) throw serviceError(409, "No position from the boat");
  const active = here.activeRoute;
  const routeId = given ?? active?.routeId;
  if (routeId === undefined) throw serviceError(409, "No active route; pick a route");
  const following = active !== null && active.routeId === routeId ? active : null;
  return {
    routeId,
    position: here.position,
    departureMs: nowMs,
    rule: joinRuleFor(here, routeId),
    activeName: following === null ? undefined : (following.name ?? routeId),
  };
}

export function createService(deps: ServiceDeps): AssessmentService {
  // One assessment at a time: a Pi has one CPU to spare and Open-Meteo has rate limits. A double click or
  // a second device gets a clear answer instead of doubling the work.
  // eslint-disable-next-line functional/no-let -- plugin lifetime state
  let busy = false;

  const exclusively = async <T>(run: () => Promise<T>): Promise<T> => {
    if (busy) throw serviceError(429, "An assessment is already running; try again when it finishes");
    busy = true;
    try {
      return await run();
    } finally {
      busy = false;
    }
  };

  return {
    assess: (req) => exclusively(() => assessOne(req)),

    survey: (req) => exclusively(() => runSurvey(req, deps)),

    async showOnChart(assessmentId, departureIso) {
      if (!deps.settings().writeFreeboard) {
        throw serviceError(400, "Drawing on the chart is turned off in the plugin settings");
      }
      const assessment = await deps.store.get(assessmentId);
      if (assessment === undefined) throw serviceError(404, `No assessment "${assessmentId}"`);
      const wanted = Date.parse(departureIso);
      if (!Number.isFinite(wanted)) {
        throw serviceError(400, `departure ${JSON.stringify(departureIso)} is not an ISO 8601 time`);
      }
      if (!assessment.departures.some((d) => Date.parse(d.summary.departure) === wanted)) {
        throw serviceError(404, `Assessment "${assessmentId}" has no departure at ${departureIso}`);
      }
      await deps.freeboard.write(assessment, departureIso);
    },

    clearChart: (routeId) => deps.freeboard.clear(routeId),
  };

  async function assessOne(req: AssessRequest): Promise<Assessment> {
    const asked: unknown = (req as Partial<AssessRequest> | null)?.routeId;
    if (req.from === undefined && (typeof asked !== "string" || asked === "")) throw serviceError(400, "routeId is required");

    const settings = deps.settings();
    const { config, preset, overrides, warnings, speed } = await configFor(req.tolerance, deps);

    const nowMs = deps.now();
    const start = req.from === undefined ? undefined : await resolveStart(req, req.from, deps, nowMs);
    const routeId = start?.routeId ?? (asked as string);
    const departuresMs = start === undefined ? departureTimes(req, settings, nowMs) : [start.departureMs];

    const found = await deps.getRoute(routeId);
    if (found === undefined) {
      throw serviceError(
        404,
        start?.activeName === undefined ? `No route "${routeId}"` : `The active route "${start.activeName}" is not on the server`,
      );
    }
    const { points, mids, join } = pointsToAssess(
      found.points,
      start === undefined ? undefined : { position: start.position, rule: start.rule },
      config.segmentMaxLengthM,
      nmToM(settings.maxJoinNm),
    );

    const window = {
      startMs: Math.min(...departuresMs),
      endMs: Math.max(...departuresMs) + settings.maxPassageHours * HOUR_MS,
    };
    // The currents fetch never rejects, so a sea-state failure is still the 502 it was.
    const [grid, currents] = await Promise.all([
      failingWith(502, () => deps.source.prepare(mids, window)),
      fetchCurrents(deps.currents(), mids, window, settings.currents),
    ]);

    const result = assessRoute(points, departuresMs, config, grid.lookup, currents.input);
    // The timeline has run: only now is it known which polar calls failed.
    const allWarnings = [...warnings, ...speedFailureWarnings(speed, settings.boat.fallbackSpeedKn), ...currents.warnings];
    const assessment: Assessment = {
      schemaVersion: SCHEMA_VERSION,
      id: randomUUID(),
      routeId,
      routeName: found.name,
      createdAt: new Date(nowMs).toISOString(),
      inputs: {
        departures: departuresMs.map((ms) => new Date(ms).toISOString()),
        preset,
        overrides,
        boat: settings.boat,
        ...(start === undefined || join === undefined
          ? {}
          : { from: { position: start.position, routePointIndex: join.routePointIndex, reverse: join.reverse } }),
      },
      forecast: grid.meta,
      advisory: advisoryText(grid.meta),
      warnings: allWarnings,
      boat: config.boat,
      sources: { hazards: { ...HAZARD_SOURCE }, discomfort: { ...DISCOMFORT_SOURCE } },
      departures: result.departures,
      ...(speed.polar === null ? {} : { polar: speed.polar }),
    };

    await deps.store.save(assessment);
    return assessment;
  }
}
