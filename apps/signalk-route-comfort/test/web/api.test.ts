import { describe, expect, it } from "vitest";
import { createApi } from "../../web/api";
import { assessment } from "../helpers/assessment";

interface Call {
  url: string;
  init: RequestInit | undefined;
}

function fakeFetch(status: number, body: unknown): { fetch: typeof fetch; calls: Call[] } {
  const calls: Call[] = [];
  const fetchFn = (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    calls.push({ url: input instanceof Request ? input.url : input.toString(), init });
    return Promise.resolve(
      new Response(status === 204 ? null : JSON.stringify(body), { status, headers: { "content-type": "application/json" } }),
    );
  };
  return { fetch: fetchFn, calls };
}

describe("createApi", () => {
  it("lists Signal K routes by name, falling back to the id for an unnamed one", async () => {
    const { fetch, calls } = fakeFetch(200, {
      zz: { feature: {} },
      a: { name: "Shilshole to Neah Bay", feature: {} },
      b: { name: "Neah Bay to Newport", feature: {} },
    });
    await expect(createApi(fetch).listRoutes()).resolves.toEqual([
      { id: "b", name: "Neah Bay to Newport" },
      { id: "a", name: "Shilshole to Neah Bay" },
      { id: "zz", name: "zz" },
    ]);
    expect(calls[0]?.url).toBe("/signalk/v2/api/resources/routes");
  });

  it("measures a route along its points, and leaves the length out without geometry", async () => {
    const line = (coordinates: unknown) => ({ name: "r", feature: { geometry: { type: "LineString", coordinates } } });
    const { fetch } = fakeFetch(200, {
      a: line([
        [-122.4, 47.6],
        [-122.4, 47.7],
      ]),
      b: { name: "b", feature: {} },
      c: line([[-122.4, 47.6]]),
      d: line([
        [-122.4, "x"],
        [-122.4, 47.7],
      ]),
    });
    const routes = await createApi(fetch).listRoutes();
    const lengths = Object.fromEntries(routes.map((r) => [r.id, r.lengthM]));
    expect(lengths.a).toBeCloseTo(11_119.5, -1);
    expect(lengths.b).toBeUndefined();
    expect(lengths.c).toBeUndefined();
    expect(lengths.d).toBeUndefined();
    expect("lengthM" in (routes.find((r) => r.id === "b") ?? {})).toBe(false);
  });

  it("posts an assessment request as JSON and returns the assessment", async () => {
    const a = assessment();
    const { fetch, calls } = fakeFetch(200, { assessmentId: a.id, assessment: a });
    await expect(createApi(fetch).assess({ routeId: "r1", departures: ["2026-12-03T14:00:00.000Z"] })).resolves.toEqual(a);
    expect(calls[0]?.url).toBe("/plugins/signalk-route-comfort/assess");
    expect(calls[0]?.init?.method).toBe("POST");
    expect(JSON.parse(calls[0]?.init?.body as string)).toEqual({ routeId: "r1", departures: ["2026-12-03T14:00:00.000Z"] });
  });

  it("rejects with the plugin's own error message", async () => {
    const { fetch } = fakeFetch(400, { error: "Route r1 has fewer than two distinct points" });
    await expect(createApi(fetch).assess({ routeId: "r1" })).rejects.toThrow("Route r1 has fewer than two distinct points");
  });

  it("explains a refusal for want of sign-in rather than showing a bare status", async () => {
    const { fetch } = fakeFetch(401, {});
    await expect(createApi(fetch).assess({ routeId: "r1" })).rejects.toThrow(
      "Sign in to the Signal K server with read/write access to run an assessment.",
    );
  });

  it("falls back to the HTTP status when the server gives no message", async () => {
    const { fetch } = fakeFetch(502, {});
    await expect(createApi(fetch).getAssessment("x")).rejects.toThrow("The server answered 502");
  });

  it("reports an assessment in an older schema plainly, from either call", async () => {
    const older = { ...assessment(), schemaVersion: 1, summary: { score: 4 } };
    const fetched = fakeFetch(200, older);
    await expect(createApi(fetched.fetch).getAssessment("x")).rejects.toThrow("saved by an older version of the plugin");
    const ran = fakeFetch(200, { assessmentId: older.id, assessment: older });
    await expect(createApi(ran.fetch).assess({ routeId: "r1" })).rejects.toThrow("Run it again");
  });

  it("reads what the plugin can do", async () => {
    const { fetch, calls } = fakeFetch(200, { chartDrawing: true });
    await expect(createApi(fetch).capabilities()).resolves.toEqual({ chartDrawing: true, fallbackSpeedMps: null });
    expect(calls[0]?.url).toBe("/plugins/signalk-route-comfort/capabilities");
  });

  it("passes the fallback speed through when it is a number", async () => {
    await expect(createApi(fakeFetch(200, { chartDrawing: false, fallbackSpeedMps: 2.5 }).fetch).capabilities()).resolves.toEqual({
      chartDrawing: false,
      fallbackSpeedMps: 2.5,
    });
    await expect(createApi(fakeFetch(200, { fallbackSpeedMps: "fast" }).fetch).capabilities()).resolves.toMatchObject({
      fallbackSpeedMps: null,
    });
  });

  it("puts a departure on the chart by POSTing it to the assessment", async () => {
    const { fetch, calls } = fakeFetch(204, null);
    await createApi(fetch).showOnChart("a b", "2026-12-03T14:00:00.000Z");
    expect(calls[0]?.url).toBe("/plugins/signalk-route-comfort/assessments/a%20b/chart");
    expect(calls[0]?.init?.method).toBe("POST");
    expect(JSON.parse(calls[0]?.init?.body as string)).toEqual({ departure: "2026-12-03T14:00:00.000Z" });
  });

  it("clears the chart with a DELETE on the URL-encoded route id", async () => {
    const { fetch, calls } = fakeFetch(204, null);
    await createApi(fetch).clearChart("urn:mrn:signalk:uuid:1/2");
    expect(calls[0]?.url).toBe("/plugins/signalk-route-comfort/chart/urn%3Amrn%3Asignalk%3Auuid%3A1%2F2");
    expect(calls[0]?.init?.method).toBe("DELETE");
  });

  it("shows the plugin message when drawing is refused", async () => {
    const { fetch } = fakeFetch(400, { error: "Freeboard writing is off" });
    await expect(createApi(fetch).showOnChart("x", "y")).rejects.toThrow("Freeboard writing is off");
  });
});

