import { degToRad, knToMps } from "@route-comfort/kernel";
import { describe, expect, it } from "vitest";
import { fakePolarService, polarHistory, polarRecord } from "./polarManagement";

const CELL = { tws: knToMps(10), twa: degToRad(90) };

describe("the Polar Management stand-in", () => {
  it("reproduces the fixture polar's 90 degree, 10 kn cell", () => {
    const result = fakePolarService().activePolar().speedAt(CELL);
    expect(result.value).toBeCloseTo(knToMps(6.9), 6);
    expect(result.state.available).toBe(true);
  });

  it("gives beat and run targets with angles in radians", () => {
    const targets = fakePolarService().activePolar().targetsAt({ tws: CELL.tws }).value;
    expect(targets?.beat?.twa).toBeLessThan(Math.PI / 2);
    expect(targets?.run?.twa).toBeGreaterThan(Math.PI / 2);
    expect(targets?.beat?.speed).toBeGreaterThan(0);
    expect(targets?.run?.speed).toBeGreaterThan(0);
  });

  it("describes the polar", () => {
    const description = fakePolarService().activePolar().describe();
    expect(description.available).toBe(true);
    expect(description.available && description.twsAxis[0]).toBeCloseTo(knToMps(6), 9);
    expect(description.available && typeof description.name).toBe("string");
    expect(description.available && description.performanceFactor).toBe(1);
  });

  it("applies the performance factor itself", () => {
    const handle = fakePolarService({ performanceFactor: 0.5 }).activePolar();
    expect(handle.speedAt(CELL).value).toBeCloseTo(knToMps(6.9) / 2, 6);
    const description = handle.describe();
    expect(description.available && description.performanceFactor).toBe(0.5);
  });

  it("can report itself unavailable", () => {
    const service = fakePolarService({ available: false });
    expect(service.available).toBe(false);
    expect(service.apiVersion).toBe(1);
  });

  it("wraps a service as the server passes property values", () => {
    const service = fakePolarService();
    const record = polarRecord(service);
    expect(record).toMatchObject({ setter: "signalk-polar-management", name: "polarManagement", value: service });
    expect(typeof record.timestamp).toBe("number");
    expect(polarHistory(record)).toEqual([undefined, record]);
    expect(polarRecord(service, "other")).toMatchObject({ setter: "other" });
  });
});
