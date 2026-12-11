/**
 * The web app's only side effects: HTTP calls to the Signal K server and this plugin.
 * fetch is passed in, so the page and the tests share one implementation.
 */
import { distanceM } from "@route-comfort/route-timing";
import type { Here } from "../src/plugin/here";
import type { FixedStart } from "../src/plugin/service";
import { SCHEMA_VERSION } from "../src/plugin/schemaVersion";
import type { Assessment } from "../src/plugin/store";
import type { Survey } from "../src/plugin/survey";

export interface RouteChoice {
  readonly id: string;
  readonly name: string;
  /** Along the route's points, m; absent when the server gave no geometry. */
  readonly lengthM?: number;
}

export interface AssessBody {
  /** Left out with `from: "here"`, the boat's active route is used. */
  readonly routeId?: string;
  /** Start from the boat's position now, or from a fixed start; the rest of the route is assessed. */
  readonly from?: "here" | FixedStart;
  /** ISO 8601. Left out, the plugin uses its configured departure offsets. */
  readonly departures?: readonly string[];
}

export interface SurveyBody {
  readonly routeIds: readonly string[];
  /** "here": the boat's position now, joined to each route; or departure times from each route's first point. */
  readonly from: "here" | { readonly departures: readonly string[] };
}

/** What the plugin allows, so the page hides what is turned off. */
export interface Capabilities {
  readonly chartDrawing: boolean;
  /** Null when the plugin did not say. */
  readonly fallbackSpeedMps: number | null;
}

export interface Api {
  listRoutes(): Promise<readonly RouteChoice[]>;
  assess(body: AssessBody): Promise<Assessment>;
  /** Several routes from one start, summaries only. */
  survey(body: SurveyBody): Promise<Survey>;
  /** The boat's position and active route, as the plugin reads them now. */
  here(): Promise<Here>;
  getAssessment(id: string): Promise<Assessment>;
  capabilities(): Promise<Capabilities>;
  /** Draws one departure of a saved assessment as notes and regions on the chart. */
  showOnChart(assessmentId: string, departureIso: string): Promise<void>;
  /** Removes what was drawn for the route. */
  clearChart(routeId: string): Promise<void>;
}

const PLUGIN = "/plugins/signalk-route-comfort";
const ROUTES = "/signalk/v2/api/resources/routes";
const SIGN_IN = "Sign in to the Signal K server with read/write access to run an assessment.";

const errorText = (body: unknown): string | undefined => {
  const error = (body as { error?: unknown } | null)?.error;
  return typeof error === "string" && error !== "" ? error : undefined;
};

/** The length along a route's `[lon, lat]` points; undefined unless there are two or more valid points. */
const lengthOf = (route: { feature?: { geometry?: { coordinates?: unknown } } }): number | undefined => {
  const coordinates = route.feature?.geometry?.coordinates;
  if (!Array.isArray(coordinates) || coordinates.length < 2) return undefined;
  const points = (coordinates as readonly unknown[]).map((c) =>
    Array.isArray(c) && typeof c[0] === "number" && typeof c[1] === "number" && Number.isFinite(c[0]) && Number.isFinite(c[1])
      ? { lon: c[0], lat: c[1] }
      : null,
  );
  if (points.some((p) => p === null)) return undefined;
  const valid = points.flatMap((p) => (p === null ? [] : [p]));
  return valid.slice(1).reduce((sum, p, i) => sum + distanceM(valid[i] ?? p, p), 0);
};

const UNREADABLE = "This assessment was saved by an older version of the plugin and can't be shown. Run it again.";

/** The assessment, if it is in the format this page reads; an older one is reported plainly rather than crashing the page. */
const readable = (doc: unknown): Assessment => {
  const version = (doc as { schemaVersion?: unknown } | null)?.schemaVersion;
  if (version !== SCHEMA_VERSION) throw new Error(UNREADABLE);
  return doc as Assessment;
};

export function createApi(fetchFn: typeof fetch): Api {
  async function request(url: string, init?: RequestInit): Promise<unknown> {
    const res = await fetchFn(url, { credentials: "same-origin", ...init });
    const body: unknown = await res.json().catch(() => undefined);
    if (res.ok) return body;
    if (res.status === 401 || res.status === 403) throw new Error(SIGN_IN);
    throw new Error(errorText(body) ?? `The server answered ${res.status}`);
  }

  return {
    async listRoutes() {
      const routes = (await request(ROUTES)) as Record<
        string,
        { name?: unknown; feature?: { geometry?: { coordinates?: unknown } } }
      > | null;
      return Object.entries(routes ?? {})
        .map(([id, r]) => {
          const lengthM = lengthOf(r);
          return { id, name: typeof r.name === "string" && r.name !== "" ? r.name : id, ...(lengthM === undefined ? {} : { lengthM }) };
        })
        .sort((x, y) => x.name.localeCompare(y.name));
    },
    async assess(body) {
      const res = (await request(`${PLUGIN}/assess`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      })) as { assessment: unknown } | null;
      return readable(res?.assessment);
    },
    async survey(body) {
      return (await request(`${PLUGIN}/survey`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      })) as Survey;
    },
    async here() {
      return (await request(`${PLUGIN}/here`)) as Here;
    },
    async getAssessment(id) {
      return readable(await request(`${PLUGIN}/assessments/${encodeURIComponent(id)}`));
    },
    async capabilities() {
      const body = (await request(`${PLUGIN}/capabilities`)) as { chartDrawing?: unknown; fallbackSpeedMps?: unknown } | null;
      const speed = body?.fallbackSpeedMps;
      return {
        chartDrawing: body?.chartDrawing === true,
        fallbackSpeedMps: typeof speed === "number" && Number.isFinite(speed) ? speed : null,
      };
    },
    async showOnChart(assessmentId, departureIso) {
      await request(`${PLUGIN}/assessments/${encodeURIComponent(assessmentId)}/chart`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ departure: departureIso }),
      });
    },
    async clearChart(routeId) {
      await request(`${PLUGIN}/chart/${encodeURIComponent(routeId)}`, { method: "DELETE" });
    },
  };
}
