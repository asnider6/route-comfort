import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { loadBoatModels, modelSource } from "../../src/plugin/boatModels";

const file = (boats: readonly unknown[]): unknown => ({ source: "test", boats });
const REAL: unknown = JSON.parse(readFileSync(join(__dirname, "../../data/sailboats.json"), "utf8"));

describe("loadBoatModels", () => {
  it("lists the 1,243 boats of the real file and gives a boat its figures", () => {
    const models = loadBoatModels(REAL);
    expect(models.names).toHaveLength(1243);
    expect(models.fields("Crealock 37")).toEqual({
      loaM: 11.253,
      lwlM: 8.458,
      beamM: 3.298,
      draftM: 1.676,
      displacementKg: 7348,
      ballastKg: 2812,
      designYear: 1978,
      keelType: "fin",
    });
  });

  it("returns null for an unknown name", () => {
    expect(loadBoatModels(REAL).fields("Not A Boat")).toBeNull();
  });

  it("leaves out null figures and keeps lifting keels", () => {
    const models = loadBoatModels(REAL);
    expect(models.fields("A Scow")).toEqual({
      loaM: 11.582,
      beamM: 2.515,
      draftM: 1.219,
      displacementKg: 839,
      designYear: 1901,
      keelType: "lifting",
    });
  });

  it("drops only the field that is zero, negative, NaN or not a number", () => {
    const models = loadBoatModels(
      file([
        {
          model: "Odd",
          loaM: 10,
          lwlM: 0,
          beamM: -3,
          draftM: Number.NaN,
          displacementKg: "5000",
          ballastKg: 2000,
          designYear: 1990,
          keelType: "fin",
        },
      ]),
    );
    expect(models.fields("Odd")).toEqual({ loaM: 10, ballastKg: 2000, designYear: 1990, keelType: "fin" });
  });

  it("drops an infinite figure (1e999 in the JSON)", () => {
    const json: unknown = JSON.parse('{"boats":[{"model":"Inf","loaM":9,"beamM":1e999,"draftM":-1e999}]}');
    expect(loadBoatModels(json).fields("Inf")).toEqual({ loaM: 9 });
  });

  it("drops a keel type it does not know", () => {
    expect(loadBoatModels(file([{ model: "K", loaM: 9, keelType: "rocket" }])).fields("K")).toEqual({ loaM: 9 });
  });

  it("lists a repeated name once, and looks up the last entry of that name", () => {
    const models = loadBoatModels(
      file([
        { model: "Twin", loaM: 9 },
        { model: "Other", loaM: 8 },
        { model: "Twin", loaM: 10 },
      ]),
    );
    expect(models.names).toEqual(["Twin", "Other"]);
    expect(models.fields("Twin")).toEqual({ loaM: 10 });
  });

  it("skips an entry with no model name", () => {
    const models = loadBoatModels(file([{ loaM: 9 }, { model: "", loaM: 9 }, { model: "Ok", loaM: 9 }]));
    expect(models.names).toEqual(["Ok"]);
  });

  it.each([null, 5, "x", [], {}, { boats: "no" }])("rejects a file shaped like %j with a RangeError naming it", (bad) => {
    expect(() => loadBoatModels(bad)).toThrow(RangeError);
    expect(() => loadBoatModels(bad)).toThrow(/sailboats\.json/);
  });
});

describe("modelSource", () => {
  const models = loadBoatModels(REAL);

  it("gives the chosen model and no warning", () => {
    const r = modelSource(models, "Crealock 37");
    expect(r.model?.name).toBe("Crealock 37");
    expect(r.model?.fields.lwlM).toBe(8.458);
    expect(r.warnings).toEqual([]);
  });

  it("warns about an unknown model and ignores it", () => {
    expect(modelSource(models, "Nope 99")).toEqual({
      model: null,
      warnings: ['Boat model "Nope 99" is not in the list; ignored'],
    });
  });

  it("says nothing when no model is chosen", () => {
    for (const name of [undefined, ""]) expect(modelSource(models, name)).toEqual({ model: null, warnings: [] });
  });
});
