import { describe, expect, it } from "vitest";
import { radToDeg } from "@route-comfort/kernel";
import { cellKey, createOpenMeteoSource, lastIndexAtOrBefore, marineForecastEndMs } from "../../src/sources/openMeteo";
import { fakeFetch, fixture, HOUR, OFFSHORE, PUGET, STRAIT, T0, type Fake } from "../helpers/openMeteoFake";

const WINDOW = { startMs: T0, endMs: T0 + 48 * HOUR };

function source(fake: Fake, now = (): number => T0) {
  return createOpenMeteoSource({ fetch: fake.fetch, now, cacheMinutes: 60 });
}

const deg = (rad: number | null | undefined): number => radToDeg(rad ?? NaN);

describe("cellKey", () => {
  it("rounds to a 0.25° cell", () => {
    expect(cellKey({ lat: 48.4, lon: -126.5 })).toBe(cellKey({ lat: 48.45, lon: -126.6 }));
    expect(cellKey({ lat: 48.4, lon: -126.5 })).not.toBe(cellKey({ lat: 48.3, lon: -126.5 }));
  });
});

describe("lastIndexAtOrBefore", () => {
  const times = [10, 20, 30, 40];
  it("is -1 before the first time", () => {
    expect(lastIndexAtOrBefore(times, 9)).toBe(-1);
  });
  it("finds a time it lands on exactly", () => {
    expect(lastIndexAtOrBefore(times, 10)).toBe(0);
    expect(lastIndexAtOrBefore(times, 30)).toBe(2);
  });
  it("finds the earlier of two times it falls between", () => {
    expect(lastIndexAtOrBefore(times, 25)).toBe(1);
  });
  it("finds the last time, on it and after it", () => {
    expect(lastIndexAtOrBefore(times, 40)).toBe(3);
    expect(lastIndexAtOrBefore(times, 99)).toBe(3);
  });
  it("is -1 for no times", () => {
    expect(lastIndexAtOrBefore([], 5)).toBe(-1);
  });
});

describe("createOpenMeteoSource: conversion", () => {
  it("returns SI wind and wave systems for the offshore point", async () => {
    const grid = await source(fakeFetch()).prepare([OFFSHORE], WINDOW);
    const c = grid.lookup(OFFSHORE, T0);
    expect(c?.twsMps).toBeCloseTo(10.61, 9);
    expect(deg(c?.twdRad)).toBeCloseTo(186, 9);
    expect(c?.gustMps).toBeCloseTo(14, 9);
    expect(c?.combinedHsM).toBeCloseTo(2.88, 9);
    expect(c?.waves?.map((w) => [w.kind, w.heightM, w.periodS, Math.round(radToDeg(w.fromRad))])).toEqual([
      ["windSea", 1.38, 4.55, 194],
      ["primarySwell", 2.36, 8.8, 274],
      ["secondarySwell", 0.66, 5.45, 145],
    ]);
    for (const w of c?.waves ?? []) {
      expect(w.fromRad).toBeGreaterThanOrEqual(0);
      expect(w.fromRad).toBeLessThan(2 * Math.PI);
    }
  });

  it("interpolates halfway between forecast hours", async () => {
    const raw = fixture("wind-offshore").hourly;
    const grid = await source(fakeFetch()).prepare([OFFSHORE], WINDOW);
    const c = grid.lookup(OFFSHORE, T0 + HOUR / 2);
    expect(c?.twsMps).toBeCloseTo(((raw.wind_speed_10m?.[0] ?? NaN) + (raw.wind_speed_10m?.[1] ?? NaN)) / 2, 9);
  });

  it("interpolates a direction across north through 0°, not 180°", async () => {
    const w = fixture("wind-offshore");
    const dirs = w.hourly.wind_direction_10m ?? [];
    dirs[0] = 350;
    dirs[1] = 10;
    const grid = await source(fakeFetch({ wind: { offshore: w } })).prepare([OFFSHORE], WINDOW);
    const d = deg(grid.lookup(OFFSHORE, T0 + HOUR / 2)?.twdRad);
    expect(Math.min(d, 360 - d)).toBeLessThan(1e-6);
  });

  it("returns undefined before the first and after the last forecast hour", async () => {
    const grid = await source(fakeFetch()).prepare([OFFSHORE], WINDOW);
    expect(grid.lookup(OFFSHORE, T0 - 1)).toBeUndefined();
    expect(grid.lookup(OFFSHORE, T0 + 71 * HOUR + 1)).toBeUndefined();
    expect(grid.lookup(OFFSHORE, T0 + 71 * HOUR)).toBeDefined();
  });

  it("returns undefined for a point that was not prepared", async () => {
    const grid = await source(fakeFetch()).prepare([OFFSHORE], WINDOW);
    expect(grid.lookup(PUGET, T0)).toBeUndefined();
  });
});

