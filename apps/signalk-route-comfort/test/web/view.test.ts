import { describe, expect, it } from "vitest";
import { resolveBoat } from "@route-comfort/boat";
import { DEFAULT_SETTINGS } from "../../src/plugin/settings";
import {
  boatSourcesLines,
  creditLine,
  DEFAULT_OFFSETS_HOURS,
  defaultDepartureInputs,
  departureCards,
  estimatesBanner,
  formatDuration,
  localInputToIso,
  requestDepartures,
  resultHeading,
  sailPlanView,
  segmentRows,
  type Departure,
} from "../../web/view";
import type { SailSchedule } from "@route-comfort/sail-plan";
import { assessment } from "../helpers/assessment";
import { hazard, windOnly } from "../helpers/reports";
import { PS37_PROFILE } from "../helpers/boatProfiles";
import { assessmentOf, calm, H, rated, T0, TZ } from "../helpers/web";

const ALL_UNKNOWN = { seasickness: "unknown", slamming: "unknown", roll: "unknown", heel: "unknown", confusedSea: "unknown" } as const;
const unknownOption = () => rated({ levels: ALL_UNKNOWN });

describe("formatDuration", () => {
  it("writes hours and zero-padded minutes, or minutes alone under an hour", () => {
    expect(formatDuration(13 + 20 / 60)).toBe("13 h 20 min");
    expect(formatDuration(1)).toBe("1 h 00 min");
    expect(formatDuration(0.75)).toBe("45 min");
    expect(formatDuration(0)).toBe("0 min");
  });
});

