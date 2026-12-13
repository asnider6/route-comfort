import { describe, expect, it } from "vitest";
import { snapToBaseline } from "./support";

describe("snapToBaseline", () => {
  it("takes the recorded number when the last digits differ", () => {
    expect(snapToBaseline({ awaRad: 0.2619802947900153 }, { awaRad: 0.26198029479001533 })).toStrictEqual({ awaRad: 0.26198029479001533 });
  });

  it("keeps a number that differs beyond floating-point noise", () => {
    expect(snapToBaseline({ awaRad: 0.2619803 }, { awaRad: 0.26198029479001533 })).toStrictEqual({ awaRad: 0.2619803 });
  });

  it("treats a tiny number and zero as the same, but not a small real one", () => {
    expect(snapToBaseline([1e-16, 0.001], [0, 0])).toStrictEqual([0, 0.001]);
  });

  it("descends into arrays and objects, leaving other values as they are", () => {
    const expected = { rows: [{ x: 1.5, name: "a", ok: true, none: null }], extra: 1 };
    const actual = { rows: [{ x: 1.5 + 1e-14, name: "b", ok: false, none: null }, { x: 2 }], added: 3 };
    expect(snapToBaseline(actual, expected)).toStrictEqual({ rows: [{ x: 1.5, name: "b", ok: false, none: null }, { x: 2 }], added: 3 });
  });

  it("leaves values of a different kind alone", () => {
    expect(snapToBaseline({ a: 1, b: [1] }, { a: "1", b: { 0: 1 } })).toStrictEqual({ a: 1, b: [1] });
  });
});