describe("createOpenMeteoSource: near-shore data", () => {
  it("Puget Sound mid-channel returns small real waves, not null, and drops zero-period systems", async () => {
    const raw = fixture("marine-puget").hourly;
    const zeroHour = (raw.wind_wave_period ?? []).findIndex((p) => p === 0);
    expect(zeroHour).toBeGreaterThanOrEqual(0);
    const grid = await source(fakeFetch()).prepare([PUGET], WINDOW);
    const c = grid.lookup(PUGET, T0 + zeroHour * HOUR);
    expect(c?.waves).not.toBeNull();
    expect(c?.waves?.some((w) => w.kind === "windSea")).toBe(false);
  });

  it("gives waves: null when every marine variable is null (nearest-cell near shore)", async () => {
    const grid = await source(
      fakeFetch({ marine: { puget: fixture("marine-port-angeles-nearest") }, failWhere: { ecmwf_wam025: 500 } }),
    ).prepare([PUGET], WINDOW);
    const c = grid.lookup(PUGET, T0);
    expect(c?.waves).toBeNull();
    expect(c?.combinedHsM).toBeNull();
    expect(c?.twsMps).not.toBeNull();
  });

  it("treats an hour with no wind and no waves as no forecast", async () => {
    const w = fixture("wind-puget");
    w.hourly.wind_speed_10m = (w.hourly.wind_speed_10m ?? []).map(() => null);
    const grid = await source(
      fakeFetch({
        marine: { puget: fixture("marine-port-angeles-nearest") },
        wind: { puget: w },
        failWhere: { ecmwf_wam025: 500 },
      }),
    ).prepare([PUGET], WINDOW);
    expect(grid.lookup(PUGET, T0)).toBeUndefined();
  });
});

