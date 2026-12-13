import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { bestVmg, parsePolar, tableSpeedModel, speedAt } from "./tablePolar";
import { degToRad, knToMps, mpsToKn, radToDeg } from "@route-comfort/kernel";

const text = readFileSync(join(__dirname, "../fixtures/polars/test.csv"), "utf8");
const polar = parsePolar(text);
const kn = (twsKn: number, twaDeg: number): number => mpsToKn(speedAt(polar, knToMps(twsKn), degToRad(twaDeg)));

describe("parsePolar", () => {
  it("reads TWS columns and TWA rows into SI units", () => {
    expect(polar.twsMps.map(mpsToKn).map((v) => Math.round(v * 1e9) / 1e9)).toEqual([6, 10, 15]);
    expect(polar.twaRad.map(radToDeg).map((v) => Math.round(v * 1e9) / 1e9)).toEqual([45, 60, 90, 135, 165]);
    expect(mpsToKn(polar.speedMps[1]?.[1] ?? NaN)).toBeCloseTo(6.4, 9);
  });

  it("reads the same table separated by commas or tabs", () => {
    expect(parsePolar(text.replaceAll(";", ","))).toEqual(polar);
    expect(parsePolar(text.replaceAll(";", "\t"))).toEqual(polar);
  });

  it("accepts Windows line endings, blank lines and trailing separators", () => {
    const messy =
      text
        .split("\n")
        .map((l) => (l ? `${l};` : l))
        .join("\r\n") + "\r\n\r\n";
    expect(parsePolar(messy)).toEqual(polar);
  });

  it("treats a blank at the edge of its column as 0 (unsailable)", () => {
    const p = parsePolar("twa/tws;6;10\n45;;5.8\n60;5.0;6.4\n");
    expect(p.speedMps[0]?.[0]).toBe(0);
    const q = parsePolar("twa/tws;6;10\n45;4;5.8\n60;5.0;\n");
    expect(q.speedMps[1]?.[1]).toBe(0);
  });

  it("fills an interior blank by interpolating along its TWS column", () => {
    const p = parsePolar("twa/tws;6;10\n45;4;5.8\n60;4.5;\n90;5;7.0\n");
    expect(mpsToKn(p.speedMps[1]?.[1] ?? NaN)).toBeCloseTo(6.2, 9);
  });

  it("interpolates across several blanks in a row", () => {
    const p = parsePolar("twa/tws;6;10\n40;4;5\n50;4;\n60;4;\n70;4;8\n");
    expect(mpsToKn(p.speedMps[1]?.[1] ?? NaN)).toBeCloseTo(6, 9);
    expect(mpsToKn(p.speedMps[2]?.[1] ?? NaN)).toBeCloseTo(7, 9);
  });

  it("keeps the best upwind angle when an interior cell is blank", () => {
    const sparse = parsePolar(text.replace(/^60;([^;]*);[^;]*;/m, "60;$1;;"));
    expect(sparse.speedMps[1]?.[1]).toBeGreaterThan(0);
    expect(radToDeg(bestVmg(sparse, knToMps(10), "up").angleRad)).toBeCloseTo(45, 6);
  });

  it("rejects a header with no angle rows", () => {
    expect(() => parsePolar("twa/tws;6;10;15\n")).toThrow(/angle rows/);
  });

  it("rejects a single TWS column", () => {
    expect(() => parsePolar("twa/tws;6\n45;4.5\n60;5.0\n")).toThrow(/TWS columns/);
  });

  it("names the line of a non-numeric cell", () => {
    expect(() => parsePolar("twa/tws;6;10\n45;abc;5\n60;5.0;6.4\n")).toThrow(/line 2/);
  });

  it("rejects TWS columns that are not increasing", () => {
    expect(() => parsePolar("twa/tws;10;6\n45;4.5;5.8\n60;5.0;6.4\n")).toThrow(/line 1/);
  });
});

describe("speedAt", () => {
  it("reads a table value exactly", () => {
    expect(kn(10, 60)).toBeCloseTo(6.4, 9);
  });

  it("interpolates bilinearly between rows and columns", () => {
    expect(kn(8, 75)).toBeCloseTo(5.925, 9);
  });

  it("uses the highest TWS column above the table", () => {
    expect(kn(20, 90)).toBeCloseTo(7.4, 9);
  });

  it("scales to 0 at 0 kn below the lowest TWS column", () => {
    expect(kn(3, 90)).toBeCloseTo(2.7, 9);
    expect(kn(0, 90)).toBe(0);
  });

  it("is symmetric for port and starboard", () => {
    expect(kn(10, -60)).toBeCloseTo(6.4, 9);
  });

  it("is 0 outside the angle range of the polar", () => {
    expect(kn(10, 30)).toBe(0);
    expect(kn(10, 175)).toBe(0);
  });
});

describe("bestVmg", () => {
  it("finds the best upwind angle and VMG", () => {
    const up = bestVmg(polar, knToMps(10), "up");
    expect(radToDeg(up.angleRad)).toBeCloseTo(45, 9);
    expect(mpsToKn(up.vmgMps)).toBeCloseTo(4.1, 2);
    expect(mpsToKn(up.boatSpeedMps)).toBeCloseTo(5.8, 9);
  });

  it("finds the best downwind angle and VMG", () => {
    // Interpolating between the 135° and 165° rows peaks at 163°, not at the 165° row.
    const down = bestVmg(polar, knToMps(10), "down");
    expect(radToDeg(down.angleRad)).toBeCloseTo(163, 9);
    expect(mpsToKn(down.vmgMps)).toBeCloseTo(5.41, 2);
    expect(down.vmgMps).toBeGreaterThan(0);
  });
});

describe("tableSpeedModel", () => {
  const model = tableSpeedModel(text);

  it.each([
    [10, 90],
    [10, -90],
    [4, 60],
    [20, 135],
  ])("gives the polar's speed at %i kn TWS and %i° TWA", (twsKn, twaDeg) => {
    expect(model.speedAt(knToMps(twsKn), degToRad(twaDeg))).toBe(speedAt(polar, knToMps(twsKn), degToRad(twaDeg)));
  });

  it.each(["up", "down"] as const)("gives the polar's best %s angle and boat speed, and nothing else", (dir) => {
    const best = bestVmg(polar, knToMps(10), dir);
    expect(model.bestVmg(knToMps(10), dir)).toEqual({ angleRad: best.angleRad, boatSpeedMps: best.boatSpeedMps });
  });

  it("reports the polar's lightest wind", () => {
    expect(model.lightestTwsMps).toBe(polar.twsMps[0]);
  });
});