describe("departureCards", () => {
  it("lists departures in time order whatever the stored order", () => {
    const a = assessmentOf([
      { startMs: T0 + 6 * H, specs: [calm()] },
      { startMs: T0, specs: [calm()] },
      { startMs: T0 + 3 * H, specs: [calm()] },
    ]);
    expect(departureCards(a, TZ).map((c) => c.departureIso)).toEqual([T0, T0 + 3 * H, T0 + 6 * H].map((t) => new Date(t).toISOString()));
  });

  it("shows departure times in the given time zone", () => {
    const a = assessmentOf([{ startMs: T0, specs: [calm()] }]);
    expect(departureCards(a, TZ)[0]?.departure).toBe("Mon, Jun 1, 12:00");
    expect(departureCards(a, "UTC")[0]?.departure).toBe("Mon, Jun 1, 19:00");
  });

  it("marks a hazard departure and says which hazards on how many segments", () => {
    const a = assessmentOf([{ startMs: T0, specs: [calm(), rated({ hazards: [hazard("warning")] })] }]);
    const card = departureCards(a, TZ)[0];
    expect(card?.hasHazard).toBe(true);
    expect(card?.safetyBadge.reason).toContain("strong wind");
  });

  it("says None only for a complete forecast with no hazards, and has no hazard mark", () => {
    const card = departureCards(assessmentOf([{ startMs: T0, specs: [calm(), calm()] }]), TZ)[0];
    expect(card?.hasHazard).toBe(false);
    expect(card?.gapsBadge).toBeNull();
    expect(card?.safetyBadge).toMatchObject({ label: "No hazards found", className: "badge-none" });
  });

  it("does not read all-clear when there are gaps and no hazards: the status label and a gaps badge show", () => {
    const card = departureCards(assessmentOf([{ startMs: T0, specs: [calm(), "noForecast"] }]), TZ)[0];
    expect(card?.hasHazard).toBe(false);
    expect(card?.safetyBadge.label).toBe("No hazards found");
    expect(card?.safetyBadge.reason).toBe("No hazards where the forecast is complete");
    expect(card?.gapsBadge).toEqual({ label: "Forecast gaps: 1 h" });
  });

  it("says there is no forecast to assess, not none, when every hour is unknown", () => {
    const card = departureCards(assessmentOf([{ startMs: T0, specs: ["noForecast", "noForecast"] }]), TZ)[0];
    expect(card?.safetyBadge.label).toBe("No forecast to assess");
    expect(card?.safetyBadge.className).toBe("badge-unknown");
  });

  it("hatches the safety badge for no segments and for no complete part, but not for a clear passage", () => {
    const noComplete = departureCards(assessmentOf([{ startMs: T0, specs: [windOnly(), windOnly()] }]), TZ)[0];
    expect(noComplete?.safetyBadge.className).toBe("badge-unknown");
    expect(departureCards(assessmentOf([{ startMs: T0, specs: [calm()] }]), TZ)[0]?.safetyBadge.className).toBe("badge-none");
  });

  it("keeps the timing and night hours of a departure whose waves are unknown but whose wind is known", () => {
    const card = departureCards(
      assessmentOf([
        { startMs: T0, specs: [calm(), windOnly()] },
        { startMs: T0 + 6 * H, specs: [calm(), calm()] },
      ]),
      TZ,
    )[0];
    expect(card?.complete).toBe(false);
    expect(card?.nightLabel).not.toContain("forecast part only");
    expect(card?.comparison.label).not.toBe("forecast incomplete");
  });

  it("labels the fastest departure and the others by how much slower they are", () => {
    const a = assessmentOf([
      { startMs: T0, specs: [calm(), calm(), calm()] },
      { startMs: T0 + 6 * H, specs: [calm(), calm(), calm(), calm(), calm()] },
    ]);
    const cards = departureCards(a, TZ);
    expect(cards.map((c) => c.comparison)).toEqual([
      { label: "Quickest", value: "of these departures" },
      { label: "Slower by", value: "+2 h 00 min" },
    ]);
    expect(cards[0]?.totalLabel).toBe("3 h 00 min");
  });

  it("reads an incomplete departure as forecast incomplete, and says how much is missing", () => {
    const card = departureCards(assessmentOf([{ startMs: T0, specs: [calm(), "noForecast"] }]), TZ)[0];
    expect(card?.comparison).toEqual({ label: "Slower by", value: "forecast incomplete" });
    expect(card?.complete).toBe(false);
    expect(card?.forecastLabel).toBe("1 of 2 segments without a forecast");
  });

  it("says whole passage for a complete forecast, and carries the headline", () => {
    const a = assessmentOf([{ startMs: T0, specs: [calm()] }]);
    const card = departureCards(a, TZ)[0];
    expect(card?.forecastLabel).toBe("Whole passage");
    expect(card?.headline).toBe(a.departures[0]?.summary.headline);
  });

  it("gives discomfort hours by kind for kinds with any, naming unknown hours", () => {
    const a = assessmentOf([
      {
        startMs: T0,
        specs: [
          rated({ heel: "high" }),
          rated({ heel: "high" }),
          rated({ levels: { heel: "moderate", roll: "low" } }),
          rated({ levels: { slamming: "unknown" } }),
        ],
      },
    ]);
    expect(departureCards(a, TZ)[0]?.discomfortLines).toEqual(["Slamming: 1 h unknown", "Heel: 1 h moderate, 2 h high"]);
  });

  it("gives a heel line of 2 h high for two high heel hours", () => {
    const a = assessmentOf([{ startMs: T0, specs: [rated({ heel: "high" }), rated({ heel: "high" }), calm()] }]);
    expect(departureCards(a, TZ)[0]?.discomfortLines).toContain("Heel: 2 h high");
  });

  it("names every kind as unknown for hours with no forecast, and has no line for calm kinds", () => {
    expect(departureCards(assessmentOf([{ startMs: T0, specs: [calm()] }]), TZ)[0]?.discomfortLines).toEqual([]);
    expect(departureCards(assessmentOf([{ startMs: T0, specs: ["noForecast"] }]), TZ)[0]?.discomfortLines).toEqual([
      "Seasickness: 1 h unknown",
      "Slamming: 1 h unknown",
      "Rolling: 1 h unknown",
      "Heel: 1 h unknown",
      "Confused sea: 1 h unknown",
    ]);
  });

  it('takes the safety badge from the status: warning, caution, and no "safe" claim anywhere', () => {
    const warning = departureCards(assessmentOf([{ startMs: T0, specs: [rated({ hazards: [hazard("warning")] })] }]), TZ)[0];
    expect(warning?.safetyBadge).toMatchObject({ label: "Safety warning", className: "badge-warning" });
    const caution = departureCards(assessmentOf([{ startMs: T0, specs: [rated({ hazards: [hazard("caution")] })] }]), TZ)[0];
    expect(caution?.safetyBadge).toMatchObject({ label: "Safety caution", className: "badge-caution" });
    const a = assessmentOf([{ startMs: T0, specs: [rated({ hazards: [hazard("warning")], heel: "high" }), "noForecast"] }]);
    const card = departureCards(a, TZ)[0];
    const labels = [
      card?.safetyBadge.label,
      card?.safetyBadge.reason,
      card?.gapsBadge?.label,
      ...(card?.chips.flatMap((c) => [c.text, c.reason]) ?? []),
    ];
    expect(labels.join(" ")).not.toMatch(/\bsafe\b/i);
  });

  it("gives chips in kind order with their reason and level class", () => {
    const a = assessmentOf([
      {
        startMs: T0,
        specs: [
          rated({ levels: { confusedSea: "moderate", heel: "high" } }),
          rated({ levels: { confusedSea: "moderate", seasickness: "moderate" } }),
          calm(),
          calm(),
        ],
      },
    ]);
    const chips = departureCards(a, TZ)[0]?.chips;
    expect(chips?.map((c) => c.text)).toEqual([
      "seasickness: moderate, for part of the trip",
      "heel: high, for part of the trip",
      "confused sea: moderate, for part of the trip",
    ]);
    expect(chips?.map((c) => c.className)).toEqual(["chip-moderate", "chip-high", "chip-moderate"]);
    expect(chips?.[1]?.reason).toContain("1 h at moderate or worse");
  });

  it("has no gaps badge without gaps", () => {
    expect(departureCards(assessmentOf([{ startMs: T0, specs: [calm()] }]), TZ)[0]?.gapsBadge).toBeNull();
  });

  it("writes the night hours, and says when they cover the forecast part only", () => {
    const night = rated({ night: true });
    expect(departureCards(assessmentOf([{ startMs: T0, specs: [night, night, calm()] }]), TZ)[0]?.nightLabel).toBe("2 h 00 min");
    expect(departureCards(assessmentOf([{ startMs: T0, specs: [night, "noForecast"] }]), TZ)[0]?.nightLabel).toBe(
      "1 h 00 min (forecast part only)",
    );
    expect(departureCards(assessmentOf([{ startMs: T0, specs: [calm()] }]), TZ)[0]?.nightLabel).toBe("None");
    expect(departureCards(assessmentOf([{ startMs: T0, specs: [calm(), "noForecast"] }]), TZ)[0]?.nightLabel).toBe(
      "None in the forecast part",
    );
  });
});

