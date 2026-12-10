import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import type { Here } from "../../src/plugin/here";
import { knToMps } from "@route-comfort/kernel";
import { registerRoutes } from "../../src/plugin/router";
import { serviceError, type AssessmentService } from "../../src/plugin/service";
import { createStore } from "../../src/plugin/store";
import { DEFAULT_SETTINGS, withDefaults, type PluginSettings } from "../../src/plugin/settings";
import { assessment, departureOf, NOON_MS } from "../helpers/assessment";
import { segment } from "../helpers/reports";
import { pluginRouter } from "../helpers/pluginRouter";

function setup(
  settings: PluginSettings = DEFAULT_SETTINGS,
  here: () => Promise<Here> = () => Promise.resolve({ position: null, activeRoute: null }),
) {
  const chart: string[] = [];
  const store = createStore(mkdtempSync(join(tmpdir(), "route-comfort-")));
  const service: AssessmentService = {
    async assess(req) {
      if (req.routeId === "nowhere") throw serviceError(404, 'No route "nowhere"');
      if (req.routeId === "boom") throw new Error("kaboom");
      const a = assessment({ routeId: req.routeId ?? "active" });
      await store.save(a);
      return a;
    },
    survey(req) {
      return Promise.resolve({
        forecast: { provider: "Open-Meteo", models: [], runs: [], runTime: null, fetchedAt: "2026-12-03T00:00:00.000Z" },
        advisory: "Advisory only.",
        warnings: [],
        cells: req.routeIds.map((routeId) => ({ routeId, routeName: null, departure: "2026-12-03T00:00:00.000Z", error: "stub" })),
      });
    },
    showOnChart(id, departure) {
      if (id === "off") return Promise.reject(serviceError(400, "Drawing on the chart is turned off in the plugin settings"));
      if (id === "unknown") return Promise.reject(serviceError(404, 'No assessment "unknown"'));
      chart.push(`show ${id} ${departure}`);
      return Promise.resolve();
    },
    clearChart(routeId) {
      chart.push(`clear ${routeId}`);
      return Promise.resolve();
    },
  };
  const levels: string[] = [];
  const router = pluginRouter(levels);
  registerRoutes(router, service, store, { settings: () => settings, here });
  const app = express();
  app.use(express.json());
  app.use(router);
  return { app, store, levels, chart };
}

