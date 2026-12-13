import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { LatLon } from "@route-comfort/kernel";

interface RouteFixture {
  name: string;
  feature: { geometry: { coordinates: [number, number][] } };
}

const FIXTURES = join(__dirname, "../fixtures");

type FixtureRouteName = "puget-sound" | "offshore-newport";

/** A fixture route as the Signal K route resource it was recorded as. */
export function fixtureRouteResource(file: FixtureRouteName): Record<string, unknown> {
  return JSON.parse(readFileSync(join(FIXTURES, `routes/${file}.json`), "utf8")) as Record<string, unknown>;
}

/** Loads a fixture route (a Signal K route resource) as LatLon waypoints. */
export function loadFixtureRoute(file: FixtureRouteName): LatLon[] {
  const raw = fixtureRouteResource(file) as unknown as RouteFixture;
  return raw.feature.geometry.coordinates.map(([lon, lat]) => ({ lat, lon }));
}

/** The text of the fixture polar (`test.csv`). */
export function fixturePolarText(): string {
  return readFileSync(join(FIXTURES, "polars/test.csv"), "utf8");
}

export { tableSpeedModel } from "./tablePolar";
