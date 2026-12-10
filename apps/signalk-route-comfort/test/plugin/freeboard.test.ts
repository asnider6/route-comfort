import { describe, expect, it } from "vitest";
import { distanceM, initialBearingRad } from "../../src/core/geo";
import type { SegmentReport } from "../../src/core/report";
import type { SailChange } from "../../src/core/sailSchedule";
import type { LatLon } from "../../src/core/types";
import { radToDeg } from "../../src/core/units";
import { createFreeboardWriter, CORRIDOR_HALF_WIDTH_M } from "../../src/plugin/freeboard";
import type { Assessment } from "../../src/plugin/store";
import { assessment, departureOf, NOON_MS } from "../helpers/assessment";
import { HOUR_MS, hazard, rated, segment } from "../helpers/reports";

const D1_MS = NOON_MS;
const D2_MS = NOON_MS + 6 * HOUR_MS;
const D1 = new Date(D1_MS).toISOString();
const D2 = new Date(D2_MS).toISOString();

/** A northbound segment, so its corridor is square to due east and west. */
function seg(
  index: number,
  options: SegmentReport["options"],
  over: Partial<SegmentReport> & { readonly hours?: number } = {},
): SegmentReport {
  const start: LatLon = { lat: 48.1 + index * 0.05, lon: -123.4 };
  const end: LatLon = { lat: 48.15 + index * 0.05, lon: -123.4 };
  const mid: LatLon = { lat: (start.lat + end.lat) / 2, lon: -123.4 };
  return segment(index, { start, end, mid, distanceM: distanceM(start, end), options, ...over });
}

const windy = {
  ...rated({ hazards: [{ ...hazard("warning"), reason: "Wind 31 kn, above the 30 kn warning" }] }),
  onBoard: "A strong wind.",
};
const heelHigh = rated({ heel: "high" });
const swelly = rated({ hazards: [{ ...hazard("caution", "breakingSeas"), reason: "2.4 m swell on the beam is steep" }] });

function withDepartures(routeId: string, first: SegmentReport[], second: SegmentReport[] = []): Assessment {
  return assessment({ routeId, departures: [departureOf(D1_MS, first), departureOf(D2_MS, second)] });
}

interface Call {
  op: "set" | "delete";
  type: string;
  id: string;
  value?: Record<string, unknown>;
}

function fakes() {
  const calls: Call[] = [];
  let saved: Record<string, string[]> = {};
  const resources = {
    set: (type: string, id: string, value: Record<string, unknown>) => Promise.resolve(void calls.push({ op: "set", type, id, value })),
    delete: (type: string, id: string) => Promise.resolve(void calls.push({ op: "delete", type, id })),
  };
  const state = {
    load: () => Promise.resolve(saved),
    save: (v: Record<string, string[]>) => Promise.resolve(void (saved = v)),
  };
  return { calls, resources, state, saved: () => saved };
}

/** Two flagged segments and a quiet one, for the departure at D2. */
const flagged = (): SegmentReport[] => [seg(0, [windy]), seg(1, [rated({})]), seg(2, [swelly])];

/** Draw the second departure of a route whose first departure is `other`. */
const draw = (
  w: ReturnType<typeof createFreeboardWriter>,
  routeId: string,
  segments: SegmentReport[],
  other: SegmentReport[] = [],
): Promise<void> => w.write(withDepartures(routeId, other, segments), D2);