describe("createOpenMeteoSource: requests", () => {
  it("fetches one cell once for three points in it, with UTC, m/s and the pinned models", async () => {
    const fake = fakeFetch();
    await source(fake).prepare([OFFSHORE, { lat: 48.45, lon: -126.55 }, { lat: 48.42, lon: -126.45 }], WINDOW);
    const data = fake.urls.filter((u) => !u.includes("meta.json"));
    expect(data).toHaveLength(2);
    const marine = new URL(data.find((u) => u.includes("/v1/marine")) ?? "");
    const wind = new URL(data.find((u) => u.includes("/v1/forecast")) ?? "");
    for (const u of [marine, wind]) {
      expect(u.searchParams.get("timezone")).toBe("GMT");
      expect(u.searchParams.get("timeformat")).toBe("unixtime");
      expect(u.searchParams.get("latitude")?.split(",")).toHaveLength(1);
    }
    expect(wind.searchParams.get("wind_speed_unit")).toBe("ms");
    expect(wind.searchParams.get("models")).toBe("gfs_seamless");
    expect(marine.searchParams.get("models")).toBe("meteofrance_wave");
    expect(marine.searchParams.get("cell_selection")).toBe("sea");
  });

  it("batches several cells into one request per API", async () => {
    const fake = fakeFetch();
    const grid = await source(fake).prepare([PUGET, STRAIT, OFFSHORE], WINDOW);
    const data = fake.urls.filter((u) => !u.includes("meta.json"));
    expect(data).toHaveLength(2);
    expect(grid.lookup(STRAIT, T0)?.twsMps).toBeCloseTo(fixture("wind-strait").hourly.wind_speed_10m?.[0] ?? NaN, 9);
    expect(grid.lookup(OFFSHORE, T0)?.twsMps).toBeCloseTo(10.61, 9);
  });

  it("asks for enough forecast days to cover the window, up to the marine limit for both", async () => {
    const fake = fakeFetch();
    await source(fake).prepare([OFFSHORE], { startMs: T0, endMs: T0 + 30 * 24 * HOUR });
    const days = (path: string): string | null => new URL(fake.urls.find((u) => u.includes(path)) ?? "").searchParams.get("forecast_days");
    expect(days("/v1/marine")).toBe("8");
    // Wind past the marine horizon can't be used, so it isn't fetched.
    expect(days("/v1/forecast")).toBe("8");
  });

  it("rejects with an error naming Open-Meteo and the HTTP status", async () => {
    await expect(source(fakeFetch({ status: 429 })).prepare([OFFSHORE], WINDOW)).rejects.toThrow(/Open-Meteo.*429/);
    await expect(source(fakeFetch({ status: 500 })).prepare([OFFSHORE], WINDOW)).rejects.toThrow(/Open-Meteo.*500/);
  });
});

describe("createOpenMeteoSource: cache", () => {
  it("serves a second prepare within cacheMinutes from the cache, and refetches after", async () => {
    const fake = fakeFetch();
    let now = T0;
    const src = source(fake, () => now);
    await src.prepare([OFFSHORE], WINDOW);
    const first = fake.urls.length;
    await src.prepare([OFFSHORE], WINDOW);
    expect(fake.urls.length).toBe(first);
    now += 61 * 60_000;
    await src.prepare([OFFSHORE], WINDOW);
    expect(fake.urls.length).toBeGreaterThan(first);
  });

  it("fetches only the cells it has not cached", async () => {
    const fake = fakeFetch();
    const src = source(fake);
    await src.prepare([OFFSHORE], WINDOW);
    fake.urls.length = 0;
    await src.prepare([OFFSHORE, PUGET], WINDOW);
    const marine = new URL(fake.urls.find((u) => u.includes("/v1/marine")) ?? "");
    expect(marine.searchParams.get("latitude")?.split(",")).toHaveLength(1);
  });
});

describe("createOpenMeteoSource: meta", () => {
  it("names the models and the run times", async () => {
    const grid = await source(fakeFetch()).prepare([OFFSHORE], WINDOW);
    expect(grid.meta.provider).toBe("Open-Meteo");
    expect(grid.meta.models).toEqual(["meteofrance_wave", "gfs_seamless"]);
    expect(grid.meta.runs).toEqual([
      { model: "meteofrance_wave", runTime: new Date(1796256000 * 1000).toISOString(), approximate: false },
      { model: "gfs_seamless", runTime: new Date(1796299200 * 1000).toISOString(), approximate: true },
    ]);
    // The older of the two runs: the assessment is only as fresh as its stalest input.
    expect(grid.meta.runTime).toBe(new Date(1796256000 * 1000).toISOString());
    expect(grid.meta.fetchedAt).toBe(new Date(T0).toISOString());
  });

  it("reports an unknown run time rather than failing when the metadata is unavailable", async () => {
    const fake = fakeFetch();
    const failingMeta = ((input: string | URL | Request) =>
      String(input instanceof Request ? input.url : input).includes("meta.json")
        ? Promise.resolve(new Response("{}", { status: 404 }))
        : fake.fetch(input)) as typeof fetch;
    const grid = await createOpenMeteoSource({ fetch: failingMeta, now: () => T0, cacheMinutes: 60 }).prepare([OFFSHORE], WINDOW);
    expect(grid.meta.runTime).toBeNull();
    expect(grid.meta.runs.map((r) => r.runTime)).toEqual([null, null]);
  });
});

