/**
 * Several routes assessed from one start, summary cells only: columns are routes (or departures of one
 * route), nothing is stored and nothing is ranked.
 */
import { routeSummaries } from "../core/assess";
import { withTimeDifferences, type DepartureSummary } from "../core/departure";
import { nmToM, type LatLon } from "@route-comfort/kernel";
import type { ForecastMeta } from "@route-comfort/open-meteo";
import {
  advisoryText,
  configFor,
  failingWith,
  isServiceError,
  joinRuleFor,
  pointsToAssess,
  serviceError,
  speedFailureWarnings,
  type AssessRequest,
  type FixedStart,
} from "./inputs";
import { fetchCurrents } from "./currents";
import type { ServiceDeps } from "./service";

const HOUR_MS = 3_600_000;
export const MAX_SURVEY_ROUTES = 8;
export const MAX_SURVEY_CELLS = 64;
/** Segments × departures across all routes: what one survey may ask the rules engine to compute. */
export const MAX_SURVEY_SEGMENT_DEPARTURES = 16_000;

export interface SurveyRequest {
  routeIds: string[];
  /** "here": the boat's position and the current time, joined to each route. Or departure times from each route's first point. */
  from: "here" | { departures: string[] };
  tolerance?: AssessRequest["tolerance"];
}

export type SurveyCell =
  | {
      readonly routeId: string;
      readonly routeName: string | null;
      readonly departure: string;
      /** The resolved start for a "here" survey, to replay with /assess; null otherwise. */
      readonly start: FixedStart | null;
      readonly summary: DepartureSummary;
    }
  | { readonly routeId: string; readonly routeName: string | null; readonly departure: string; readonly error: string };

export interface Survey {
  readonly forecast: ForecastMeta;
  readonly advisory: string;
  readonly warnings: readonly string[];
  /** In request order: route by route, each route's departures in the order given. */
  readonly cells: readonly SurveyCell[];
}

const isoOf = (ms: number): string => new Date(ms).toISOString();

const departureMs = (d: unknown): number => {
  const ms = typeof d === "string" ? Date.parse(d) : Number.NaN;
  if (!Number.isFinite(ms)) throw serviceError(400, `departure ${JSON.stringify(d)} is not an ISO 8601 time`);
  return ms;
};

const NO_ROUTES = "routeIds must list at least one route id";

/** The request's routes and, when it is not from here, its departure times; any shape or cap that is wrong is a 400. */
function checked(req: SurveyRequest): { readonly routeIds: readonly string[]; readonly fixedDeparturesMs: readonly number[] | undefined } {
  const ids: unknown = (req as Partial<SurveyRequest> | null)?.routeIds;
  if (!Array.isArray(ids) || ids.length === 0) throw serviceError(400, NO_ROUTES);
  const routeIds = ids.map((id: unknown) => {
    if (typeof id !== "string" || id === "") throw serviceError(400, "routeIds must be a list of route ids");
    return id;
  });
  const twice = routeIds.find((id, i) => routeIds.indexOf(id) !== i);
  if (twice !== undefined) throw serviceError(400, `routeIds lists ${JSON.stringify(twice)} twice`);
  if (routeIds.length > MAX_SURVEY_ROUTES) throw serviceError(400, `at most ${MAX_SURVEY_ROUTES} routes at a time, got ${routeIds.length}`);

  const from: unknown = req.from;
  const given: unknown = typeof from === "object" && from !== null ? (from as { departures?: unknown }).departures : undefined;
  if (from !== "here" && (!Array.isArray(given) || given.length === 0)) {
    throw serviceError(400, 'from must be "here" or { departures: [ISO 8601 times] }');
  }
  const fixedDeparturesMs = from === "here" ? undefined : (given as unknown[]).map(departureMs);
  const departureCount = fixedDeparturesMs?.length ?? 1;
  if (routeIds.length > 1 && departureCount > 1) {
    throw serviceError(400, "Compare several routes from one start, or one route at several departures, not both");
  }
  const cells = routeIds.length * departureCount;
  if (cells > MAX_SURVEY_CELLS) throw serviceError(400, `at most ${MAX_SURVEY_CELLS} departures at a time, got ${cells}`);
  return { routeIds, fixedDeparturesMs };
}