describe("createFreeboardWriter", () => {
  it("writes a note and a region for each flagged segment of the chosen departure only", async () => {
    const f = fakes();
    await draw(createFreeboardWriter(f.resources, f.state), "r1", flagged(), [seg(0, [{ ...windy, onBoard: "other departure" }])]);
    const notes = f.calls.filter((c) => c.type === "notes");
    const regions = f.calls.filter((c) => c.type === "regions");
    expect(notes).toHaveLength(2);
    expect(regions).toHaveLength(2);
    expect(notes.map((n) => n.value?.name)).toEqual(["Safety warning: strong wind", "Safety caution: breaking seas"]);
    expect(String(notes[0]?.value?.description)).toContain("Wind 31 kn, above the 30 kn warning");
    expect(String(regions[0]?.value?.description)).toContain("Wind 31 kn");
    expect(JSON.stringify(f.calls)).not.toContain("other departure");
  });

  it("puts the departure time in the note title", async () => {
    const f = fakes();
    await draw(createFreeboardWriter(f.resources, f.state), "r1", flagged());
    const note = f.calls.find((c) => c.type === "notes");
    expect(note?.value).toMatchObject({
      title: "Safety warning: strong wind (departure 2026-06-02 01:00 UTC)",
      name: "Safety warning: strong wind",
    });
  });

  it("describes a segment by route, departure, position in the route, ETA, the on-board text, hazards and discomfort", async () => {
    const f = fakes();
    const both = {
      ...rated({ hazards: [hazard("warning")], levels: { heel: "high", slamming: "moderate", roll: "low" } }),
      onBoard: "A hard beat.",
    };
    const both2 = {
      ...both,
      hazards: [
        { ...hazard("warning"), reason: "Wind 31 kn" },
        { ...hazard("caution", "breakingSeas"), reason: "Steep swell" },
      ],
    };
    await draw(createFreeboardWriter(f.resources, f.state), "r1", [seg(0, [both2])]);
    const note = f.calls.find((c) => c.type === "notes");
    expect(note?.value?.description).toBe(
      "Shilshole to Neah Bay, departure 2026-06-02 01:00 UTC, segment 1, ETA 2026-06-01 19:00 UTC. A hard beat. " +
        "Hazards: warning: Wind 31 kn; caution: Steep swell. Discomfort: slamming moderate, heel high.",
    );
    // The name carries the worst severity and every kind.
    expect(note?.value?.name).toBe("Safety warning: strong wind, breaking seas");
  });

  it("leaves out the parts a segment does not have", async () => {
    const f = fakes();
    await draw(createFreeboardWriter(f.resources, f.state), "r1", [seg(0, [{ ...heelHigh, onBoard: "Heeled hard." }])]);
    const text = String(f.calls.find((c) => c.type === "notes")?.value?.description);
    expect(text).toBe(
      "Shilshole to Neah Bay, departure 2026-06-02 01:00 UTC, segment 1, ETA 2026-06-01 19:00 UTC. Heeled hard. Discomfort: heel high.",
    );
    expect(text).not.toContain("Hazards");
  });

  it("flags a segment with only high heel, named for the discomfort", async () => {
    const f = fakes();
    await draw(createFreeboardWriter(f.resources, f.state), "r1", [seg(0, [heelHigh])]);
    expect(f.calls.filter((c) => c.type === "notes").map((n) => n.value?.name)).toEqual(["Discomfort high: heel"]);
  });

  it("names every kind of discomfort that is high", async () => {
    const f = fakes();
    await draw(createFreeboardWriter(f.resources, f.state), "r1", [
      seg(0, [rated({ levels: { heel: "high", confusedSea: "high", roll: "moderate" } })]),
    ]);
    expect(f.calls.find((c) => c.type === "notes")?.value?.name).toBe("Discomfort high: heel, confused sea");
  });

  it("does not flag a quiet segment, or one with only moderate discomfort", async () => {
    const f = fakes();
    await draw(createFreeboardWriter(f.resources, f.state), "r1", [
      seg(0, [rated({})]),
      seg(1, [rated({ heel: "moderate", levels: { slamming: "moderate" } })]),
    ]);
    expect(f.calls.filter((c) => c.op === "set")).toEqual([]);
  });

  it("flags a hazard on either tack (the boat sails both), but discomfort only from the recommended option", async () => {
    const f = fakes();
    await draw(createFreeboardWriter(f.resources, f.state), "r1", [seg(0, [windy, rated({})], { recommended: 1 })]);
    const note = f.calls.find((c) => c.op === "set" && c.type === "notes");
    expect(note?.value?.name).toBe("Safety warning: strong wind");
    expect(note?.value?.description).toContain("on the other tack, warning: Wind 31 kn, above the 30 kn warning");
    const g = fakes();
    await draw(createFreeboardWriter(g.resources, g.state), "r1", [seg(0, [heelHigh, rated({})], { recommended: 1 })]);
    expect(g.calls.filter((c) => c.op === "set")).toEqual([]);
  });

  it("puts the note at the segment midpoint", async () => {
    const f = fakes();
    const segs = flagged();
    await draw(createFreeboardWriter(f.resources, f.state), "r1", segs);
    const note = f.calls.find((c) => c.type === "notes");
    expect(note?.value?.position).toEqual({ latitude: segs[0]?.mid.lat, longitude: segs[0]?.mid.lon });
  });

  it("draws a closed corridor ±0.5 nm either side of the segment", async () => {
    const f = fakes();
    const s = flagged()[0];
    await draw(createFreeboardWriter(f.resources, f.state), "r1", flagged());
    const region = f.calls.find((c) => c.type === "regions")?.value as {
      feature: { type: string; geometry: { type: string; coordinates: [number, number][][] } };
    };
    expect(region.feature.type).toBe("Feature");
    expect(region.feature.geometry.type).toBe("Polygon");
    const ring = region.feature.geometry.coordinates[0] ?? [];
    expect(ring).toHaveLength(5);
    expect(ring[4]).toEqual(ring[0]);
    const corner = { lat: ring[0]?.[1] ?? NaN, lon: ring[0]?.[0] ?? NaN };
    const start = s?.start ?? { lat: NaN, lon: NaN };
    expect(CORRIDOR_HALF_WIDTH_M).toBeCloseTo(926, 0);
    expect(distanceM(start, corner)).toBeCloseTo(CORRIDOR_HALF_WIDTH_M, 3);
    // Square to a northbound segment: due west or east.
    expect(Math.abs(radToDeg(initialBearingRad(start, corner)) - 270) % 180).toBeCloseTo(0, 3);
  });

  it("deletes what it wrote for the same route before writing again, and leaves other routes alone", async () => {
    const f = fakes();
    const w = createFreeboardWriter(f.resources, f.state);
    await draw(w, "r1", flagged());
    await draw(w, "r2", flagged());
    const first = f.calls.filter((c) => c.op === "set").slice(0, 4);
    f.calls.length = 0;
    await draw(w, "r1", flagged());
    const deleted = f.calls.filter((c) => c.op === "delete");
    expect(deleted.map((c) => `${c.type}/${c.id}`).sort()).toEqual(first.map((c) => `${c.type}/${c.id}`).sort());
    const lastDelete = Math.max(...f.calls.map((c, i) => (c.op === "delete" ? i : -1)));
    expect(f.calls.findIndex((c) => c.op === "set")).toBeGreaterThan(lastDelete);
    expect(f.saved().r2).toHaveLength(4);
    expect(f.saved().r1).toHaveLength(4);
  });

  it("replaces the first departure with the second when the same route is drawn for another departure", async () => {
    const f = fakes();
    const w = createFreeboardWriter(f.resources, f.state);
    const a = withDepartures("r1", [seg(0, [windy])], flagged());
    await w.write(a, D2);
    const onChart = (): string[] =>
      f.calls.reduce<string[]>(
        (live, c) => (c.op === "set" ? [...live, `${c.type}/${c.id}`] : live.filter((x) => x !== `${c.type}/${c.id}`)),
        [],
      );
    expect(onChart().filter((x) => x.startsWith("notes/"))).toHaveLength(2);
    await w.write(a, D1);
    const notes = onChart().filter((x) => x.startsWith("notes/"));
    expect(notes).toHaveLength(1);
    const kept = f.calls.find((c) => `${c.type}/${c.id}` === notes[0]);
    expect(String(kept?.value?.title)).toContain("departure 2026-06-01 19:00 UTC");
  });

  it("writes nothing when nothing is flagged, but still clears the old set", async () => {
    const f = fakes();
    const w = createFreeboardWriter(f.resources, f.state);
    await draw(w, "r1", flagged());
    f.calls.length = 0;
    await draw(w, "r1", [seg(0, [rated({ heel: "moderate" })]), seg(1, [rated({})])]);
    expect(f.calls.filter((c) => c.op === "set")).toEqual([]);
    expect(f.calls.filter((c) => c.op === "delete")).toHaveLength(4);
    expect(f.saved().r1).toEqual([]);
  });

  describe("sail plan changes", () => {
    const change = (over: Partial<SailChange>): SailChange => ({
      atIso: new Date(D2_MS).toISOString(),
      segmentIndex: 1,
      fromStep: 0,
      toStep: 1,
      kind: "reef",
      reason: "Apparent wind reaches 19 kn",
      suggestedAtIso: null,
      suggestedSegmentIndex: null,
      flags: [],
      ...over,
    });
    const withChanges = (changes: readonly SailChange[]): Assessment => {
      const base = withDepartures("r1", [], [seg(0, [rated({})]), seg(1, [rated({})])]);
      return {
        ...base,
        departures: base.departures.map((d, i) => (i === 1 ? { ...d, sailPlan: { ...d.sailPlan, changes } } : d)),
      };
    };
    const changes = [
      change({
        flags: [
          { kind: "night", text: "at night" },
          { kind: "bigSea", text: "in a 3.4 m sea (rolling moderate)" },
        ],
        suggestedAtIso: "2026-06-02T15:00:00.000Z",
        suggestedSegmentIndex: 0,
      }),
      change({ segmentIndex: 0, fromStep: 1, toStep: 0, kind: "shakeOut", reason: "Wind eased to 12 kn" }),
    ];

    it("writes one note per change at its segment, titled by kind and step", async () => {
      const f = fakes();
      await createFreeboardWriter(f.resources, f.state).write(withChanges(changes), D2);
      const notes = f.calls.filter((c) => c.type === "notes");
      expect(notes.map((n) => n.value?.title)).toEqual(["Reef: First reef", "Shake out: Full sail"]);
      expect(notes[0]?.value).toMatchObject({ position: { latitude: seg(1, []).mid.lat, longitude: -123.4 } });
      expect(notes[1]?.value).toMatchObject({ position: { latitude: seg(0, []).mid.lat, longitude: -123.4 } });
      expect(String(notes[0]?.value?.description)).toBe(
        "Shilshole to Neah Bay, departure 2026-06-02 01:00 UTC, segment 2. 2026-06-02 01:00 UTC. Apparent wind reaches 19 kn. At night; in a 3.4 m sea (rolling moderate). Suggested earlier, at 2026-06-02 15:00 UTC, before dusk.",
      );
      expect(String(notes[1]?.value?.description)).toBe(
        "Shilshole to Neah Bay, departure 2026-06-02 01:00 UTC, segment 1. 2026-06-02 01:00 UTC. Wind eased to 12 kn.",
      );
      expect(f.calls.filter((c) => c.type === "regions")).toEqual([]);
    });

    it("skips a change whose segment is not in the departure, and still writes the others", async () => {
      const f = fakes();
      await createFreeboardWriter(f.resources, f.state).write(withChanges([change({ segmentIndex: 99 }), ...changes]), D2);
      const notes = f.calls.filter((c) => c.type === "notes");
      expect(notes.map((n) => n.value?.title)).toEqual(["Reef: First reef", "Shake out: Full sail"]);
    });

    it("ends a reason that already ends in a full stop with one", async () => {
      const f = fakes();
      await createFreeboardWriter(f.resources, f.state).write(withChanges([change({ reason: "Wind eased to 12 kn." })]), D2);
      const note = f.calls.find((c) => c.type === "notes");
      expect(String(note?.value?.description)).toContain("2026-06-02 01:00 UTC. Wind eased to 12 kn.");
      expect(String(note?.value?.description)).not.toContain("..");
    });

    it("removes them with the other notes on a redraw and on clear", async () => {
      const f = fakes();
      const w = createFreeboardWriter(f.resources, f.state);
      await w.write(withChanges(changes), D2);
      const ids = f.calls.filter((c) => c.type === "notes").map((c) => c.id);
      expect(f.saved().r1).toEqual(ids.map((id) => `notes/${id}`));
      f.calls.length = 0;
      await w.write(withChanges(changes), D2);
      expect(f.calls.filter((c) => c.op === "delete").map((c) => c.id)).toEqual(ids);
      f.calls.length = 0;
      await w.clear("r1");
      expect(f.calls.filter((c) => c.op === "delete")).toHaveLength(2);
      expect(f.saved().r1).toBeUndefined();
    });
  });

  describe("forecast gaps", () => {
    const allUnknown = rated({
      levels: { seasickness: "unknown", slamming: "unknown", roll: "unknown", heel: "unknown", confusedSea: "unknown" },
    });
    const notesOf = (f: ReturnType<typeof fakes>): Call[] => f.calls.filter((c) => c.type === "notes");

    it("draws one note for a run of segments with no forecast, at the run's first segment", async () => {
      const f = fakes();
      const segs = [
        seg(0, [rated({})]),
        seg(1, [], { mode: "noForecast", recommended: -1 }),
        seg(2, [], { mode: "noForecast", recommended: -1 }),
        seg(3, [], { mode: "noForecast", recommended: -1 }),
      ];
      await draw(createFreeboardWriter(f.resources, f.state), "r1", segs);
      const notes = notesOf(f);
      expect(notes).toHaveLength(1);
      expect(notes[0]?.value).toMatchObject({
        name: "Forecast unknown",
        title: "Forecast unknown (departure 2026-06-02 01:00 UTC)",
        position: { latitude: segs[1]?.mid.lat, longitude: segs[1]?.mid.lon },
      });
      expect(String(notes[0]?.value?.description)).toContain("No forecast for 3 h, segments 2–4");
      expect(f.calls.filter((c) => c.type === "regions")).toEqual([]);
    });

    it('draws a note for each separate run, and says "under 1 h" for a short one', async () => {
      const f = fakes();
      const gap = (i: number, hours = 1): SegmentReport => seg(i, [], { mode: "noForecast", recommended: -1, hours });
      await draw(createFreeboardWriter(f.resources, f.state), "r1", [gap(0), seg(1, [rated({})]), gap(2, 0.25)]);
      const text = notesOf(f).map((n) => String(n.value?.description));
      expect(text).toHaveLength(2);
      expect(text[0]).toContain("No forecast for 1 h, segment 1");
      expect(text[1]).toContain("No forecast for under 1 h, segment 3");
    });

    it("gives a gap beside a hazard segment both notes", async () => {
      const f = fakes();
      await draw(createFreeboardWriter(f.resources, f.state), "r1", [seg(0, [windy]), seg(1, [], { mode: "noForecast", recommended: -1 })]);
      expect(
        notesOf(f)
          .map((n) => String(n.value?.name))
          .sort(),
      ).toEqual(["Forecast unknown", "Safety warning: strong wind"]);
    });

    it("counts a segment whose every discomfort kind is unknown, with no hazard, as a gap", async () => {
      const f = fakes();
      await draw(createFreeboardWriter(f.resources, f.state), "r1", [
        seg(0, [allUnknown]),
        seg(1, [rated({ levels: { heel: "unknown" } })]),
      ]);
      expect(notesOf(f).map((n) => n.value?.name)).toEqual(["Forecast unknown"]);
      expect(String(notesOf(f)[0]?.value?.description)).toContain("segment 1");
    });

    it("does not call a segment with a hazard a gap, even when its discomfort is unknown", async () => {
      const f = fakes();
      await draw(createFreeboardWriter(f.resources, f.state), "r1", [seg(0, [{ ...allUnknown, hazards: [hazard("caution")] }])]);
      expect(notesOf(f).map((n) => n.value?.name)).toEqual(["Safety caution: strong wind"]);
    });

    it("replaces and clears gap notes with the others", async () => {
      const f = fakes();
      const w = createFreeboardWriter(f.resources, f.state);
      await draw(w, "r1", [seg(0, [], { mode: "noForecast", recommended: -1 })]);
      expect(f.saved().r1).toHaveLength(1);
      await draw(w, "r1", [seg(0, [rated({})])]);
      expect(f.calls.filter((c) => c.op === "delete")).toHaveLength(1);
      expect(f.saved().r1).toEqual([]);
      await draw(w, "r1", [seg(0, [], { mode: "noForecast", recommended: -1 })]);
      f.calls.length = 0;
      await w.clear("r1");
      expect(f.calls.filter((c) => c.op === "delete")).toHaveLength(1);
      expect(f.saved().r1).toBeUndefined();
    });
  });

  it("refuses a departure the assessment does not hold, before it deletes anything", async () => {
    const f = fakes();
    const w = createFreeboardWriter(f.resources, f.state);
    await draw(w, "r1", flagged());
    f.calls.length = 0;
    await expect(w.write(withDepartures("r1", [], flagged()), "2030-01-01T00:00:00.000Z")).rejects.toThrow(
      /no departure at 2030-01-01T00:00:00.000Z/i,
    );
    expect(f.calls).toEqual([]);
  });

  it("carries on when an old resource is already gone", async () => {
    const f = fakes();
    const w = createFreeboardWriter(f.resources, f.state);
    await draw(w, "r1", flagged());
    f.resources.delete = () => Promise.reject(Object.assign(new Error("gone"), { code: "ENOENT" }));
    await draw(w, "r1", flagged());
    expect(f.calls.filter((c) => c.op === "set")).toHaveLength(8);
  });

  it("only ever touches notes and regions", async () => {
    const f = fakes();
    const w = createFreeboardWriter(f.resources, f.state);
    await draw(w, "r1", flagged());
    await draw(w, "r1", flagged());
    expect(new Set(f.calls.map((c) => c.type))).toEqual(new Set(["notes", "regions"]));
  });

  it("keeps track of every set when two writes run at once", async () => {
    const f = fakes();
    // Slow resources, so two writes interleave.
    const slow = f.resources.set;
    f.resources.set = (t, id, v) => new Promise((r) => setTimeout(r, 1)).then(() => slow(t, id, v));
    const w = createFreeboardWriter(f.resources, f.state);
    await Promise.all([draw(w, "r1", flagged()), draw(w, "r2", flagged())]);
    expect(f.saved().r1).toHaveLength(4);
    expect(f.saved().r2).toHaveLength(4);
  });

  it("two writes of the same route leave only the last set", async () => {
    const f = fakes();
    const w = createFreeboardWriter(f.resources, f.state);
    await Promise.all([draw(w, "r1", flagged()), draw(w, "r1", flagged())]);
    const live = new Set(f.calls.filter((c) => c.op === "set").map((c) => `${c.type}/${c.id}`));
    for (const c of f.calls.filter((x) => x.op === "delete")) live.delete(`${c.type}/${c.id}`);
    expect([...live].sort()).toEqual([...(f.saved().r1 ?? [])].sort());
  });

  it("records what it wrote before a failure, so the next run removes it", async () => {
    const f = fakes();
    const ok = f.resources.set;
    let n = 0;
    f.resources.set = (t, id, v) => (++n === 3 ? Promise.reject(new Error("provider down")) : ok(t, id, v));
    const w = createFreeboardWriter(f.resources, f.state);
    await expect(draw(w, "r1", flagged())).rejects.toThrow("provider down");
    expect(f.saved().r1).toHaveLength(2);
  });

  it('keeps refs it could not delete for a reason other than "already gone"', async () => {
    const f = fakes();
    const w = createFreeboardWriter(f.resources, f.state);
    await draw(w, "r1", flagged());
    const old = [...(f.saved().r1 ?? [])];
    f.resources.delete = () => Promise.reject(new Error("provider unavailable"));
    await draw(w, "r1", flagged());
    expect(f.saved().r1).toEqual(expect.arrayContaining(old));
    expect(f.saved().r1).toHaveLength(8);
  });

  it("never deletes anything but notes and regions, whatever the saved state says", async () => {
    const f = fakes();
    await f.state.save({ r1: ["routes/1f3c5a3e-0000-4000-8000-000000000000", "notes/../x", "regions"] });
    await draw(createFreeboardWriter(f.resources, f.state), "r1", []);
    expect(f.calls).toEqual([]);
  });

  it("never writes a Course API or navigation.course path, nor NaN or undefined, into a note", async () => {
    const f = fakes();
    await draw(createFreeboardWriter(f.resources, f.state), "r1", [...flagged(), seg(3, [heelHigh])]);
    const text = JSON.stringify(f.calls);
    expect(text).not.toMatch(/navigation\.course|vessels\/self\/navigation|\/course\//);
    expect(text).not.toMatch(/NaN|undefined/);
  });

  it("clears a route's flags", async () => {
    const f = fakes();
    const w = createFreeboardWriter(f.resources, f.state);
    await draw(w, "r1", flagged());
    f.calls.length = 0;
    await w.clear("r1");
    expect(f.calls.filter((c) => c.op === "delete")).toHaveLength(4);
    expect(f.calls.filter((c) => c.op === "set")).toEqual([]);
    expect(f.saved().r1).toBeUndefined();
  });
});
