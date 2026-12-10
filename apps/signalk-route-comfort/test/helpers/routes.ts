import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { LatLon } from "@route-comfort/kernel";

interface RouteFixture {
  name: string;
  feature: { geometry: { coordinates: [number, number][] } };
}

/** Loads a fixture route (a Signal K route resource) as LatLon waypoints. */
export function loadFixtureRoute(file: "puget-sound" | "offshore-newport"): LatLon[] {
  const raw = JSON.parse(readFileSync(join(__dirname, `../fixtures/routes/${file}.json`), "utf8")) as RouteFixture;
  return raw.feature.geometry.coordinates.map(([lon, lat]) => ({ lat, lon }));
}