describe("createOpenMeteoSource: edge cases", () => {
  const DAY = 24 * HOUR;

  it("covers the last hour of a window that ends between 23:00 and midnight UTC", async () => {
    const now = (): number => T0;
    const grid = await createOpenMeteoSource({ fetch: fakeFetch({ now }).fetch, now, cacheMinutes: 60 }).prepare([OFFSHORE], {
      startMs: T0,
      endMs: T0 + 71.5 * HOUR,
    });
    expect(grid.lookup(OFFSHORE, T0 + 71.5 * HOUR)).toBeDefined();
  });

  it("refetches a cached cell after midnight UTC when it no longer reaches the window end", async () => {
    let t = T0 + 23.5 * HOUR;
    const now = (): number => t;
    const fake = fakeFetch({ now });
    const src = createOpenMeteoSource({ fetch: fake.fetch, now, cacheMinutes: 60 });
    await src.prepare([OFFSHORE], { startMs: t, endMs: t + 12 * HOUR });
    t = T0 + DAY + 0.25 * HOUR;
    const grid = await src.prepare([OFFSHORE], { startMs: t, endMs: t + 36 * HOUR });
    expect(grid.lookup(OFFSHORE, T0 + 2 * DAY + 0.5 * HOUR)).toBeDefined();
  });

  it("still answers lookups when cacheMinutes is 0", async () => {
    const grid = await createOpenMeteoSource({ fetch: fakeFetch().fetch, now: () => T0, cacheMinutes: 0 }).prepare([OFFSHORE], WINDOW);
    expect(grid.lookup(OFFSHORE, T0)?.twsMps).toBeCloseTo(10.61, 9);
  });

  it("asks for sea cells for wind too, so inshore wind is not read over land", async () => {
    const fake = fakeFetch();
    await source(fake).prepare([PUGET], WINDOW);
    const wind = new URL(fake.urls.find((u) => u.includes("/v1/forecast")) ?? "");
    expect(wind.searchParams.get("cell_selection")).toBe("sea");
  });

  it("requests at a route point inside the cell, not the cell centre, which can be on land", async () => {
    const fake = fakeFetch();
    // Port Angeles harbor's 0.25° cell centre is (48.00, −123.50), 1239 m up in the Olympics.
    const harbor = { lat: 48.125, lon: -123.43 };
    await source(fake).prepare([harbor], WINDOW);
    const marine = new URL(fake.urls.find((u) => u.includes("/v1/marine")) ?? "");
    expect(marine.searchParams.get("latitude")).toBe("48.13");
    expect(marine.searchParams.get("longitude")).toBe("-123.43");
  });

  it("names the API when a 200 response is not valid JSON", async () => {
    const fake = fakeFetch({ rawWhere: { "/v1/marine": "<html>oops" } });
    await expect(source(fake).prepare([OFFSHORE], WINDOW)).rejects.toThrow(/Open-Meteo marine.*invalid JSON/);
  });

  it("labels cached data with the run it was fetched from, not a newer one", async () => {
    const fake = fakeFetch();
    const src = source(fake);
    const first = await src.prepare([OFFSHORE], WINDOW);
    const newer = fake.meta.meteofrance_wave;
    if (newer !== undefined) newer.last_run_initialisation_time = 1796299200;
    const second = await src.prepare([OFFSHORE], WINDOW);
    expect(second.meta.runs[0]?.runTime).toBe(first.meta.runs[0]?.runTime);
  });
});

