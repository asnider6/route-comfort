import { describe, expect, it } from "vitest";
import { readSignalKBoat } from "../../src/plugin/signalKBoat";

const fake =
  (paths: Record<string, unknown>) =>
  (path: string): unknown =>
    paths[path];

describe("readSignalKBoat", () => {
  it("reads length and draft with their paths", () => {
    const { fields, warnings } = readSignalKBoat(
      fake({
        "design.length": { value: { overall: 11.25, waterline: 8.46 } },
        "design.draft": { value: { maximum: 1.68 } },
      }),
    );
    expect(fields).toEqual({
      loaM: { value: 11.25, path: "design.length" },
      lwlM: { value: 8.46, path: "design.length" },
      draftM: { value: 1.68, path: "design.draft" },
    });
    expect(warnings).toEqual([]);
  });

  it("reads beam, displacement and keel, and accepts bare values", () => {
    const { fields } = readSignalKBoat(
      fake({
        "design.beam": 3.3,
        "design.displacement": { value: 7348 },
        "design.keel": { value: { type: "centerboard" } },
      }),
    );
    expect(fields).toEqual({
      beamM: { value: 3.3, path: "design.beam" },
      displacementKg: { value: 7348, path: "design.displacement" },
      keelType: { value: "lifting", path: "design.keel" },
    });
    expect(readSignalKBoat(fake({ "design.length": { overall: 9 } })).fields).toEqual({
      loaM: { value: 9, path: "design.length" },
    });
  });

  it("falls back to the depth offsets for draft", () => {
    const { fields } = readSignalKBoat(
      fake({
        "environment.depth.surfaceToTransducer": { value: 0.4 },
        "environment.depth.transducerToKeel": { value: 1.1 },
      }),
    );
    expect(fields.draftM?.value).toBeCloseTo(1.5, 9);
    expect(fields.draftM?.path).toBe("environment.depth offsets");
  });

  it("falls back to the offsets when the maximum draft is unusable, but not with only one offset", () => {
    const offsets = {
      "environment.depth.surfaceToTransducer": 0.4,
      "environment.depth.transducerToKeel": 1.1,
    };
    expect(readSignalKBoat(fake({ "design.draft": { value: { maximum: 0 } }, ...offsets })).fields.draftM?.path).toBe(
      "environment.depth offsets",
    );
    expect(
      readSignalKBoat(fake({ "design.draft": { value: { maximum: -1 } }, "environment.depth.surfaceToTransducer": 0.4 })).fields,
    ).toEqual({});
    expect(readSignalKBoat(fake({ "environment.depth.transducerToKeel": 1.1 })).fields).toEqual({});
  });

  it("prefers the maximum draft over the offsets", () => {
    const { fields } = readSignalKBoat(
      fake({
        "design.draft": { value: { maximum: 1.68 } },
        "environment.depth.surfaceToTransducer": 0.4,
        "environment.depth.transducerToKeel": 1.1,
      }),
    );
    expect(fields.draftM).toEqual({ value: 1.68, path: "design.draft" });
  });

  it.each([
    ["zero", 0],
    ["negative", -2],
    ["NaN", Number.NaN],
    ["Infinity", Infinity],
    ["a string", "11.25"],
    ["null", null],
    ["an object without value", { units: "m" }],
    ["a value that is a string", { value: "11.25" }],
    ["a negative value", { value: -1 }],
  ])("ignores %s", (_label, bad) => {
    expect(
      readSignalKBoat(
        fake({
          "design.length": { value: { overall: bad, waterline: bad } },
          "design.beam": bad,
          "design.displacement": bad,
          "design.draft": { value: { maximum: bad } },
        }),
      ).fields,
    ).toEqual({});
  });

  it("ignores a keel type it does not know or that is not a string", () => {
    expect(readSignalKBoat(fake({ "design.keel": { value: { type: "rocket" } } })).fields).toEqual({});
    expect(readSignalKBoat(fake({ "design.keel": { value: { type: 5 } } })).fields).toEqual({});
  });

  it.each(["catamaran", "Trimaran", "CATAMARAN"])("warns about a %s", (hull) => {
    const { warnings } = readSignalKBoat(fake({ "design.hullType": { value: hull } }));
    expect(warnings).toEqual([`Signal K says this vessel is a ${hull}; Route Comfort's assessments are for monohulls`]);
  });

  it("gives no warning for other, missing or non-string hull types", () => {
    for (const v of [{ value: "monohull" }, "sloop", { value: 3 }, undefined, null]) {
      expect(readSignalKBoat(fake({ "design.hullType": v })).warnings).toEqual([]);
    }
  });

  it("survives a getSelfPath that throws", () => {
    const { fields } = readSignalKBoat(() => {
      throw new Error("no such path");
    });
    expect(fields).toEqual({});
  });

  it("asks for each path at most once", () => {
    const asked: string[] = [];
    readSignalKBoat((p) => {
      asked.push(p);
      return undefined;
    });
    expect(new Set(asked).size).toBe(asked.length);
  });
});