describe("creditLine", () => {
  it("credits Open-Meteo under CC BY 4.0 and the provider behind each model used", () => {
    expect(creditLine(["meteofrance_wave", "gfs_seamless", "ecmwf_wam025"])).toBe(
      "Forecast data from Open-Meteo.com, CC BY 4.0, free for non-commercial use only. " +
        "Models: Météo-France (meteofrance_wave), NOAA (gfs_seamless), ECMWF (ecmwf_wam025).",
    );
  });

  it("names an unrecognised model without guessing its provider", () => {
    expect(creditLine(["meteofrance_wave", "mystery_model"])).toContain("Météo-France (meteofrance_wave), mystery_model.");
  });
});

describe("resultHeading", () => {
  it("names the route and when the assessment was made, in local time", () => {
    expect(resultHeading(assessment(), TZ)).toBe("Shilshole to Neah Bay, assessed Wed, Dec 2, 16:00");
    expect(resultHeading(assessment({ routeName: null, routeId: "route-a" }), TZ)).toBe("route-a, assessed Wed, Dec 2, 16:00");
  });
});

describe("segmentRows", () => {
  const port = { ...rated({ tack: "port", longerTack: false, levels: { roll: "moderate" } }), onBoard: "Port tack on board text." };
  const starboard = {
    ...rated({ tack: "starboard", hazards: [hazard("warning", "broaching")] }),
    onBoard: "Starboard tack on board text.",
  };
  const d = assessmentOf([{ startMs: T0, specs: [calm(), [starboard, port]] }]).departures[0];
  if (d === undefined) throw new Error("fixture");

  it("shows the recommended tack by default, with its on-board text and a switch", () => {
    const row = segmentRows(d, {}, TZ, PS37_PROFILE)[1];
    expect(row).toMatchObject({
      index: 1,
      number: 2,
      legLabel: "Leg 1",
      hasTackChoice: true,
      chosen: 0,
      alternative: 1,
      onBoard: "Starboard tack on board text.",
    });
    expect(row?.tackLabel).toBe("Starboard tack (recommended)");
  });

  it("honours a tack selection: the other tack, its hazards, discomfort and text", () => {
    const rows = segmentRows(d, { 1: 1 }, TZ, PS37_PROFILE);
    expect(rows[1]).toMatchObject({
      chosen: 1,
      alternative: 0,
      onBoard: "Port tack on board text.",
      safetyLabel: "None on this tack",
      safetyClass: "safety-none safety-other-warning",
    });
    expect(rows[1]?.hazards).toEqual([]);
    expect(rows[1]?.discomfort.map((b) => [b.kind, b.level])).toEqual([["roll", "moderate"]]);
    expect(rows[0]?.hasTackChoice).toBe(false);
    expect(rows[0]?.alternative).toBeNull();
  });

  it("falls back to the recommended tack when the chosen index does not exist", () => {
    expect(segmentRows(d, { 1: 7 }, TZ, PS37_PROFILE)[1]?.chosen).toBe(0);
  });

  it("rates safety from the hazards: label, class and the hazards themselves", () => {
    const row = segmentRows(d, {}, TZ, PS37_PROFILE)[1];
    expect(row?.safetyLabel).toBe("Safety warning: broaching");
    expect(row?.safetyClass).toBe("safety-warning");
    expect(row?.hazards.map((h) => h.kind)).toEqual(["broaching"]);
    expect(segmentRows(d, {}, TZ, PS37_PROFILE)[0]).toMatchObject({ safetyLabel: "None", safetyClass: "safety-none" });
  });

  it("shows the ETA in the given zone", () => {
    expect(segmentRows(d, {}, TZ, PS37_PROFILE)[0]?.eta).toBe("Mon, Jun 1, 12:00");
    expect(segmentRows(d, {}, "UTC", PS37_PROFILE)[0]?.eta).toBe("Mon, Jun 1, 19:00");
  });

  it("lists discomfort at moderate and above, plus unknown, in kind order, with text", () => {
    const e = assessmentOf([
      {
        startMs: T0,
        specs: [rated({ levels: { heel: "moderate", roll: "low", slamming: "unknown", seasickness: "high", confusedSea: "none" } })],
      },
    ]).departures[0];
    const badges = segmentRows(e ?? d, {}, TZ, PS37_PROFILE)[0]?.discomfort;
    expect(badges?.map((b) => b.text)).toEqual(["Seasickness: high", "Slamming: unknown", "Heel: moderate"]);
    expect(badges?.[1]).toMatchObject({ kind: "slamming", label: "Slamming", level: "unknown" });
  });

  it("shows a segment with no forecast as unknown everywhere, never as none", () => {
    const e = assessmentOf([{ startMs: T0, specs: ["noForecast"] }]).departures[0];
    const row = segmentRows(e ?? d, {}, TZ, PS37_PROFILE)[0];
    expect(row).toMatchObject({
      tackLabel: "No forecast",
      safetyLabel: "Unknown",
      safetyClass: "safety-unknown",
      chosen: -1,
      alternative: null,
    });
    expect(row?.onBoard).toMatch(/unknown|no forecast/i);
    expect(row?.discomfort).toHaveLength(5);
    expect(row?.discomfort.every((b) => b.level === "unknown" && b.text.endsWith("unknown"))).toBe(true);
  });

  it("shows a segment whose every kind is unknown, with no hazard, as an unknown gap, not as none", () => {
    const e = assessmentOf([{ startMs: T0, specs: [unknownOption()] }]).departures[0];
    expect(segmentRows(e ?? d, {}, TZ, PS37_PROFILE)[0]).toMatchObject({ safetyLabel: "Unknown", safetyClass: "safety-unknown" });
  });

  it("does not call a segment with a hazard unknown even when its discomfort is", () => {
    const e = assessmentOf([{ startMs: T0, specs: [{ ...unknownOption(), hazards: [hazard("caution")] }] }]).departures[0];
    expect(segmentRows(e ?? d, {}, TZ, PS37_PROFILE)[0]).toMatchObject({
      safetyLabel: "Safety caution: strong wind",
      safetyClass: "safety-caution",
    });
  });

  it("groups the working with a provenance on every line, estimating the roll period for the PS37", () => {
    const working = segmentRows(d, {}, TZ, PS37_PROFILE)[0]?.working ?? [];
    expect([...new Set(working.map((w) => w.group))]).toEqual(["Wind", "Waves", "Boat", "Sail", "Envelope"]);
    expect(working.every((w) => w.provenance !== "" && w.value !== "")).toBe(true);
    const roll = working.find((w) => w.group === "Boat" && w.label === "Roll period");
    expect(roll?.provenance).toMatch(/^estimated with IMO A.562 /);
    expect(roll?.provenance.match(/estimated/g)).toHaveLength(1);
    expect(working.find((w) => w.group === "Boat" && w.label === "Waterline length")).toMatchObject({
      value: "8.46 m",
      provenance: "settings",
    });
    expect(working.find((w) => w.group === "Wind" && w.label === "True wind speed")?.provenance).toBe("forecast");
  });

  it("reads the boat's figures for the working from the assessment's one copy of the boat", () => {
    const other = resolveBoat({ settings: { loaM: 9.5 }, signalK: {}, model: null, assumedGmM: 1 });
    const working = segmentRows(d, {}, TZ, other)[0]?.working ?? [];
    expect(working.find((w) => w.group === "Boat" && w.label === "Length overall")).toMatchObject({
      value: "9.5 m",
      provenance: "settings",
    });
  });

  it("keeps the segment notes and puts hazard and discomfort reasons with their numbers in the notes", () => {
    const noted = assessmentOf([{ startMs: T0, specs: [rated({ hazards: [hazard("warning")], heel: "high" })] }]);
    const row = segmentRows(noted.departures[0] ?? d, {}, TZ, PS37_PROFILE)[0];
    expect(row?.notes.some((n) => n.startsWith("Safety warning: "))).toBe(true);
    expect(row?.notes.some((n) => n.startsWith("Heel (high): "))).toBe(true);
  });
});

