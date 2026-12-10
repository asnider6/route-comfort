import { describe, expect, it } from "vitest";
import { DEFAULT_LIMITS, type Limits } from "../../src/core/limits";
import { LIMITS_KEY, loadLimits, saveLimits } from "../../web/limitsStore";

const storageWith = (value: string | null): Pick<Storage, "getItem"> => ({ getItem: (k) => (k === LIMITS_KEY ? value : null) });

describe("limits storage", () => {
  it("missing, corrupt JSON, an unknown choice or an old shape all give the defaults", () => {
    const bad = [
      null,
      "{not json",
      JSON.stringify({ hazards: "everything", discomfort: DEFAULT_LIMITS.discomfort }),
      JSON.stringify({ hazards: "none", discomfort: { ...DEFAULT_LIMITS.discomfort, roll: "severe" } }),
      JSON.stringify({ hazards: "none" }),
      JSON.stringify({ hazards: "none", discomfort: { roll: "low" } }),
      JSON.stringify("none"),
      "null",
    ];
    expect(bad.map((v) => loadLimits(storageWith(v)))).toEqual(bad.map(() => DEFAULT_LIMITS));
  });

  it("storage that throws gives the defaults", () => {
    expect(
      loadLimits({
        getItem: () => {
          throw new Error("blocked");
        },
      }),
    ).toEqual(DEFAULT_LIMITS);
  });

  it("a saved value round-trips", () => {
    const limits: Limits = { hazards: "cautions", discomfort: { ...DEFAULT_LIMITS.discomfort, roll: "low", heel: "any" } };
    const store = new Map<string, string>();
    saveLimits({ setItem: (k, v) => void store.set(k, v) }, limits);
    expect(loadLimits({ getItem: (k) => store.get(k) ?? null })).toEqual(limits);
  });
});
