import { describe, expect, it } from "vitest";
import {
  asSentence,
  fmtDeg,
  hoursPhrase,
  fmtDegVs,
  fmtKn,
  fmtKnVs,
  fmtM,
  fmtS,
  fmtSteep,
  sideLabel,
  waveLabel,
} from "../../src/core/format";
import { degToRad, knToMps } from "../../src/core/units";

describe("format", () => {
  it("formats numbers for reasons", () => {
    expect(fmtKn(knToMps(25.4))).toBe("25 kn");
    expect(fmtM(2.4)).toBe("2.4 m");
    expect(fmtM(2)).toBe("2 m");
    expect(fmtS(6)).toBe("6 s");
    expect(fmtS(4.46)).toBe("4.5 s");
    expect(fmtSteep(0.04271)).toBe("0.043");
  });

  it("formats directions as whole degrees in 0–359", () => {
    expect(fmtDeg(degToRad(270))).toBe("270°");
    expect(fmtDeg(degToRad(-10))).toBe("350°");
    expect(fmtDeg(degToRad(359.8))).toBe("0°");
  });

  it("names wave systems", () => {
    expect(waveLabel("windSea")).toBe("wind sea");
    expect(waveLabel("tertiarySwell")).toBe("tertiary swell");
  });

  it("says where the waves meet the boat", () => {
    expect(sideLabel("starboard", "beam")).toBe("on the starboard beam");
    expect(sideLabel("port", "bow")).toBe("on the port bow");
    expect(sideLabel("starboard", "quarter")).toBe("on the starboard quarter");
    expect(sideLabel("ahead", "head")).toBe("ahead");
    expect(sideLabel("port", "head")).toBe("ahead");
    expect(sideLabel("astern", "following")).toBe("astern");
    expect(sideLabel("starboard", "following")).toBe("astern");
  });
});

describe("asSentence", () => {
  it("adds one full stop, never two", () => {
    expect(asSentence("Wind eased")).toBe("Wind eased.");
    expect(asSentence("Wind eased.")).toBe("Wind eased.");
  });
});

describe("values compared with a limit", () => {
  it("reads as whole numbers when rounding keeps them apart", () => {
    expect(fmtKnVs(knToMps(37), knToMps(35))).toBe("37 kn");
    expect(fmtDegVs(degToRad(23), degToRad(20))).toBe("23°");
  });

  it("adds a decimal when the rounded value would equal the rounded limit", () => {
    expect(fmtKnVs(knToMps(24.6), knToMps(25))).toBe("24.6 kn");
    expect(fmtKnVs(knToMps(25.3), knToMps(25))).toBe("25.3 kn");
    expect(fmtDegVs(degToRad(20.3), degToRad(20))).toBe("20.3°");
  });

  it("shows a value equal to the limit as the limit", () => {
    expect(fmtKnVs(knToMps(25), knToMps(25))).toBe("25 kn");
  });

  it("keeps a whole value whole beside a limit that is not, instead of printing two decimals", () => {
    expect(fmtKnVs(knToMps(25), knToMps(25.4))).toBe("25 kn");
    expect(fmtKnVs(knToMps(25.4), knToMps(25))).toBe("25.4 kn");
  });

  it("adds a second decimal when one decimal still rounds onto the limit", () => {
    expect(fmtKnVs(knToMps(24.96), knToMps(25))).toBe("24.96 kn");
  });
});

describe("hoursPhrase", () => {
  it.each([
    [0, "under 1 h"],
    [0.49, "under 1 h"],
    [0.5, "1 h"],
    [1.49, "1 h"],
    [1.5, "2 h"],
    [26.2, "26 h"],
  ])("writes %f hours as %s", (hours, text) => {
    expect(hoursPhrase(hours)).toBe(text);
  });
});
