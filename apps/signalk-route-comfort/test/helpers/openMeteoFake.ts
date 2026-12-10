/** A fake fetch serving the recorded Open-Meteo fixtures (test/fixtures/open-meteo). */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { LatLon } from "@route-comfort/kernel";

export type Json = Record<string, unknown> & { hourly: Record<string, (number | null)[]> };
export const fixture = (name: string): Json =>
  JSON.parse(readFileSync(join(__dirname, `../fixtures/open-meteo/${name}.json`), "utf8")) as Json;

export const OFFSHORE: LatLon = { lat: 48.4, lon: -126.5 };
export const PUGET: LatLon = { lat: 47.9, lon: -122.5 };
export const STRAIT: LatLon = { lat: 48.25, lon: -123.5 };
/** The fixtures were recorded 2026-12-03 and start at 00:00Z; they hold 72 hourly values. */
export const T0 = 1796256000 * 1000;
export const HOUR = 3600_000;
const DAY = 24 * HOUR;

export interface Fake {
  fetch: typeof fetch;
  urls: string[];
  /** Model metadata served for meta.json, by model name; tests may change it between prepares. */
  meta: Record<string, Json>;
}

export type FixtureName = "offshore" | "puget" | "strait";
const NEAR: Record<FixtureName, LatLon> = { offshore: OFFSHORE, puget: PUGET, strait: STRAIT };

export interface FakeOptions {
  marine?: Partial<Record<FixtureName, Json>>;
  wind?: Partial<Record<FixtureName, Json>>;
  /** The ECMWF WAM fallback response; defaults to the recorded Port Angeles one for every point. */
  ecmwf?: Json;
  /** Fail every request with this HTTP status. */
  status?: number;
  /** Fail only requests whose URL contains the key, with the given status. */
  failWhere?: Record<string, number>;
  /** Answer requests whose URL contains the key with this raw body. */
  rawWhere?: Record<string, string>;
  /**
   * Honour forecast_days like the real API: hours run from 00:00Z of now()'s day for forecast_days × 24 h.
   * Values repeat the fixture's 72 hours. Without it, the fixtures are served as recorded.
   */
  now?: () => number;
}

/** Rebase a fixture onto the real API's time window: start of now()'s UTC day, `days` × 24 hours. */
function windowed(body: Json, nowMs: number, days: number): Json {
  const start = Math.floor(nowMs / DAY) * DAY;
  const n = days * 24;
  const hourly: Json["hourly"] = {};
  for (const [k, v] of Object.entries(body.hourly)) {
    hourly[k] =
      k === "time"
        ? Array.from({ length: n }, (_, i) => (start + i * HOUR) / 1000)
        : Array.from({ length: n }, (_, i) => v[i % v.length] ?? null);
  }
  return { ...body, hourly };
}

/**
 * Serves recorded fixtures: each requested coordinate gets the nearest recorded point's data, so any
 * route in the region can be assessed. Overrides replace a point's marine or wind fixture.
 */
export function fakeFetch(opts: FakeOptions = {}): Fake {
  const marine: Record<FixtureName, Json> = {
    offshore: fixture("marine-offshore"),
    puget: fixture("marine-puget"),
    strait: fixture("marine-strait"),
    ...opts.marine,
  };
  const wind: Record<FixtureName, Json> = {
    offshore: fixture("wind-offshore"),
    puget: fixture("wind-puget"),
    strait: fixture("wind-strait"),
    ...opts.wind,
  };
  const ecmwf = opts.ecmwf ?? fixture("marine-ecmwf-port-angeles");
  const meta: Record<string, Json> = {
    meteofrance_wave: fixture("meta-meteofrance_wave"),
    ncep_gfs013: fixture("meta-ncep_gfs013"),
    ecmwf_wam025: fixture("meta-ecmwf_wam025"),
  };
  const urls: string[] = [];
  const impl = (input: string | URL | Request): Promise<Response> => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    urls.push(url.href);
    const reply = (body: unknown, status = 200): Promise<Response> => Promise.resolve(new Response(JSON.stringify(body), { status }));
    if (opts.status !== undefined) return reply({ error: true, reason: "nope" }, opts.status);
    for (const [key, status] of Object.entries(opts.failWhere ?? {})) {
      if (url.href.includes(key)) return reply({ error: true, reason: "nope" }, status);
    }
    for (const [key, raw] of Object.entries(opts.rawWhere ?? {})) {
      if (url.href.includes(key)) return Promise.resolve(new Response(raw, { status: 200 }));
    }
    const m = /^\/data\/([^/]+)\/static\/meta\.json$/.exec(url.pathname);
    if (m) {
      const body = meta[m[1] ?? ""];
      return body === undefined ? reply({ error: true, reason: "Not Found" }, 404) : reply(body);
    }
    const isEcmwf = url.searchParams.get("models") === "ecmwf_wam025";
    const table = url.pathname === "/v1/marine" ? marine : wind;
    const lats = (url.searchParams.get("latitude") ?? "").split(",").map(Number);
    const lons = (url.searchParams.get("longitude") ?? "").split(",").map(Number);
    const days = Number(url.searchParams.get("forecast_days") ?? "3");
    const bodies = lats.map((lat, i) => {
      const body = isEcmwf ? ecmwf : table[nearestFixture({ lat, lon: lons[i] ?? NaN })];
      return opts.now === undefined ? body : windowed(body, opts.now(), days);
    });
    return reply(bodies.length === 1 ? bodies[0] : bodies);
  };
  return { fetch: impl, urls, meta };
}

export function nearestFixture(p: LatLon): FixtureName {
  const names = Object.keys(NEAR) as FixtureName[];
  const dist = (n: FixtureName): number => Math.hypot(NEAR[n].lat - p.lat, NEAR[n].lon - p.lon);
  return names.reduce((best, n) => (dist(n) < dist(best) ? n : best));
}
