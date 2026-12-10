import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { createAssessmentProvider } from "../../src/plugin/resourceProvider";
import { createStore } from "../../src/plugin/store";
import { assessment } from "../helpers/assessment";

async function setup() {
  const store = createStore(mkdtempSync(join(tmpdir(), "route-comfort-")));
  const a = assessment({}, 1);
  const b = assessment({ routeId: "route-b" }, 2);
  await store.save(a);
  await store.save(b);
  return { provider: createAssessmentProvider(store), a, b };
}

describe("createAssessmentProvider", () => {
  it("serves the routeAssessments type", async () => {
    expect((await setup()).provider.type).toBe("routeAssessments");
  });

  it("lists assessments by id, filtered by routeId", async () => {
    const { provider, a, b } = await setup();
    expect(Object.keys(await provider.methods.listResources({}))).toEqual([b.id, a.id]);
    expect(Object.keys(await provider.methods.listResources({ routeId: "route-b" }))).toEqual([b.id]);
  });

  it("returns the stored document", async () => {
    const { provider, a } = await setup();
    expect(await provider.methods.getResource(a.id)).toEqual(a);
  });

  it("rejects with ENOENT for an unknown id", async () => {
    const { provider } = await setup();
    await expect(provider.methods.getResource(randomUUID())).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("refuses writes: assessments are created with POST /assess", async () => {
    const { provider, a } = await setup();
    await expect(provider.methods.setResource(a.id, {})).rejects.toThrow("assessments are created with POST /assess");
  });

  it("allows deletes", async () => {
    const { provider, a } = await setup();
    await provider.methods.deleteResource(a.id);
    await expect(provider.methods.getResource(a.id)).rejects.toMatchObject({ code: "ENOENT" });
    await expect(provider.methods.deleteResource(a.id)).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("reads a dotted property path the way the server passes it, wrapped in { value }", async () => {
    const { provider, a } = await setup();
    expect(await provider.methods.getResource(a.id, "routeId")).toEqual({ value: a.routeId });
    expect(await provider.methods.getResource(a.id, "forecast.provider")).toEqual({ value: "Open-Meteo" });
    expect(await provider.methods.getResource(a.id, "inputs.departures.0")).toEqual({ value: a.inputs.departures[0] });
  });

  it("does not resolve inherited keys", async () => {
    const { provider, a } = await setup();
    await expect(provider.methods.getResource(a.id, "constructor")).rejects.toMatchObject({ code: "ENOENT" });
    await expect(provider.methods.getResource(a.id, "routeId.length")).rejects.toMatchObject({ code: "ENOENT" });
  });
});