describe("estimatesBanner", () => {
  it("lists the estimated figures and what to do about them", () => {
    expect(estimatesBanner(assessment({ boat: PS37_PROFILE }))).toBe(
      "Using estimates for: roll period. Enter them in the plugin settings, set them in Signal K, or pick your boat model to replace them.",
    );
  });

  it("names the picked model when it lacks the figures, instead of asking for a model", () => {
    const boat = resolveBoat({
      settings: {},
      signalK: {},
      model: { name: "Catalina 34", fields: { loaM: 10.4, lwlM: 8.8, beamM: 3.4, draftM: 1.7, displacementKg: 5900 } },
      assumedGmM: 1,
    });
    expect(estimatesBanner(assessment({ boat }))).toBe(
      'Using estimates for: design category, roll period. The boat model "Catalina 34" does not list them: enter them in the plugin settings or set them in Signal K to replace them.',
    );
  });

  it("is null for a fully entered boat", () => {
    const full = resolveBoat({
      settings: { loaM: 11.25, lwlM: 8.46, beamM: 3.3, draftM: 1.68, displacementKg: 7257, designCategory: "B", rollPeriodS: 3.4 },
      signalK: {},
      model: null,
      assumedGmM: 1,
    });
    expect(estimatesBanner(assessment({ boat: full }))).toBeNull();
  });
});