describe("registerRoutes", () => {
  it("GET /here answers what the boat reports", async () => {
    const here: Here = {
      position: { lat: 47.7, lon: -122.4 },
      activeRoute: { routeId: "r1", name: "Run", reverse: true, nextPoint: { lat: 48, lon: -123 } },
    };
    const { app, levels } = setup(DEFAULT_SETTINGS, () => Promise.resolve(here));
    const res = await request(app).get("/here");
    expect(res.status).toBe(200);
    expect(res.body).toEqual(here);
    expect(levels).toContain("GET /here readonly");
  });

  it("POST /assess returns the new assessment and its id", async () => {
    const { app } = setup();
    const res = await request(app).post("/assess").send({ routeId: "route-a" });
    expect(res.status).toBe(200);
    const body = res.body as { assessmentId: string; assessment: { id: string } };
    expect(body.assessmentId).toBe(body.assessment.id);
  });

  it("POST /assess passes the service status and message through", async () => {
    const res = await request(setup().app).post("/assess").send({ routeId: "nowhere" });
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: 'No route "nowhere"' });
  });

  it("POST /assess 400s a body that is not an object", async () => {
    const res = await request(setup().app).post("/assess").set("Content-Type", "application/json").send("[1]");
    expect(res.status).toBe(400);
  });

  it("POST /assess 500s an unexpected failure without leaking a stack", async () => {
    const res = await request(setup().app).post("/assess").send({ routeId: "boom" });
    expect(res.status).toBe(500);
    expect(res.body).toEqual({ error: "kaboom" });
  });

  it("POST /survey answers the service's survey, at readwrite", async () => {
    const { app, levels } = setup();
    const res = await request(app)
      .post("/survey")
      .send({ routeIds: ["a", "b"], from: "here" });
    expect(res.status).toBe(200);
    expect((res.body as { cells: { routeId: string }[] }).cells.map((c) => c.routeId)).toEqual(["a", "b"]);
    expect(levels).toContain("POST /survey readwrite");
  });

  it("POST /survey 400s a body that is not an object", async () => {
    const res = await request(setup().app).post("/survey").set("Content-Type", "application/json").send("[1]");
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: "Request body must be a JSON object" });
  });

  it("GET /assessments/:id returns one or 404s", async () => {
    const { app, store } = setup();
    const a = assessment();
    await store.save(a);
    expect((await request(app).get(`/assessments/${a.id}`)).body).toEqual(a);
    expect((await request(app).get(`/assessments/${randomUUID()}`)).status).toBe(404);
    expect((await request(app).get("/assessments/..%2Fetc")).status).toBe(404);
  });

  it("GET /assessments?routeId= lists only that route, newest first, as summaries", async () => {
    const { app, store } = setup();
    const a = assessment({ routeId: "x", departures: [departureOf(NOON_MS, [segment(0)])] }, 1);
    const b = assessment({ routeId: "y" }, 2);
    const c = assessment({ routeId: "x" }, 3);
    for (const s of [a, b, c]) await store.save(s);
    const res = await request(app).get("/assessments").query({ routeId: "x" });
    const body = res.body as { id: string; departures?: unknown; ranking?: unknown }[];
    expect(body.map((s) => s.id)).toEqual([c.id, a.id]);
    expect(body[0]).toMatchObject({ id: c.id, routeId: "x", routeName: c.routeName, createdAt: c.createdAt });
    expect(body[0]).not.toHaveProperty("ranking");
    expect(body[1]?.departures).toEqual([
      { departure: new Date(NOON_MS).toISOString(), headline: a.departures[0]?.summary.headline, hazards: 0 },
    ]);
    expect(body[0]?.departures).toEqual([]);
    expect(((await request(app).get("/assessments")).body as unknown[]).length).toBe(3);
  });

  it("GET /capabilities says whether the chart may be drawn on, from the settings", async () => {
    expect((await request(setup().app).get("/capabilities")).body).toEqual({ chartDrawing: false, fallbackSpeedMps: knToMps(5) });
    const on = withDefaults({ writeFreeboard: true });
    expect((await request(setup(on).app).get("/capabilities")).body).toEqual({ chartDrawing: true, fallbackSpeedMps: knToMps(5) });
  });

  it("POST /assessments/:id/chart draws a departure and answers 204", async () => {
    const { app, chart } = setup();
    const res = await request(app).post("/assessments/abc/chart").send({ departure: "2026-12-03T06:00:00.000Z" });
    expect(res.status).toBe(204);
    expect(chart).toEqual(["show abc 2026-12-03T06:00:00.000Z"]);
  });

  it("POST /assessments/:id/chart passes the service status through, and 400s a body without a departure", async () => {
    const { app, chart } = setup();
    const off = await request(app).post("/assessments/off/chart").send({ departure: "x" });
    expect(off.status).toBe(400);
    expect(off.body).toEqual({ error: "Drawing on the chart is turned off in the plugin settings" });
    expect((await request(app).post("/assessments/unknown/chart").send({ departure: "x" })).status).toBe(404);
    expect((await request(app).post("/assessments/abc/chart").send({})).status).toBe(400);
    expect((await request(app).post("/assessments/abc/chart").send({ departure: 5 })).status).toBe(400);
    expect(chart).toEqual([]);
  });

  it("DELETE /chart/:routeId clears the route and answers 204", async () => {
    const { app, chart } = setup();
    expect((await request(app).delete("/chart/route-a")).status).toBe(204);
    expect(chart).toEqual(["clear route-a"]);
  });

  it("lets crew assess, read and draw, not just admins", () => {
    const { levels } = setup();
    expect(levels).toEqual([
      "POST /assess readwrite",
      "POST /survey readwrite",
      "GET /assessments/:id readonly",
      "GET /assessments readonly",
      "GET /capabilities readonly",
      "GET /here readonly",
      "POST /assessments/:id/chart readwrite",
      "DELETE /chart/:routeId readwrite",
    ]);
  });
});
