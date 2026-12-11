/**
 * Records raw Open-Meteo responses as test fixtures. Not part of the test suite:
 * run by hand with `pnpm --filter @route-comfort/open-meteo record [name ...]`, then review the diff before committing.
 * With names, only those fixtures are re-recorded (re-record marine and wind on the same UTC day so their
 * hours line up). Requests mirror what the source sends: pinned models, sea cells,
 * m/s, UTC unix time.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const OUT = join(__dirname, "../test/fixtures/open-meteo");

const POINTS = {
  puget: { lat: 47.9, lon: -122.5 },
  strait: { lat: 48.25, lon: -123.5 },
  offshore: { lat: 48.4, lon: -126.5 },
} as const;

const MARINE_VARS = [
  "wave_height",
  ...["wind_wave", "swell_wave", "secondary_swell_wave", "tertiary_swell_wave"].flatMap((p) => [
    `${p}_height`,
    `${p}_period`,
    `${p}_direction`,
  ]),
].join(",");
const WIND_VARS = "wind_speed_10m,wind_direction_10m,wind_gusts_10m";
const COMMON = "forecast_days=3&timezone=GMT&timeformat=unixtime";

type Point = { lat: number; lon: number };
const coords = (pts: Point[]): string => `latitude=${pts.map((p) => p.lat).join(",")}&longitude=${pts.map((p) => p.lon).join(",")}`;

const marineUrl = (pts: Point[], cellSelection = "sea"): string =>
  `https://marine-api.open-meteo.com/v1/marine?${coords(pts)}&hourly=${MARINE_VARS}` +
  `&models=meteofrance_wave&cell_selection=${cellSelection}&${COMMON}`;
const windUrl = (pts: Point[]): string =>
  `https://api.open-meteo.com/v1/forecast?${coords(pts)}&hourly=${WIND_VARS}` +
  `&models=gfs_seamless&cell_selection=sea&wind_speed_unit=ms&${COMMON}`;
const ecmwfUrl = (pts: Point[]): string =>
  `https://marine-api.open-meteo.com/v1/marine?${coords(pts)}&hourly=wave_height` + `&models=ecmwf_wam025&cell_selection=sea&${COMMON}`;
const PORT_ANGELES: Point = { lat: 48.125, lon: -123.43 };
const metaUrl = (model: string): string => `https://api.open-meteo.com/data/${model}/static/meta.json`;

const only = new Set(process.argv.slice(2));

async function save(name: string, url: string): Promise<void> {
  if (only.size > 0 && !only.has(name)) return;
  const res = await fetch(url);
  const body: unknown = await res.json();
  if (!res.ok) throw new Error(`${name}: HTTP ${res.status} ${JSON.stringify(body)}`);
  writeFileSync(join(OUT, `${name}.json`), `${JSON.stringify(body, null, 2)}\n`);
  console.log(`saved ${name}.json`);
}

async function main(): Promise<void> {
  mkdirSync(OUT, { recursive: true });
  for (const [name, p] of Object.entries(POINTS)) {
    await save(`marine-${name}`, marineUrl([p]));
    await save(`wind-${name}`, windUrl([p]));
  }
  const all = Object.values(POINTS);
  await save("marine-batch", marineUrl(all));
  await save("wind-batch", windUrl(all));
  // Near-shore nulls: Port Angeles harbor with nearest-cell selection returns all-null wave data.
  await save("marine-port-angeles-nearest", marineUrl([PORT_ANGELES], "nearest"));
  // The ECMWF WAM fallback for hours MeteoFrance has no wave data: total wave height only.
  await save("marine-ecmwf-port-angeles", ecmwfUrl([PORT_ANGELES]));
  await save("meta-meteofrance_wave", metaUrl("meteofrance_wave"));
  await save("meta-ncep_gfs013", metaUrl("ncep_gfs013"));
  await save("meta-ecmwf_wam025", metaUrl("ecmwf_wam025"));
}

main().catch((e: unknown) => {
  console.error(e);
  process.exitCode = 1;
});