describe("createApi from here", () => {
  it("assess sends from", async () => {
    const a = assessment();
    const { fetch, calls } = fakeFetch(200, { assessmentId: a.id, assessment: a });
    await createApi(fetch).assess({ from: "here" });
    expect(JSON.parse(calls[0]?.init?.body as string)).toEqual({ from: "here" });
  });

  it("here reads GET /here", async () => {
    const here = { position: null, activeRoute: null };
    const { fetch, calls } = fakeFetch(200, here);
    await expect(createApi(fetch).here()).resolves.toEqual(here);
    expect(calls[0]?.url).toBe("/plugins/signalk-route-comfort/here");
  });
});

describe("survey", () => {
  it("posts the request as JSON and returns the survey", async () => {
    const survey = { forecast: {}, advisory: "", warnings: [], cells: [] };
    const { fetch, calls } = fakeFetch(200, survey);
    await expect(createApi(fetch).survey({ routeIds: ["a", "b"], from: "here" })).resolves.toEqual(survey);
    expect(calls[0]?.url).toBe("/plugins/signalk-route-comfort/survey");
    expect(calls[0]?.init?.method).toBe("POST");
    expect(JSON.parse(calls[0]?.init?.body as string)).toEqual({ routeIds: ["a", "b"], from: "here" });
  });

  it("surfaces the server's reason for a 409", async () => {
    const { fetch } = fakeFetch(409, { error: "The boat has no position yet" });
    await expect(createApi(fetch).survey({ routeIds: ["a"], from: "here" })).rejects.toThrow("The boat has no position yet");
  });
});