describe("boatSourcesLines", () => {
  const boat = resolveBoat({
    settings: { loaM: 11.25, draftM: 1.68, designCategory: "B" },
    signalK: { lwlM: { value: 8.46, path: "design.length.waterline" }, draftM: { value: 1.42, path: "environment.depth offsets" } },
    model: { name: "Crealock 37", fields: { beamM: 3.3, displacementKg: 7257 } },
    assumedGmM: 1,
  });
  const lines = boatSourcesLines(assessment({ boat }));

  it("names the model for a model-filled field, the Signal K path for a Signal K field, and settings", () => {
    expect(lines).toContain("Beam 3.3 m: Crealock 37 listing");
    expect(lines).toContain("Waterline length 8.46 m: Signal K design.length.waterline");
    expect(lines).toContain("Length overall 11.25 m: settings");
  });

  it("says estimated, with the typical error, for an estimated dimension", () => {
    const none = boatSourcesLines(
      assessment({ boat: resolveBoat({ settings: { loaM: 11.25 }, signalK: {}, model: null, assumedGmM: 1 }) }),
    );
    expect(none.find((l) => l.startsWith("Waterline length"))).toMatch(/: estimated \(typically ±[\d.]+%\)$/);
  });

  it("lists a conflict after the fields, with every source and value", () => {
    expect(lines[lines.length - 1]).toBe("Draft: settings 1.68 m, Signal K environment.depth offsets 1.42 m");
  });

  it("names the polar that timed the route, with its performance factor", () => {
    const polar = { name: "PS37 racing", provider: "Polar Management", performanceFactor: 0.9 } as const;
    const withPolar = boatSourcesLines(assessment({ boat, polar }));
    expect(withPolar).toContain("Polar: PS37 racing (Polar Management, performance factor 0.9)");
    expect(withPolar[withPolar.length - 1]).toBe("Draft: settings 1.68 m, Signal K environment.depth offsets 1.42 m");
  });

  it("says so when the polar has no name", () => {
    const polar = { name: null, provider: "Polar Management", performanceFactor: 1 } as const;
    expect(boatSourcesLines(assessment({ boat, polar }))).toContain("Polar: unnamed (Polar Management, performance factor 1)");
  });

  it("has no polar line when the boat sailed at the fixed speed", () => {
    expect(lines.some((l) => l.startsWith("Polar:"))).toBe(false);
  });
});

