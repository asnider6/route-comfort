/**
 * REST routes at the plugin's own path. Signal K makes plugin routes admin-only by default;
 * crew can run and read assessments, so these are opened to readwrite and readonly users.
 */
import type { PluginRouter } from "@signalk/server-api";
import type { Request, Response } from "express";
import { knToMps } from "@route-comfort/kernel";
import type { Here } from "./here";
import { isServiceError, serviceError, type AssessRequest, type AssessmentService } from "./service";
import type { PluginSettings } from "./settings";
import type { SurveyRequest } from "./survey";
import type { AssessmentStore } from "./store";

function fail(res: Response, e: unknown): void {
  const status = isServiceError(e) ? e.status : 500;
  res.status(status).json({ error: e instanceof Error ? e.message : String(e) });
}

export function registerRoutes(
  router: PluginRouter,
  service: AssessmentService,
  store: AssessmentStore,
  reads: { readonly settings: () => PluginSettings; readonly here: () => Promise<Here> },
): void {
  router.access("readwrite").post("/assess", (req: Request, res: Response) => {
    const body: unknown = req.body;
    if (typeof body !== "object" || body === null || Array.isArray(body)) {
      fail(res, serviceError(400, "Request body must be a JSON object"));
      return;
    }
    service
      .assess(body as AssessRequest)
      .then((a) => res.json({ assessmentId: a.id, assessment: a }))
      .catch((e: unknown) => {
        fail(res, e);
      });
  });

  // Several routes from one start, summaries only; nothing is stored.
  router.access("readwrite").post("/survey", (req: Request, res: Response) => {
    const body: unknown = req.body;
    if (typeof body !== "object" || body === null || Array.isArray(body)) {
      fail(res, serviceError(400, "Request body must be a JSON object"));
      return;
    }
    service
      .survey(body as SurveyRequest)
      .then((survey) => res.json(survey))
      .catch((e: unknown) => {
        fail(res, e);
      });
  });

  router.access("readonly").get("/assessments/:id", (req: Request, res: Response) => {
    const id = req.params.id ?? "";
    store
      .get(id)
      .then((a) => {
        if (a === undefined) fail(res, serviceError(404, `No assessment "${id}"`));
        else res.json(a);
      })
      .catch((e: unknown) => {
        fail(res, e);
      });
  });

  // A light index: the full documents can be large, so fetch one by id for the details.
  router.access("readonly").get("/assessments", (req: Request, res: Response) => {
    const routeId = typeof req.query.routeId === "string" ? req.query.routeId : undefined;
    store
      .list(routeId === undefined ? {} : { routeId })
      .then((list) =>
        res.json(
          list.map((a) => ({
            id: a.id,
            routeId: a.routeId,
            routeName: a.routeName,
            createdAt: a.createdAt,
            forecast: a.forecast,
            departures: a.departures.map((d) => ({
              departure: d.summary.departure,
              headline: d.summary.headline,
              hazards: d.summary.hazards.length,
            })),
          })),
        ),
      )
      .catch((e: unknown) => {
        fail(res, e);
      });
  });

  // What this plugin may do, so the web app can hide what is turned off.
  router.access("readonly").get("/capabilities", (_req: Request, res: Response) => {
    try {
      const settings = reads.settings();
      res.json({ chartDrawing: settings.writeFreeboard, fallbackSpeedMps: knToMps(settings.boat.fallbackSpeedKn) });
    } catch (e) {
      fail(res, e);
    }
  });

  // Where the boat is and the route it follows; read from Signal K each time, never stored.
  router.access("readonly").get("/here", (_req: Request, res: Response) => {
    reads
      .here()
      .then((h) => res.json(h))
      .catch((e: unknown) => {
        fail(res, e);
      });
  });

  router.access("readwrite").post("/assessments/:id/chart", (req: Request, res: Response) => {
    const departure: unknown = (req.body as { departure?: unknown } | undefined)?.departure;
    if (typeof departure !== "string" || departure === "") {
      fail(res, serviceError(400, "departure is required: the ISO 8601 time of the departure to draw"));
      return;
    }
    service
      .showOnChart(req.params.id ?? "", departure)
      .then(() => res.status(204).end())
      .catch((e: unknown) => {
        fail(res, e);
      });
  });

  router.access("readwrite").delete("/chart/:routeId", (req: Request, res: Response) => {
    service
      .clearChart(req.params.routeId ?? "")
      .then(() => res.status(204).end())
      .catch((e: unknown) => {
        fail(res, e);
      });
  });
}