describe("createOpenMeteoSource: ECMWF fallback", () => {
  const nullMarine = { puget: fixture("marine-port-angeles-nearest") };

  it("fills the combined height from ECMWF WAM where MeteoFrance has no wave data, and names it", async () => {
    const fake = fakeFetch({ marine: nullMarine });
    const grid = await source(fake).prepare([PUGET], WINDOW);
    const c = grid.lookup(PUGET, T0);
    expect(c?.waves).toBeNull();
    expect(c?.combinedHsM).toBeCloseTo(fixture("marine-ecmwf-port-angeles").hourly.wave_height?.[0] ?? NaN, 9);
    expect(c?.combinedHsSource).toBe("ECMWF WAM");
    const ecmwf = new URL(fake.urls.find((u) => u.includes("models=ecmwf_wam025")) ?? "");
    expect(ecmwf.searchParams.get("hourly")).toBe("wave_height");
    expect(ecmwf.searchParams.get("cell_selection")).toBe("sea");
    expect(grid.meta.models).toContain("ecmwf_wam025");
    expect(grid.meta.runs.find((r) => r.model === "ecmwf_wam025")?.runTime).not.toBeNull();
  });

  it("never asks ECMWF where MeteoFrance has data", async () => {
    const fake = fakeFetch();
    const grid = await source(fake).prepare([PUGET, OFFSHORE], WINDOW);
    expect(fake.urls.some((u) => u.includes("ecmwf_wam025"))).toBe(false);
    expect(grid.meta.models).toEqual(["meteofrance_wave", "gfs_seamless"]);
    expect(grid.lookup(OFFSHORE, T0)?.combinedHsSource).toBeUndefined();
  });

  it("keeps the entries filled before one that cannot be read", async () => {
    const other = { lat: 47.9, lon: -122 };
    const fake = fakeFetch({ marine: nullMarine });
    const inner = fake.fetch;
    // The second location's ECMWF entry has no hourly data.
    const fetchWithBadSecond = (async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
      const res = await inner(input, init);
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (!url.includes("models=ecmwf_wam025")) return res;
      const body = (await res.json()) as unknown[];
      return new Response(JSON.stringify([body[0], {}]), { status: 200 });
    }) as typeof fetch;
    const grid = await createOpenMeteoSource({ fetch: fetchWithBadSecond, now: () => T0, cacheMinutes: 60 }).prepare(
      [PUGET, other],
      WINDOW,
    );
    expect(grid.lookup(PUGET, T0)?.combinedHsSource).toBe("ECMWF WAM");
    expect(grid.lookup(other, T0)?.combinedHsM).toBeNull();
  });

  it("keeps the plain no-wave-data result when the fallback request fails", async () => {
    const fake = fakeFetch({ marine: nullMarine, failWhere: { ecmwf_wam025: 500 } });
    const grid = await source(fake).prepare([PUGET], WINDOW);
    const c = grid.lookup(PUGET, T0);
    expect(c?.waves).toBeNull();
    expect(c?.combinedHsM).toBeNull();
    expect(grid.meta.models).toEqual(["meteofrance_wave", "gfs_seamless"]);
  });
});

describe("createOpenMeteoSource: a stalled connection", () => {
  it("gives up on a request that never answers, so one stall cannot hold the assessment lock for minutes", async () => {
    // Like real fetch on a link that stalls: no answer, but it honours its abort signal.
    const stalled = ((_url: string | URL | Request, init?: RequestInit): Promise<Response> =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          reject(new Error("aborted"));
        });
      })) as typeof fetch;
    const src = createOpenMeteoSource({ fetch: stalled, now: () => T0, cacheMinutes: 60, timeoutMs: 30 });
    await expect(src.prepare([OFFSHORE], WINDOW)).rejects.toThrow(/request failed: no answer within 0\.03 s/);
  });
});

describe("marineForecastEndMs", () => {
  it("is 23:00 UTC on the eighth day", () => {
    expect(marineForecastEndMs(Date.parse("2026-12-08T15:20:00Z"))).toBe(Date.parse("2026-12-15T23:00:00Z"));
  });
});