describe("departure inputs", () => {
  it("starts from the plugin's default offsets (kept in step here so the bundle needn't import the settings)", () => {
    expect(DEFAULT_OFFSETS_HOURS).toEqual(DEFAULT_SETTINGS.departureOffsetsHours);
  });

  it("prefills from the next whole hour plus each offset, as local datetime-local values", () => {
    const now = Date.parse("2026-12-03T14:20:00Z"); // 06:20 in Seattle
    expect(defaultDepartureInputs(now, [0, 6, 12, 24], TZ)).toEqual([
      "2026-12-03T07:00",
      "2026-12-03T13:00",
      "2026-12-03T19:00",
      "2026-12-04T07:00",
    ]);
  });

  it("reads a datetime-local value as a time in the given zone, across daylight saving", () => {
    expect(localInputToIso("2026-12-03T06:00", TZ)).toBe("2026-12-03T14:00:00.000Z");
    expect(localInputToIso("2026-07-01T06:00", TZ)).toBe("2026-07-01T13:00:00.000Z");
    expect(localInputToIso("", TZ)).toBeNull();
    expect(localInputToIso("tomorrow", TZ)).toBeNull();
  });

  it("sends the filled-in departures, or none when all are blank so the plugin uses its own offsets", () => {
    expect(requestDepartures(["2026-12-03T06:00", "", "2026-12-03T12:00"], TZ)).toEqual([
      "2026-12-03T14:00:00.000Z",
      "2026-12-03T20:00:00.000Z",
    ]);
    expect(requestDepartures(["", " "], TZ)).toBeUndefined();
  });
});

const STEPS = [
  { name: "Full sail", areaFraction: 1 },
  { name: "First reef", areaFraction: 0.85 },
  { name: "Second reef", areaFraction: 0.72 },
] as const;

const schedule = (over: Partial<SailSchedule> = {}): SailSchedule => ({
  steps: STEPS,
  carried: [0],
  starts: [{ atIso: new Date(T0).toISOString(), segmentIndex: 0, step: 0, text: "Leave with the Full sail" }],
  changes: [],
  holds: [],
  unknown: [],
  calibrationLabel: "default reef point (no owner reef point set)",
  caveat: "Timing assumes your polar's speeds; the effect of reefing on speed isn't modelled.",
  ...over,
});

const reefAt = (segmentIndex: number, over: Partial<SailSchedule["changes"][number]> = {}): SailSchedule["changes"][number] => ({
  atIso: new Date(T0 + segmentIndex * H).toISOString(),
  segmentIndex,
  fromStep: 0,
  toStep: 1,
  kind: "reef",
  reason: "Heeling about 24° with the First reef in 20 kn apparent",
  suggestedAtIso: null,
  suggestedSegmentIndex: null,
  flags: [],
  ...over,
});

const withPlan = (sailPlan: SailSchedule, n = sailPlan.carried.length): Departure => {
  const d = assessmentOf([{ startMs: T0, specs: Array.from({ length: n }, calm) }]).departures[0];
  if (d === undefined) throw new Error("no departure");
  return { ...d, sailPlan };
};

const NIGHT = { kind: "night", text: "at night" } as const;
const SEA = { kind: "bigSea", text: "in a 3.4 m sea (rolling moderate)" } as const;
const HAZARD = { kind: "hazard", text: "hazard: broaching (following sea 2.1 m at 6.0 s)" } as const;
const unknownStretch = (firstSegment: number, lastSegment: number) => ({
  fromIso: new Date(T0 + firstSegment * H).toISOString(),
  toIso: new Date(T0 + (lastSegment + 1) * H).toISOString(),
  firstSegment,
  lastSegment,
});

const cardLine = (d: Departure): string | undefined => departureCards({ ...assessmentOf([]), departures: [d] }, TZ)[0]?.sailPlanLine;

