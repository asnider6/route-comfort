/**
 * The recorded run (Neah Bay to Newport, 2026-12-03): raw forecast values per segment per departure.
 * The fixture holds one time per segment per departure, so the lookup ignores time.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { ConditionsLookup, LatLon, WaveSystem } from "@route-comfort/kernel";

interface FixtureSegment {
  readonly start: LatLon;
  readonly end: LatLon;
  readonly mid: LatLon;
  readonly twsMps: number | null;
  readonly twdRad: number | null;
  readonly gustMps: number | null;
  readonly waves: readonly WaveSystem[] | null;
}

interface FixtureRun {
  readonly routeName: string;
  readonly departures: readonly { readonly departure: string; readonly segments: readonly FixtureSegment[] }[];
}

export interface RunFixture {
  readonly routePoints: readonly LatLon[];
  readonly departuresMs: readonly number[];
  readonly lookupFor: (departureIndex: number) => ConditionsLookup;
}

const run: FixtureRun = JSON.parse(
  readFileSync(join(__dirname, "../fixtures/runs/2026-12-03-neah-bay-newport.json"), "utf8"),
) as FixtureRun;

const distanceSq = (a: LatLon, b: LatLon): number => (a.lat - b.lat) ** 2 + (a.lon - b.lon) ** 2;

export function loadRunFixture(): RunFixture {
  const first = run.departures[0]?.segments ?? [];
  const last = first[first.length - 1];
  return {
    routePoints: [...first.map((s) => s.start), ...(last === undefined ? [] : [last.end])],
    departuresMs: run.departures.map((d) => Date.parse(d.departure)),
    lookupFor: (departureIndex) => {
      const segments = run.departures[departureIndex]?.segments ?? [];
      return (pos) => {
        const nearest = segments.reduce<FixtureSegment | undefined>(
          (best, s) => (best === undefined || distanceSq(s.mid, pos) < distanceSq(best.mid, pos) ? s : best),
          undefined,
        );
        return nearest === undefined
          ? undefined
          : {
              twsMps: nearest.twsMps,
              twdRad: nearest.twdRad,
              gustMps: nearest.gustMps,
              combinedHsM: null,
              waves: nearest.waves === null ? null : [...nearest.waves],
            };
      };
    },
  };
}