/** A route ready to assess, or why it can't be. */
type Prepared =
  | {
      readonly routeId: string;
      readonly routeName: string | null;
      readonly points: LatLon[];
      readonly mids: LatLon[];
      readonly start: FixedStart | null;
    }
  | { readonly routeId: string; readonly routeName: string | null; readonly error: string };

export async function runSurvey(req: SurveyRequest, deps: ServiceDeps): Promise<Survey> {
  const { routeIds, fixedDeparturesMs } = checked(req);
  const settings = deps.settings();
  const { config, warnings, speed } = await configFor(req.tolerance, deps);

  const nowMs = deps.now();
  const here = fixedDeparturesMs === undefined ? await failingWith(500, () => deps.here()) : undefined;
  if (here !== undefined && here.position === null) throw serviceError(409, "No position from the boat");
  const position = here?.position ?? null;
  const departuresMs = fixedDeparturesMs ?? [nowMs];

  const prepared: readonly Prepared[] = await Promise.all(
    routeIds.map(async (routeId): Promise<Prepared> => {
      const found = await deps.getRoute(routeId);
      if (found === undefined) return { routeId, routeName: null, error: `No route "${routeId}"` };
      try {
        const rule = here !== undefined && position !== null ? { position, rule: joinRuleFor(here, routeId) } : undefined;
        const { points, mids, join } = pointsToAssess(found.points, rule, config.segmentMaxLengthM, nmToM(settings.maxJoinNm));
        const start =
          position !== null && join !== undefined
            ? { position, departure: isoOf(nowMs), routePointIndex: join.routePointIndex, reverse: join.reverse }
            : null;
        return { routeId, routeName: found.name, points, mids, start };
      } catch (e) {
        if (isServiceError(e)) return { routeId, routeName: found.name, error: e.message };
        throw e;
      }
    }),
  );

  const readable = prepared.flatMap((p) => ("error" in p ? [] : [p]));
  const firstError = prepared.flatMap((p) => ("error" in p ? [p.error] : []))[0];
  if (readable.length === 0) throw serviceError(400, `No route could be assessed: ${firstError ?? NO_ROUTES}`);

  const segments = readable.reduce((sum, p) => sum + p.mids.length, 0);
  if (segments * departuresMs.length > MAX_SURVEY_SEGMENT_DEPARTURES) {
    throw serviceError(
      400,
      `Too much to compute at once: ${segments} segments × ${departuresMs.length} departures; at most ${MAX_SURVEY_SEGMENT_DEPARTURES}. ` +
        "Ask for fewer departures, or use longer segments (segmentMaxNm).",
    );
  }

  const mids = readable.flatMap((p) => p.mids);
  const window = { startMs: Math.min(...departuresMs), endMs: Math.max(...departuresMs) + settings.maxPassageHours * HOUR_MS };
  // One currents fetch for every route, so a station several routes pass is read once. It never rejects, so a sea-state failure is still the 502.
  const [grid, currents] = await Promise.all([
    failingWith(502, () => deps.source.prepare(mids, window)),
    fetchCurrents(deps.currents(), mids, window, settings.currents),
  ]);

  const raw: readonly SurveyCell[] = prepared.flatMap((p): readonly SurveyCell[] =>
    "error" in p
      ? departuresMs.map((ms) => ({ routeId: p.routeId, routeName: p.routeName, departure: isoOf(ms), error: p.error }))
      : routeSummaries(p.points, [...departuresMs], config, grid.lookup, currents.input).map((summary) => ({
          routeId: p.routeId,
          routeName: p.routeName,
          departure: summary.departure,
          start: p.start,
          summary,
        })),
  );
  const differenced = withTimeDifferences(raw.flatMap((c) => ("summary" in c ? [c.summary] : [])));
  const cells = raw.map((c, i) =>
    "summary" in c ? { ...c, summary: differenced[raw.slice(0, i).filter((r) => "summary" in r).length] ?? c.summary } : c,
  );

  // The summaries have been computed: only now is it known which polar calls failed.
  return {
    forecast: grid.meta,
    advisory: advisoryText(grid.meta),
    warnings: [...warnings, ...speedFailureWarnings(speed, settings.boat.fallbackSpeedKn), ...currents.warnings],
    cells,
  };
}