describe("sailPlanLine", () => {
  it("counts changes, with those at night in brackets", () => {
    const plan = schedule({
      carried: [0, 1, 2],
      changes: [reefAt(1, { flags: [NIGHT] }), reefAt(2, { fromStep: 1, toStep: 2, flags: [SEA] }), reefAt(2, { flags: [] })],
    });
    expect(cardLine(withPlan(plan))).toBe("Sail plan: 3 changes (1 at night)");
  });

  it("says 1 change in the singular and leaves out the brackets when none is at night", () => {
    expect(cardLine(withPlan(schedule({ carried: [0, 1], changes: [reefAt(1)] })))).toBe("Sail plan: 1 change");
  });

  it("counts only changes, not starts or holds", () => {
    const plan = schedule({ carried: [0, 1], changes: [reefAt(1)], holds: [{ segmentIndex: 1, reason: "kept: x" }] });
    expect(cardLine(withPlan(plan))).toBe("Sail plan: 1 change");
  });

  it("says no changes when it sails with a start and nothing to change", () => {
    expect(cardLine(withPlan(schedule()))).toBe("Sail plan: no changes");
  });

  it("adds the segments with the wind unknown when the plan is partly unknown", () => {
    const changes = schedule({ carried: [0, 1, null, null], changes: [reefAt(1)], unknown: [unknownStretch(2, 3)] });
    expect(cardLine(withPlan(changes))).toBe("Sail plan: 1 change, wind unknown on 2 segments");
    const none = schedule({ carried: [0, null, 0], unknown: [unknownStretch(1, 1)] });
    expect(cardLine(withPlan(none))).toBe("Sail plan: no changes, wind unknown on 1 segment");
  });

  it("says no wind forecast when nothing is carried and the boat is not motoring everywhere", () => {
    const plan = schedule({
      carried: [null, null],
      starts: [],
      unknown: [{ fromIso: new Date(T0).toISOString(), toIso: new Date(T0 + 2 * H).toISOString(), firstSegment: 0, lastSegment: 1 }],
    });
    expect(cardLine(withPlan(plan))).toBe("Sail plan: no wind forecast");
  });

  it("says not sailing when nothing is carried and every segment motors", () => {
    const d = withPlan(schedule({ carried: [null, null], starts: [] }));
    const motoring = {
      ...d,
      segments: d.segments.map((s) => ({
        ...s,
        options: s.options.map((o) => ({
          ...o,
          sail: { ...o.sail, step: null, stepName: null, heelRad: null, basis: "motoring" as const },
        })),
      })),
    };
    expect(cardLine(motoring)).toBe("Sail plan: not sailing");
  });
});

describe("sailPlanView", () => {
  it("puts the calibration label and the timing caveat, verbatim, in the header", () => {
    expect(sailPlanView(withPlan(schedule()), TZ).header).toEqual([
      "default reef point (no owner reef point set)",
      "Timing assumes your polar's speeds; the effect of reefing on speed isn't modelled.",
    ]);
  });

  it("interleaves starts, changes, holds and unknown stretches in time order, in the zone given", () => {
    const plan = schedule({
      carried: [0, 1, 1, null, null],
      changes: [reefAt(1, { flags: [NIGHT, SEA, HAZARD] })],
      holds: [{ segmentIndex: 2, reason: "kept: wind back above the Full sail limit in 1 h" }],
      unknown: [
        { fromIso: new Date(T0 + 3 * H).toISOString(), toIso: new Date(T0 + 5 * H).toISOString(), firstSegment: 3, lastSegment: 4 },
      ],
    });
    const { items } = sailPlanView(withPlan(plan), TZ);
    expect(items.map((i) => [i.time, i.segment])).toEqual([
      ["Mon, Jun 1, 12:00", 1],
      ["Mon, Jun 1, 13:00", 2],
      ["Mon, Jun 1, 14:00", 3],
      ["Mon, Jun 1, 15:00", 4],
    ]);
    expect(items[0]?.text).toBe("Leave with the Full sail");
    expect(items[1]).toMatchObject({
      text: "Reef to the First reef",
      reason: "Heeling about 24° with the First reef in 20 kn apparent",
      flags: ["at night", "in a 3.4 m sea (rolling moderate)", "hazard: broaching (following sea 2.1 m at 6.0 s)"],
      suggestion: null,
    });
    expect(items[2]).toMatchObject({ text: "kept: wind back above the Full sail limit in 1 h", flags: [] });
    expect(items[3]?.text).toBe("No wind forecast: sail step unknown (segments 4–5)");
    expect(sailPlanView(withPlan(plan), "UTC").items[0]?.time).toBe("Mon, Jun 1, 19:00");
  });

  it("writes a shake-out as such and the dusk suggestion as its own line in the zone", () => {
    const plan = schedule({
      carried: [0, 1, 1],
      changes: [
        reefAt(2, { suggestedAtIso: new Date(T0 + H).toISOString(), suggestedSegmentIndex: 1 }),
        reefAt(2, { kind: "shakeOut", fromStep: 1, toStep: 0, reason: "x 2 kn, holding for 2 h" }),
      ],
    });
    const { items } = sailPlanView(withPlan(plan), TZ);
    expect(items[1]?.suggestion).toBe("Suggested at dusk, 13:00 (segment 2): needed from 14:00");
    expect(items[2]?.text).toBe("Shake out to the Full sail");
    expect(items[2]?.reason).toBe("x 2 kn, holding for 2 h");
    for (const i of items) if (i.reason !== "") expect(i.reason.startsWith(i.text)).toBe(false);
    expect(items[2]?.suggestion).toBeNull();
  });
});

