import { degToRad, knToMps } from "@route-comfort/kernel";
import { fixturePolarText } from "@route-comfort/route-timing/test-support";
import { Polar } from "polar-math";

interface PolarResult<T> {
  readonly value: T | null;
  readonly state: { readonly available: boolean; readonly reason?: string };
}

interface PolarHandle {
  speedAt(query: { tws: number; twa: number }): PolarResult<number>;
  targetsAt(query: { tws: number }): PolarResult<{
    beat: { twa: number; speed: number } | null;
    run: { twa: number; speed: number } | null;
  }>;
  describe():
    { available: true; name: string | null; performanceFactor: number; twsAxis: readonly number[] } | { available: false; reason: string };
}

interface PolarServiceShape {
  readonly apiVersion: 1;
  readonly available: boolean;
  activePolar(): PolarHandle;
}

const POLAR_NAME = "Fixture polar";
const SETTER = "signalk-polar-management";

const parseCsv = (csv: string): { twsKn: readonly number[]; twaDeg: readonly number[]; speedsKn: readonly (readonly number[])[] } => {
  const [header, ...rows] = csv
    .split(/\r?\n/)
    .filter((line) => line.trim() !== "")
    .map((line) => line.split(";").map((cell) => Number(cell)));
  const cells = (header ?? []).slice(1);
  return {
    twsKn: cells,
    twaDeg: rows.map((row) => row[0] ?? 0),
    // The CSV has TWA down and TWS across; the table wants one row per TWS.
    speedsKn: cells.map((_, column) => rows.map((row) => row[column + 1] ?? 0)),
  };
};

const bestBy = (twaRad: readonly number[], speeds: readonly number[], pick: (twa: number) => boolean) =>
  twaRad
    .map((twa, index) => ({ twa, tbs: speeds[index] ?? 0 }))
    .filter(({ twa }) => pick(twa))
    .map(({ twa, tbs }) => ({ twa, tbs, vmg: tbs * Math.abs(Math.cos(twa)) }))
    .reduce<{ twa: number; tbs: number; vmg: number } | null>(
      (best, point) => (best === null || point.vmg > best.vmg ? point : best),
      null,
    );

/** The fixture polar (TWS in knots across, TWA in degrees down) as a polar-format v1 table in SI units. */
export function polarFormatFromCsv(csv: string): unknown {
  const { twsKn, twaDeg, speedsKn } = parseCsv(csv);
  const twaRad = twaDeg.map(degToRad);
  const matrix = speedsKn.map((row) => row.map(knToMps));
  return {
    kind: "polarTable",
    schemaVersion: "1.0.0",
    name: POLAR_NAME,
    units: { tws: "m/s", twa: "rad", boatSpeed: "m/s" },
    symmetry: { portStarboardSymmetric: true },
    axes: { tws: twsKn.map(knToMps), twa: twaRad },
    values: { boatSpeedMatrix: matrix },
    derived: {
      rows: twsKn.map((kn, row) => ({
        tws: knToMps(kn),
        beat: bestBy(twaRad, matrix[row] ?? [], (twa) => twa < Math.PI / 2),
        run: bestBy(twaRad, matrix[row] ?? [], (twa) => twa > Math.PI / 2),
      })),
    },
  };
}

/** A stand-in for the Polar Management in-process service, answering from the real polar-math. */
export function fakePolarService(over: { performanceFactor?: number; available?: boolean } = {}): PolarServiceShape {
  const performanceFactor = over.performanceFactor ?? 1;
  const table = polarFormatFromCsv(fixturePolarText());
  const polar = Polar.fromTable(table);
  const twsAxis = (table as { axes: { tws: readonly number[] } }).axes.tws;
  const handle: PolarHandle = {
    speedAt: ({ tws, twa }) => polar.speedAt({ tws, twa, performanceFactor }),
    targetsAt: ({ tws }) => polar.targetsAt({ tws, performanceFactor }),
    describe: () => ({ available: true, name: POLAR_NAME, performanceFactor, twsAxis }),
  };
  return { apiVersion: 1, available: over.available ?? true, activePolar: () => handle };
}

/** One property-values entry, as the server records a value that a plugin published. */
export function polarRecord(service: unknown, setter: string = SETTER): unknown {
  return { timestamp: "2026-12-10T12:00:00.000Z", setter, name: "polarManagement", value: service };
}

/** The history the server passes to a listener: an undefined default, then each record. */
export function polarHistory(...records: readonly unknown[]): readonly unknown[] {
  return [undefined, ...records];
}