describe("Why panel sail line", () => {
  it("names the step and the heel", () => {
    const working =
      segmentRows(assessmentOf([{ startMs: T0, specs: [calm()] }]).departures[0] as Departure, {}, TZ, PS37_PROFILE)[0]?.working ?? [];
    const sail = working.find((w) => w.group === "Sail");
    expect(sail?.value).toMatch(/^Full sail, heeling about \d+°/);
  });

  it('says "heeling over 45°", never "about over 45°"', () => {
    const d = assessmentOf([{ startMs: T0, specs: [calm()] }]).departures[0] as Departure;
    const hard = {
      ...d,
      segments: d.segments.map((s) => ({
        ...s,
        options: s.options.map((o) => ({ ...o, sail: { ...o.sail, stepName: "Full sail", heelRad: 0.9 } })),
      })),
    };
    const sail = segmentRows(hard, {}, TZ, PS37_PROFILE)[0]?.working.find((w) => w.group === "Sail");
    expect(sail?.value).toBe("Full sail, heeling over 45°");
  });

  it("gives the basis reason when there is no heel", () => {
    const d = assessmentOf([{ startMs: T0, specs: [calm()] }]).departures[0] as Departure;
    const motoring = {
      ...d,
      segments: d.segments.map((s) => ({
        ...s,
        options: s.options.map((o) => ({
          ...o,
          sail: {
            ...o.sail,
            step: null,
            stepName: null,
            heelRad: null,
            basis: "motoring" as const,
            reason: "Motoring: under the minimum sailing speed",
          },
        })),
      })),
    };
    const sail = segmentRows(motoring, {}, TZ, PS37_PROFILE)[0]?.working.find((w) => w.group === "Sail");
    expect(sail?.value).toBe("Motoring: under the minimum sailing speed");
  });
});

describe("segmentRows: the current in the working", () => {
  const dep = assessmentOf([{ startMs: T0, specs: [calm(), calm()] }]).departures[0] as Departure;
  const current = {
    setRad: Math.PI / 2,
    driftMps: 0.9,
    source: { stationId: "s1", stationName: "Test Narrows", distanceM: 3704, estimated: false },
  };
  const rows = segmentRows({ ...dep, segments: dep.segments.map((s, i) => (i === 0 ? { ...s, current } : s)) }, {}, TZ, PS37_PROFILE);

  it("shows the station, distance, drift and set on a segment with a current", () => {
    const line = rows[0]?.working.find((w) => w.group === "Current");
    expect(line).toMatchObject({ label: "Current" });
    expect(line?.value).toContain("Test Narrows");
    expect(line?.value).toContain("2 nm");
    expect(line?.value).toContain("1.7 kn");
    expect(line?.value).toContain("setting 90°");
    expect(line?.provenance).toBe("predicted");
  });

  it("shows no such line on a segment without one", () => {
    expect(rows[1]?.working.some((w) => w.group === "Current")).toBe(false);
  });

  it("calls an estimated current an estimate", () => {
    const est = { ...current, source: { ...current.source, estimated: true } };
    const r = segmentRows({ ...dep, segments: dep.segments.map((s) => ({ ...s, current: est })) }, {}, TZ, PS37_PROFILE);
    expect(r[0]?.working.find((w) => w.group === "Current")?.provenance).toMatch(/^estimated/);
  });
});
