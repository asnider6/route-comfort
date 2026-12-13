// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/preact";
import { afterEach, describe, expect, it } from "vitest";
import { resolveBoat } from "@route-comfort/boat";
import { summarizeDeparture, withTimeDifferences, type DepartureSummary } from "../../src/core/departure";
import { DEFAULT_LIMITS, type Limits } from "../../src/core/limits";
import type { Assessment } from "../../src/plugin/store";
import type { Here } from "../../src/plugin/here";
import type { Survey, SurveyCell } from "../../src/plugin/survey";
import type { Api, AssessBody, RouteChoice, SurveyBody } from "../../web/api";
import { LIMITS_KEY } from "../../web/limitsStore";
import { defaultDepartureInputs } from "../../web/view";
import { App } from "../../web/components/App";
import { DepartureCards } from "../../web/components/DepartureCards";
import { DiscomfortStrip } from "../../web/components/DiscomfortStrip";
import type { Departure } from "../../web/view";
import { hazard } from "../helpers/reports";
import { assessmentOf, calm, H, rated, run, T0, TZ } from "../helpers/web";

afterEach(cleanup);

const NOW = Date.parse("2026-12-03T14:20:00Z"); // 06:20 in Seattle
const ADVISORY =
  "Advisory only. Based on the Open-Meteo forecast: meteofrance_wave run 2026-12-03 00:00 UTC, " +
  "gfs_seamless run about 2026-12-03 06:00 UTC. Thresholds are provisional rules of thumb.";
const PORT_TEXT = "Port tack: heeled over in a short sea.";
const STARBOARD_TEXT = "Starboard tack: broad reach in a following sea.";

const port = { ...rated({ tack: "port", longerTack: false, levels: { roll: "moderate" } }), onBoard: PORT_TEXT };
const starboard = { ...rated({ tack: "starboard", hazards: [hazard("warning", "broaching")] }), onBoard: STARBOARD_TEXT };

function result(): Assessment {
  return assessmentOf(
    [
      // Stored latest first: the page must show them in time order.
      { startMs: T0 + 6 * H, specs: [calm()] },
      { startMs: T0, specs: [calm(), [starboard, port], "noForecast", rated({ heel: "high" })] },
    ],
    { advisory: ADVISORY, warnings: ["Polar Management is not installed: the boat sails at the fixed 5.0 kn"] },
  );
}

function memoryStorage(initial: Readonly<Record<string, string>> = {}) {
  const items = new Map(Object.entries(initial));
  const sets: (readonly [string, string])[] = [];
  const storage: Pick<Storage, "getItem" | "setItem"> = {
    getItem: (k) => items.get(k) ?? null,
    setItem: (k, v) => {
      items.set(k, v);
      sets.push([k, v]);
    },
  };
  return { storage, sets };
}

const HERE_ACTIVE: Here = {
  position: { lat: 47.6, lon: -122.4 },
  activeRoute: { routeId: "r2", name: "Neah Bay to Newport", reverse: false, nextPoint: null },
};

const ROUTES: RouteChoice[] = [
  { id: "r1", name: "Shilshole to Neah Bay" },
  { id: "r2", name: "Neah Bay to Newport" },
];

interface Calls {
  readonly assess: AssessBody[];
  readonly show: (readonly [string, string])[];
  readonly clear: string[];
}

function fakeApi(over: Partial<Api> = {}, chartDrawing: boolean | Error = false): { api: Api; calls: Calls; a: Assessment } {
  const a = result();
  const calls: { assess: AssessBody[]; show: (readonly [string, string])[]; clear: string[] } = { assess: [], show: [], clear: [] };
  const api: Api = {
    listRoutes: () => Promise.resolve(ROUTES),
    assess: (body) => {
      calls.assess.push(body);
      return Promise.resolve(a);
    },
    survey: () => Promise.reject(new Error("not used")),
    here: () => Promise.reject(new Error("not used")),
    getAssessment: () => Promise.reject(new Error("not used")),
    capabilities: () =>
      chartDrawing instanceof Error ? Promise.reject(chartDrawing) : Promise.resolve({ chartDrawing, fallbackSpeedMps: null }),
    showOnChart: (id, departureIso) => {
      calls.show.push([id, departureIso]);
      return Promise.resolve();
    },
    clearChart: (routeId) => {
      calls.clear.push(routeId);
      return Promise.resolve();
    },
    ...over,
  };
  return { api, calls, a };
}

async function runAssessment(api: Api): Promise<void> {
  render(<App api={api} nowMs={NOW} now={() => NOW} timeZone={TZ} storage={memoryStorage().storage} />);
  await screen.findByRole("option", { name: "Shilshole to Neah Bay" });
  fireEvent.click(screen.getByRole("button", { name: "Run assessment" }));
  await screen.findByRole("list", { name: "Departures" });
}

describe("App", () => {
  it("runs the chosen route with the prefilled departures, from the next whole hour", async () => {
    const { api, calls } = fakeApi();
    await runAssessment(api);
    expect(calls.assess).toEqual([
      {
        routeId: "r1",
        departures: ["2026-12-03T15:00:00.000Z", "2026-12-03T21:00:00.000Z", "2026-12-04T03:00:00.000Z", "2026-12-04T15:00:00.000Z"],
      },
    ]);
  });

  it("shows the advisory with the forecast models and run times, and any warnings", async () => {
    await runAssessment(fakeApi().api);
    const banner = screen.getByRole("region", { name: "Advisory" });
    expect(banner.textContent).toContain("meteofrance_wave run 2026-12-03 00:00 UTC");
    expect(banner.textContent).toContain("gfs_seamless run about 2026-12-03 06:00 UTC");
    expect(banner.textContent).toContain("Polar Management is not installed");
  });

  it("shows the departure cards in time order, the earliest selected, each with its headline", async () => {
    const { api, a } = fakeApi();
    await runAssessment(api);
    const list = screen.getByRole("list", { name: "Departures" });
    const cards = within(list)
      .getAllByRole("button")
      .filter((b) => b.hasAttribute("aria-pressed"));
    expect(cards.map((c) => c.textContent)).toEqual([
      expect.stringContaining("Mon, Jun 1, 12:00"),
      expect.stringContaining("Mon, Jun 1, 18:00"),
    ]);
    expect(cards.map((c) => c.getAttribute("aria-pressed"))).toEqual(["true", "false"]);
    expect(cards[0]?.textContent).toContain(a.departures[1]?.summary.headline);
    expect(cards[0]?.textContent).toContain("Safety warning");
    expect(cards[0]?.textContent).toContain("Forecast gaps");
    expect(cards[0]?.textContent).toContain("Heel: 1 h high");
    expect(cards[1]?.textContent).toContain("Quickest of these departures");
    expect(cards[0]?.textContent).toContain("Slower by");
    expect(cards.map((c) => c.textContent).join(" ")).not.toMatch(/Hazards|Slower by\s*fastest/);
    expect(within(screen.getByRole("table", { name: "Segments" })).getAllByRole("row")).toHaveLength(5); // header + 4
  });

  it("marks a card with a hazard, and shows its safety badge as neutral grey when there is none", async () => {
    await runAssessment(fakeApi().api);
    const list = screen.getByRole("list", { name: "Departures" });
    const items = list.querySelectorAll("li");
    expect(items[0]?.classList.contains("has-hazard")).toBe(true);
    expect(items[1]?.classList.contains("has-hazard")).toBe(false);
    expect(items[0]?.querySelector(".badge-warning")?.textContent).toBe("Safety warning");
    expect(items[1]?.querySelector(".badge-none")?.textContent).toBe("No hazards found");
  });

  it("shows the table's columns and each segment's on-board text, safety and discomfort without opening anything", async () => {
    await runAssessment(fakeApi().api);
    const table = screen.getByRole("table", { name: "Segments" });
    expect(
      within(table)
        .getAllByRole("columnheader")
        .map((h) => h.textContent),
    ).toEqual(["#", "ETA", "Leg", "Tack", "On board", "Safety", "Discomfort", "Why"]);
    expect(within(table).getByText(STARBOARD_TEXT)).toBeTruthy();
    expect(within(table).getByText("Safety warning: broaching")).toBeTruthy();
    expect(within(table).getByText("Heel: high")).toBeTruthy();
  });

  it("shows a segment past the forecast as unknown, in words", async () => {
    await runAssessment(fakeApi().api);
    const row = within(screen.getByRole("table", { name: "Segments" })).getAllByRole("row")[3] as HTMLElement;
    expect(row.textContent).toContain("No forecast");
    expect(row.textContent.toLowerCase()).toContain("unknown");
    expect(row.querySelector(".level-unknown")).not.toBeNull();
    expect(row.querySelector(".safety-unknown")).not.toBeNull();
    expect(row.querySelector(".level-none")).toBeNull();
    expect(row.textContent).not.toContain("Unknown: no forecast");
  });

  it('opens the working with "Why": grouped lines with their provenance, and the notes', async () => {
    await runAssessment(fakeApi().api);
    const table = screen.getByRole("table", { name: "Segments" });
    expect(within(table).queryByText("Roll period")).toBeNull();
    fireEvent.click(within(table).getByRole("button", { name: "Why for segment 1" }));
    expect(within(table).getByText("Roll period")).toBeTruthy();
    expect(table.textContent).toContain("estimated");
    expect(within(table).getByText("Wind")).toBeTruthy();
    fireEvent.click(within(table).getByRole("button", { name: "Why for segment 1" }));
    expect(within(table).queryByText("Roll period")).toBeNull();
  });

  it('shows a current in the working under "Current", for the segment that has one only', async () => {
    const base = assessmentOf([{ startMs: T0, specs: [calm(), calm()] }]);
    const [first, ...others] = base.departures[0]?.segments ?? [];
    const current = {
      setRad: Math.PI / 2,
      driftMps: 1,
      source: { stationId: "PCT1", stationName: "Point Wilson", distanceM: 1852, estimated: false },
    };
    const withCurrent: Assessment = {
      ...base,
      departures: base.departures.map((d) => ({ ...d, segments: first === undefined ? [] : [{ ...first, current }, ...others] })),
    };
    await runAssessment(fakeApi({ assess: () => Promise.resolve(withCurrent) }).api);
    const table = screen.getByRole("table", { name: "Segments" });
    fireEvent.click(within(table).getByRole("button", { name: "Why for segment 1" }));
    expect(within(table).getByRole("heading", { name: "Current" })).toBeTruthy();
    expect(table.textContent).toContain("Point Wilson, 1 nm away: 1.9 kn setting 90°");
    fireEvent.click(within(table).getByRole("button", { name: "Why for segment 2" }));
    expect(within(table).getAllByRole("heading", { name: "Current" })).toHaveLength(1);
  });

  it("switching a segment's tack shows the other tack's text, safety and discomfort", async () => {
    await runAssessment(fakeApi().api);
    const table = screen.getByRole("table", { name: "Segments" });
    expect(within(table).getByText(STARBOARD_TEXT)).toBeTruthy();
    fireEvent.click(within(table).getByRole("button", { name: "Switch tack on segment 2" }));
    expect(within(table).getByText(PORT_TEXT)).toBeTruthy();
    expect(within(table).queryByText(STARBOARD_TEXT)).toBeNull();
    expect(within(table).queryByText("Safety warning: broaching")).toBeNull();
    expect(within(table).getByText("Rolling: moderate")).toBeTruthy();
    // The boat sails both tacks: the hazard on the tack not shown stays in view, with its reason.
    expect(within(table).getByText("On the other tack: warning: broaching: r")).toBeTruthy();
  });

  it("names the route and run the results belong to", async () => {
    await runAssessment(fakeApi().api);
    expect(screen.getByRole("heading", { level: 2 }).textContent).toBe("Shilshole to Neah Bay, assessed Wed, Dec 2, 16:00");
  });

  it("does not leave an earlier result on screen when a re-run fails", async () => {
    const { api } = fakeApi();
    await runAssessment(api);
    api.assess = () => Promise.reject(new Error("Forecast unavailable"));
    fireEvent.click(screen.getByRole("button", { name: "Run assessment" }));
    await screen.findByRole("alert");
    expect(screen.queryByRole("list", { name: "Departures" })).toBeNull();
    expect(screen.queryByRole("table", { name: "Segments" })).toBeNull();
  });

  it("hides the old result when another route is chosen", async () => {
    await runAssessment(fakeApi().api);
    fireEvent.change(screen.getByRole("combobox", { name: "Route" }), { target: { value: "r2" } });
    expect(screen.queryByRole("list", { name: "Departures" })).toBeNull();
  });

  it("credits Open-Meteo and the model providers, with a link", async () => {
    await runAssessment(fakeApi().api);
    const credit = screen.getByRole("contentinfo");
    expect(credit.textContent).toContain("CC BY 4.0");
    expect(credit.textContent).toContain("Météo-France (meteofrance_wave)");
    expect(within(credit).getByRole("link", { name: "Open-Meteo.com" }).getAttribute("href")).toBe("https://open-meteo.com/");
  });

  it("draws the discomfort strip, five lanes, for the selected departure", async () => {
    await runAssessment(fakeApi().api);
    const strip = screen.getByRole("figure", { name: "Discomfort over time" });
    expect(strip.querySelectorAll("svg.lane:not(.sail-lane)")).toHaveLength(5);
    expect(strip.querySelectorAll(".hazard-mark")).toHaveLength(1);
  });

  it("shows an error from the plugin instead of swallowing it", async () => {
    const { api } = fakeApi({ assess: () => Promise.reject(new Error("Route r1 has fewer than two distinct points")) });
    render(<App api={api} nowMs={NOW} now={() => NOW} timeZone={TZ} storage={memoryStorage().storage} />);
    await screen.findByRole("option", { name: "Shilshole to Neah Bay" });
    fireEvent.click(screen.getByRole("button", { name: "Run assessment" }));
    expect((await screen.findByRole("alert")).textContent).toContain("Route r1 has fewer than two distinct points");
    expect(screen.getByRole("button", { name: "Run assessment" }).hasAttribute("disabled")).toBe(false);
  });

  it("switching mode clears the error", async () => {
    const { api } = fakeApi({ assess: () => Promise.reject(new Error("Forecast unavailable")) });
    render(<App api={api} nowMs={NOW} now={() => NOW} timeZone={TZ} storage={memoryStorage().storage} />);
    await screen.findByRole("option", { name: "Shilshole to Neah Bay" });
    fireEvent.click(screen.getByRole("button", { name: "Run assessment" }));
    await screen.findByRole("alert");
    fireEvent.click(screen.getByRole("button", { name: "Compare routes" }));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("shows an error when the routes cannot be loaded", async () => {
    render(
      <App
        api={fakeApi({ listRoutes: () => Promise.reject(new Error("The server answered 500")) }).api}
        nowMs={NOW}
        now={() => NOW}
        timeZone={TZ}
        storage={memoryStorage().storage}
      />,
    );
    expect((await screen.findByRole("alert")).textContent).toContain("The server answered 500");
  });

  it("sends no departures when all are removed, so the plugin uses its own offsets", async () => {
    const { api, calls } = fakeApi();
    render(<App api={api} nowMs={NOW} now={() => NOW} timeZone={TZ} storage={memoryStorage().storage} />);
    await screen.findByRole("option", { name: "Shilshole to Neah Bay" });
    const removeButtons = (): HTMLElement[] => screen.queryAllByRole("button", { name: /Remove departure/ });
    while (removeButtons().length > 0) fireEvent.click(removeButtons()[0] as HTMLElement);
    fireEvent.click(screen.getByRole("button", { name: "Run assessment" }));
    await screen.findByRole("list", { name: "Departures" });
    expect(calls.assess).toEqual([{ routeId: "r1" }]);
  });
});

describe("chart buttons", () => {
  const chartButtons = (): HTMLElement[] => screen.queryAllByRole("button", { name: /on chart|from chart/i });

  it("draws the clicked card’s departure on the chart and says which one is there", async () => {
    const { api, calls, a } = fakeApi({}, true);
    await runAssessment(api);
    const shows = await screen.findAllByRole("button", { name: /Show on chart/ });
    expect(shows).toHaveLength(2);
    fireEvent.click(shows[1] as HTMLElement);
    await waitFor(() => expect(calls.show).toEqual([[a.id, new Date(T0 + 6 * H).toISOString()]]));
    expect((await screen.findByRole("status")).textContent).toContain("Mon, Jun 1, 18:00");
  });

  it("keeps saying what is on the chart through a new run, and that it is from an earlier one", async () => {
    const first = fakeApi({}, true);
    let runs = 0;
    const { api } = fakeApi(
      {
        assess: () => {
          runs += 1;
          return Promise.resolve(runs === 1 ? first.a : { ...first.a, id: "another-run" });
        },
      },
      true,
    );
    await runAssessment(api);
    fireEvent.click((await screen.findAllByRole("button", { name: /Show on chart/ }))[0] as HTMLElement);
    expect((await screen.findByRole("status")).textContent).toBe("On the chart: departure Mon, Jun 1, 12:00.");
    fireEvent.click(screen.getByRole("button", { name: "Run assessment" }));
    await waitFor(() => expect(runs).toBe(2));
    await waitFor(() =>
      expect(screen.getByRole("status").textContent).toBe("On the chart: departure Mon, Jun 1, 12:00 (from an earlier run)."),
    );
  });

  it("clears the route from the chart", async () => {
    const { api, calls } = fakeApi({}, true);
    await runAssessment(api);
    fireEvent.click(await screen.findByRole("button", { name: "Clear from chart" }));
    await waitFor(() => expect(calls.clear).toEqual(["route-a"]));
  });

  it("shows no chart buttons when drawing is off", async () => {
    await runAssessment(fakeApi({}, false).api);
    await waitFor(() => expect(screen.getByRole("table", { name: "Segments" })).toBeTruthy());
    expect(chartButtons()).toHaveLength(0);
  });

  it("shows no chart buttons, and does not crash, when the capabilities call fails", async () => {
    await runAssessment(fakeApi({}, new Error("The server answered 404")).api);
    expect(screen.getByRole("table", { name: "Segments" })).toBeTruthy();
    expect(chartButtons()).toHaveLength(0);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("shows a failed draw in the alert", async () => {
    const { api } = fakeApi({ showOnChart: () => Promise.reject(new Error("Freeboard writing is off")) }, true);
    await runAssessment(api);
    fireEvent.click((await screen.findAllByRole("button", { name: /Show on chart/ }))[0] as HTMLElement);
    expect((await screen.findByRole("alert")).textContent).toContain("Freeboard writing is off");
  });
});

describe("boat figures", () => {
  const conflicted = resolveBoat({
    settings: { loaM: 11.25, draftM: 1.68 },
    signalK: { draftM: { value: 1.42, path: "environment.depth offsets" } },
    model: null,
    assumedGmM: 1,
  });

  it("says what is estimated and lists where each figure came from, closed when there is no conflict", async () => {
    await runAssessment(fakeApi().api);
    const banner = screen.getByRole("region", { name: "Advisory" });
    expect(banner.textContent).toContain("Using estimates for: roll period.");
    const disclosure = banner.querySelector("details");
    expect(disclosure?.querySelector("summary")?.textContent).toBe("Boat figures");
    expect(disclosure?.hasAttribute("open")).toBe(false);
    expect(disclosure?.textContent).toContain("Roll period");
  });

  it("opens the boat figures by default when two sources disagree", async () => {
    const { api, a } = fakeApi();
    api.assess = () => Promise.resolve({ ...a, boat: conflicted });
    await runAssessment(api);
    const disclosure = screen.getByRole("region", { name: "Advisory" }).querySelector("details");
    expect(disclosure?.hasAttribute("open")).toBe(true);
    expect(disclosure?.textContent).toContain("Draft: settings 1.68 m, Signal K environment.depth offsets 1.42 m");
  });
});

/** The strip over these segments with the default sail plan's lane. */
const strip = (segments: Departure["segments"], step = 0) => {
  const d = assessmentOf([{ startMs: T0, specs: [calm()] }]).departures[0] as Departure;
  return (
    <DiscomfortStrip
      departure={{ ...d, segments, sailPlan: { ...d.sailPlan, carried: segments.map(() => step) } }}
      limits={DEFAULT_LIMITS}
      timeZone={TZ}
    />
  );
};

describe("DiscomfortStrip", () => {
  it("renders five lanes, each cell titled with its level, and an unknown cell in words", () => {
    const { container } = render(strip(run(T0, [rated({ heel: "moderate" }), "noForecast"])));
    expect(container.querySelectorAll("svg.lane:not(.sail-lane)")).toHaveLength(5);
    const heel = container.querySelector('svg.lane[data-kind="heel"]');
    expect(heel?.querySelector(".level-moderate title")?.textContent).toBe("Heel: moderate");
    expect(heel?.querySelector(".level-unknown title")?.textContent).toBe("Heel: unknown");
  });

  it("gives each lane a spoken summary of its levels by segment", () => {
    const { container } = render(strip(run(T0, [rated({ heel: "low" }), rated({ heel: "low" }), rated({ heel: "high" })])));
    expect(container.querySelector('svg.lane[data-kind="heel"]')?.getAttribute("aria-label")).toBe(
      "Heel by segment: segments 1–2 low, 3 high",
    );
  });

  it("gives low, moderate, high and unknown each a pattern of its own, beyond fill colour", () => {
    const { container } = render(strip(run(T0, [rated({ levels: { heel: "low", roll: "moderate", slamming: "high" } }), "noForecast"])));
    expect(container.querySelectorAll('svg.lane[data-kind="heel"] .cell-low')).toHaveLength(1);
    expect(container.querySelectorAll('svg.lane[data-kind="roll"] .cell-moderate')).toHaveLength(1);
    expect(container.querySelectorAll('svg.lane[data-kind="slamming"] .cell-high')).toHaveLength(1);
    expect(container.querySelectorAll('svg.lane[data-kind="heel"] .level-unknown .cell')).toHaveLength(1);
    expect(
      container.querySelector(
        'svg.lane[data-kind="seasickness"] .cell-low, svg.lane[data-kind="seasickness"] .cell-moderate, svg.lane[data-kind="seasickness"] .cell-high',
      ),
    ).toBeNull();
  });

  it("hatches the hazard lane over a forecast gap, so it never looks checked and clear", () => {
    const { container } = render(strip(run(T0, [calm(), "noForecast", rated({ hazards: [hazard("warning")] })])));
    const gap = container.querySelector("svg.hazard-lane .hazard-gap");
    expect(gap?.querySelector("title")?.textContent).toBe("Hazards: unknown");
    expect(container.querySelectorAll("svg.hazard-lane .hazard-gap")).toHaveLength(1);
    expect(container.querySelectorAll("svg.hazard-lane .hazard-mark")).toHaveLength(1);
    expect(container.querySelector("svg.hazard-lane")?.getAttribute("aria-label")).toBe(
      "Hazards by segment: 1 none, 2 unknown, 3 warning strong wind",
    );
  });

  it("draws the lanes without a stretching viewBox, so patterns keep their size at any width", () => {
    const { container } = render(strip(run(T0, [calm(), rated({ heel: "high" })])));
    for (const svg of container.querySelectorAll("svg.lane, svg.hazard-lane")) {
      expect(svg.getAttribute("viewBox")).toBeNull();
      expect(svg.getAttribute("preserveAspectRatio")).toBeNull();
    }
    const cells = [...container.querySelectorAll('svg.lane[data-kind="heel"] .cell')];
    expect(cells.map((c) => [c.getAttribute("x"), c.getAttribute("width")])).toEqual([
      ["0.000%", "50.000%"],
      ["50.000%", "50.000%"],
    ]);
  });

  it('names every pattern in a legend, with plain "unknown"', () => {
    const { container } = render(strip(run(T0, [calm()])));
    const items = [...container.querySelectorAll('.legend[aria-label="Levels"] li')].map((li) => li.textContent.trim());
    expect(items).toEqual(["none", "low (top line)", "moderate (diagonal lines)", "high (dots)", "unknown (crosshatch)"]);
    expect(container.textContent).not.toContain("no forecast");
  });
});

describe("DiscomfortStrip sail lane", () => {
  it("draws a cell per segment titled with its step, with a legend of patterns in words", () => {
    const { container } = render(strip(run(T0, [calm(), "noForecast"])));
    const lane = container.querySelector("svg.sail-lane");
    expect(lane?.getAttribute("aria-label")).toBe("Sail by segment: segments 1–2 Full sail");
    expect(lane?.querySelector(".sail-0 title")?.textContent).toBe("Sail plan: Full sail");
    const items = [...container.querySelectorAll('.legend[aria-label="Sail steps"] li')].map((li) => li.textContent.trim());
    expect(container.querySelector('.strip-scroll .legend[aria-label="Sail steps"]')).toBeNull();
    expect(container.querySelector('figcaption .legend[aria-label="Sail steps"]')).not.toBeNull();
    expect(items).toEqual([
      "Full sail (plain)",
      "First reef (bottom line)",
      "Second reef (stripes)",
      "Second reef, headsail reduced (grid)",
      "Third reef or storm jib (solid)",
      "motoring (empty)",
    ]);
    const patterns = items.map((t) => /\(([^)]*)\)$/.exec(t)?.[1]);
    expect(new Set(patterns).size).toBe(items.length);
    expect(container.querySelector(".sail-lane .cell-sail-grid")).toBeNull();
  });
});

describe("DiscomfortStrip deepest sail step", () => {
  it("draws the grid pattern on a cell carrying the fourth step, with its title", () => {
    const { container } = render(strip(run(T0, [calm()]), 3));
    const cell = container.querySelector(".sail-lane .sail-3");
    expect(cell?.querySelector("title")?.textContent).toBe("Sail plan: Second reef, headsail reduced");
    expect(cell?.querySelector("rect.cell-sail-grid")).not.toBeNull();
  });

  it("draws the fifth step, the default storm step, solid: the most ink, so the deepest step stands out", () => {
    const { container } = render(strip(run(T0, [calm()]), 4));
    const cell = container.querySelector(".sail-lane .sail-4");
    expect(cell?.querySelector("title")?.textContent).toBe("Sail plan: Third reef or storm jib");
    expect(cell?.querySelectorAll("rect")).toHaveLength(1);
  });

  it("draws a sixth step solid with a light centre line, so it differs from the fifth", () => {
    const { container } = render(strip(run(T0, [calm()]), 5));
    const cell = container.querySelector(".sail-lane .sail-5");
    expect(cell?.querySelector("rect.cell-sail-centre")).not.toBeNull();
    expect(container.querySelector(".sail-lane .sail-4")).toBeNull();
  });
});

describe("DepartureCards with nothing to show", () => {
  it("says so rather than rendering an empty list", () => {
    const { container } = render(
      <DepartureCards cards={[]} selected={null} onSelect={() => undefined} chartDrawing={false} onShowOnChart={() => undefined} />,
    );
    expect(container.textContent).toBe("No departures to show");
    expect(container.querySelector("ol")).toBeNull();
  });
});

describe("From here", () => {
  const open = async (api: Api, storage = memoryStorage()) => {
    render(<App api={api} nowMs={NOW} now={() => NOW} timeZone={TZ} storage={storage.storage} />);
    await screen.findByRole("option", { name: "Shilshole to Neah Bay" });
    return storage;
  };

  it("opens on From here when a route is active", async () => {
    await open(fakeApi({ here: () => Promise.resolve(HERE_ACTIVE) }).api);
    await screen.findByRole("button", { name: "Run from here" });
    expect(screen.getByRole("button", { name: "From here" }).getAttribute("aria-pressed")).toBe("true");
  });

  it("opens on Plan a departure without one", async () => {
    await open(fakeApi({ here: () => Promise.resolve({ position: null, activeRoute: null }) }).api);
    expect(screen.getByRole("button", { name: "Plan a departure" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("button", { name: "Run assessment" })).toBeTruthy();
  });

  it("opens on Plan a departure when the boat cannot be read", async () => {
    await open(fakeApi({ here: () => Promise.reject(new Error("no")) }).api);
    expect(screen.getByRole("button", { name: "Plan a departure" }).getAttribute("aria-pressed")).toBe("true");
  });

  it("waits for the boat before showing the inputs", async () => {
    render(
      <App
        api={fakeApi({ here: () => new Promise<Here>(() => undefined) }).api}
        nowMs={NOW}
        now={() => NOW}
        timeZone={TZ}
        storage={memoryStorage().storage}
      />,
    );
    await screen.findByText("Reading the boat…");
    expect(screen.queryByRole("button", { name: "Run assessment" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Run from here" })).toBeNull();
  });

  it("choosing Plan a departure shows its inputs even when the boat never answers", async () => {
    render(
      <App
        api={fakeApi({ here: () => new Promise<Here>(() => undefined) }).api}
        nowMs={NOW}
        now={() => NOW}
        timeZone={TZ}
        storage={memoryStorage().storage}
      />,
    );
    await screen.findByText("Reading the boat…");
    fireEvent.click(screen.getByRole("button", { name: "Plan a departure" }));
    expect(await screen.findByRole("button", { name: "Run assessment" })).toBeTruthy();
  });

  it("summarises the limits in one line that follows a change", async () => {
    await open(fakeApi({ here: () => Promise.resolve(HERE_ACTIVE) }).api);
    expect(screen.getByText(/^Limits this trip: Hazards: none · /).textContent).toMatch(/Heel: up to moderate/);
    fireEvent.change(screen.getByLabelText("Heel"), { target: { value: "any" } });
    expect(screen.getByText(/^Limits this trip: /).textContent).toMatch(/Heel: any/);
  });

  it("offers the active route by name when the route list lacks it, and sends no route for it", async () => {
    const { api, calls } = fakeApi({
      here: () =>
        Promise.resolve({
          ...HERE_ACTIVE,
          activeRoute: { ...(HERE_ACTIVE.activeRoute as NonNullable<Here["activeRoute"]>), routeId: "gone", name: "Gone Route" },
        }),
    });
    await open(api);
    fireEvent.click(await screen.findByRole("button", { name: "Run from here" }));
    await screen.findByRole("heading", { name: /^From here · / });
    expect(screen.getByRole("option", { name: "Gone Route" })).toBeTruthy();
    expect(calls.assess).toEqual([{ from: "here" }]);
  });

  it("Run from here sends from: here", async () => {
    const { api, calls } = fakeApi({ here: () => Promise.resolve(HERE_ACTIVE) });
    await open(api);
    fireEvent.click(await screen.findByRole("button", { name: "Run from here" }));
    await screen.findByRole("heading", { name: /^From here · / });
    expect(calls.assess).toEqual([{ from: "here" }]);
  });

  it("sends the route when another than the active one is picked", async () => {
    const { api, calls } = fakeApi({ here: () => Promise.resolve(HERE_ACTIVE) });
    await open(api);
    await screen.findByRole("button", { name: "Run from here" });
    fireEvent.change(screen.getByLabelText("Route"), { target: { value: "r1" } });
    fireEvent.click(screen.getByRole("button", { name: "Run from here" }));
    await screen.findByRole("heading", { name: /^From here · / });
    expect(calls.assess).toEqual([{ from: "here", routeId: "r1" }]);
  });

  it("changing a limit re-marks the list without a request and remembers it", async () => {
    const { api, calls } = fakeApi({ here: () => Promise.resolve(HERE_ACTIVE) });
    const storage = await open(api);
    fireEvent.click(await screen.findByRole("button", { name: "Run from here" }));
    const list = await screen.findByRole("region", { name: "Over your limits" });
    expect(within(list).getByText(/Heel high/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Heel"), { target: { value: "any" } });
    expect(within(screen.getByRole("region", { name: "Over your limits" })).queryByText(/Heel high/)).toBeNull();
    expect(calls.assess).toHaveLength(1);
    expect(storage.sets.map(([k]) => k)).toEqual([LIMITS_KEY]);
    expect((JSON.parse(storage.sets[0]?.[1] ?? "{}") as Limits).discomfort.heel).toBe("any");
  });

  it("outlines the cells of a run that is over a limit", async () => {
    const { api } = fakeApi({ here: () => Promise.resolve(HERE_ACTIVE) });
    await open(api);
    fireEvent.click(await screen.findByRole("button", { name: "Run from here" }));
    await screen.findByRole("region", { name: "Over your limits" });
    const heel = document.querySelector('.lane[data-kind="heel"]');
    expect(heel?.querySelectorAll(".over-limit")).toHaveLength(1);
    expect(document.querySelector('.lane[data-kind="roll"]')?.querySelector(".over-limit")).toBeNull();
  });

  it("shows the over-your-limits list in Plan a departure too", async () => {
    await open(fakeApi().api);
    fireEvent.click(screen.getByRole("button", { name: "Run assessment" }));
    expect(await screen.findByRole("region", { name: "Over your limits" })).toBeTruthy();
  });

  it("shows a 409 from the server as the error", async () => {
    const { api } = fakeApi({
      here: () => Promise.resolve(HERE_ACTIVE),
      assess: () => Promise.reject(new Error("No position from the boat")),
    });
    await open(api);
    fireEvent.click(await screen.findByRole("button", { name: "Run from here" }));
    expect((await screen.findByRole("alert")).textContent).toBe("No position from the boat");
  });
});

describe("Compare routes", () => {
  const THREE: RouteChoice[] = [...ROUTES, { id: "a", name: "Route A" }];
  const NINE: RouteChoice[] = Array.from({ length: 9 }, (_, i) => ({ id: `n${i}`, name: `Nine ${i}` }));
  const here = (): Promise<Here> => Promise.resolve(HERE_ACTIVE);
  const START = "2026-12-03T14:20:00.000Z";

  const summaryOf = (spec: ReturnType<typeof rated>) =>
    withTimeDifferences([summarizeDeparture(T0, run(T0, [spec, spec]))])[0] as DepartureSummary;

  const cell = (routeId: string, name: string, spec: ReturnType<typeof rated>, startNull = false): SurveyCell => ({
    routeId,
    routeName: name,
    departure: START,
    start: startNull ? null : { position: { lat: 47.6, lon: -122.4 }, departure: START, routePointIndex: 0, reverse: false },
    summary: summaryOf(spec),
  });

  const surveyOf = (cells: readonly SurveyCell[]): Survey => ({
    forecast: { provider: "p", models: [], runs: [], runTime: "2026-12-03T00:00:00.000Z", fetchedAt: START },
    advisory: "Survey advisory.",
    warnings: [],
    cells,
  });

  const setup = (over: Partial<Api> = {}, routes: RouteChoice[] = THREE) => {
    const bodies: SurveyBody[] = [];
    const f = fakeApi({
      listRoutes: () => Promise.resolve(routes),
      here,
      survey: (b) => {
        bodies.push(b);
        return Promise.resolve(surveyOf([cell("r2", "Neah Bay to Newport", rated({}))]));
      },
      ...over,
    });
    return { ...f, bodies };
  };

  const open = async (api: Api, storage = memoryStorage()) => {
    render(<App api={api} nowMs={NOW} now={() => NOW} timeZone={TZ} storage={storage.storage} />);
    await screen.findByRole("button", { name: "Run from here" });
    fireEvent.click(screen.getByRole("button", { name: "Compare routes" }));
    return storage;
  };

  it("is a third mode, with the active route ticked", async () => {
    await open(setup().api);
    expect(screen.getByRole("button", { name: "Compare routes" }).getAttribute("aria-pressed")).toBe("true");
    const ticks = screen
      .getAllByRole("checkbox")
      .map((c) => [(c as HTMLInputElement).parentElement?.textContent.trim(), (c as HTMLInputElement).checked]);
    expect(ticks).toEqual([
      ["Shilshole to Neah Bay", false],
      ["Neah Bay to Newport", true],
      ["Route A", false],
    ]);
  });

  it("offers From here only when the boat has a position", async () => {
    const f = setup({ here: () => Promise.resolve({ position: null, activeRoute: null }) });
    render(<App api={f.api} nowMs={NOW} now={() => NOW} timeZone={TZ} storage={memoryStorage().storage} />);
    await screen.findByRole("option", { name: "Shilshole to Neah Bay" });
    fireEvent.click(screen.getByRole("button", { name: "Compare routes" }));
    expect(screen.queryByRole("radio", { name: "From here" })).toBeNull();
    const input = screen.getByLabelText<HTMLInputElement>(`Departure (${TZ})`);
    expect(input.value).toBe(defaultDepartureInputs(NOW, [0], TZ)[0]);
  });

  it("sends the ticked routes in tick order", async () => {
    const f = setup();
    await open(f.api);
    fireEvent.click(screen.getByRole("checkbox", { name: "Shilshole to Neah Bay" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Route A" }));
    fireEvent.click(screen.getByRole("button", { name: "Compare" }));
    await screen.findByRole("table", { name: "Route comparison" });
    expect(f.bodies).toEqual([{ routeIds: ["r2", "r1", "a"], from: "here" }]);
  });

  it("can't tick a ninth route", async () => {
    const f = setup({ here: () => Promise.resolve({ position: null, activeRoute: null }) }, NINE);
    render(<App api={f.api} nowMs={NOW} now={() => NOW} timeZone={TZ} storage={memoryStorage().storage} />);
    await screen.findByRole("option", { name: "Nine 0" });
    fireEvent.click(screen.getByRole("button", { name: "Compare routes" }));
    NINE.slice(0, 8).forEach((r) => fireEvent.click(screen.getByRole("checkbox", { name: r.name })));
    const boxes = screen.getAllByRole<HTMLInputElement>("checkbox");
    expect(boxes.filter((b) => b.disabled).map((b) => b.parentElement?.textContent.trim())).toEqual(["Nine 8"]);
  });

  it("keeps the comparison on screen when the departure time is invalid", async () => {
    const f = setup();
    await open(f.api);
    fireEvent.click(screen.getByRole("button", { name: "Compare" }));
    await screen.findByRole("table", { name: "Route comparison" });
    fireEvent.click(screen.getByRole("radio", { name: "Depart at" }));
    fireEvent.input(screen.getByLabelText(`Departure (${TZ})`), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Compare" }));
    expect((await screen.findByRole("alert")).textContent).toContain("Give a valid departure time.");
    expect(screen.getByRole("table", { name: "Route comparison" })).toBeTruthy();
    expect(f.bodies).toHaveLength(1);
  });

  it("re-marks the grid when a limit changes, with no request", async () => {
    const f = setup({
      survey: () => Promise.resolve(surveyOf([cell("r2", "Neah Bay to Newport", rated({ levels: { roll: "high" } }))])),
    });
    const calls = { n: 0 };
    const api: Api = { ...f.api, survey: (b) => ((calls.n += 1), f.api.survey(b)) };
    await open(api);
    fireEvent.click(screen.getByRole("button", { name: "Compare" }));
    await screen.findByRole("table", { name: "Route comparison" });
    const rollCell = () => screen.getByRole("rowheader", { name: "Rolling" }).nextElementSibling;
    expect(rollCell()?.className).toContain("cell-over");
    fireEvent.change(screen.getByLabelText("Rolling"), { target: { value: "any" } });
    expect(rollCell()?.className).not.toContain("cell-over");
    expect(calls.n).toBe(1);
  });

  it("opens a from-here column by assessing from the cell's start", async () => {
    const f = setup();
    await open(f.api);
    fireEvent.click(screen.getByRole("button", { name: "Compare" }));
    fireEvent.click(await screen.findByRole("button", { name: "Open Neah Bay to Newport" }));
    await screen.findByRole("list", { name: "Departures" });
    expect(f.calls.assess).toEqual([
      { routeId: "r2", from: { position: { lat: 47.6, lon: -122.4 }, departure: START, routePointIndex: 0, reverse: false } },
    ]);
    expect(screen.getAllByRole("heading", { level: 2 }).some((h) => h.textContent.startsWith("From here"))).toBe(true);
    expect(screen.getByRole("table", { name: "Route comparison" })).toBeTruthy();
  });

  it("marks a column that meets every limit and not one with a forecast gap", async () => {
    const gap = {
      ...cell("r1", "Shilshole to Neah Bay", rated({})),
      summary: withTimeDifferences([summarizeDeparture(T0, run(T0, ["noForecast", "noForecast"]))])[0] as DepartureSummary,
    };
    const f = setup({ survey: () => Promise.resolve(surveyOf([cell("r2", "Neah Bay to Newport", rated({})), gap])) });
    await open(f.api);
    fireEvent.click(screen.getByRole("button", { name: "Compare" }));
    const grid = await screen.findByRole("table", { name: "Route comparison" });
    expect(within(grid).getAllByText("✓ meets your limits")).toHaveLength(1);
    const limitsRow = within(grid).getByRole("rowheader", { name: "Limits" }).parentElement;
    expect(limitsRow?.children[1]?.textContent).toBe("✓ meets your limits");
    expect(limitsRow?.children[2]?.textContent).toBe("");
  });

  it("disables Open while an assessment runs", async () => {
    const pending = new Promise<Assessment>(() => undefined);
    const f = setup({ assess: () => pending });
    await open(f.api);
    fireEvent.click(screen.getByRole("button", { name: "Compare" }));
    const openButton = await screen.findByRole<HTMLButtonElement>("button", { name: "Open Neah Bay to Newport" });
    expect(openButton.disabled).toBe(false);
    fireEvent.click(openButton);
    await waitFor(() => expect(screen.getByRole<HTMLButtonElement>("button", { name: "Open Neah Bay to Newport" }).disabled).toBe(true));
  });

  it("names the route of the opened card and marks its column", async () => {
    const f = setup();
    await open(f.api);
    fireEvent.click(screen.getByRole("button", { name: "Compare" }));
    const header = await screen.findByRole("columnheader", { name: /Neah Bay to Newport/ });
    expect(header.getAttribute("aria-current")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Open Neah Bay to Newport" }));
    const heading = await screen.findByRole("heading", { name: /nm to go/ });
    expect(heading.previousElementSibling?.textContent).toBe("Neah Bay to Newport");
    const marked = screen.getByRole("columnheader", { name: /Neah Bay to Newport/ });
    expect(marked.getAttribute("aria-current")).toBe("true");
    expect(marked.className).toContain("column-opened");
    fireEvent.click(screen.getByRole("button", { name: "Compare" }));
    await waitFor(() => expect(screen.queryByRole("heading", { name: /nm to go/ })).toBeNull());
    expect((await screen.findByRole("columnheader", { name: /Neah Bay to Newport/ })).getAttribute("aria-current")).toBeNull();
  });

  it("lists an active route the server lacks, ticked, and lets it be unticked", async () => {
    const f = setup(
      {},
      ROUTES.filter((r) => r.id !== "r2"),
    );
    await open(f.api);
    const box = screen.getByRole<HTMLInputElement>("checkbox", { name: "Neah Bay to Newport" });
    expect(box.checked).toBe(true);
    fireEvent.click(box);
    expect(screen.getByRole<HTMLInputElement>("checkbox", { name: "Neah Bay to Newport" }).checked).toBe(false);
  });

  it("names a deleted route's error column from the route list", async () => {
    const err: SurveyCell = { routeId: "r1", routeName: null, departure: START, error: "Route not found" };
    const f = setup({ survey: () => Promise.resolve(surveyOf([err])) });
    await open(f.api);
    fireEvent.click(screen.getByRole("button", { name: "Compare" }));
    expect(await screen.findByRole("columnheader", { name: "Shilshole to Neah Bay" })).toBeTruthy();
  });

  it("says why a column is an error", async () => {
    const err: SurveyCell = { routeId: "r1", routeName: "Shilshole to Neah Bay", departure: START, error: "Route is too far away" };
    const f = setup({ survey: () => Promise.resolve(surveyOf([err])) });
    await open(f.api);
    fireEvent.click(screen.getByRole("button", { name: "Compare" }));
    const grid = await screen.findByRole("table", { name: "Route comparison" });
    expect(within(grid).getByText("Route is too far away").className).toContain("cell-error");
    expect(within(grid).queryByRole("button", { name: /Open/ })).toBeNull();
  });

  it("shows a survey error as an alert", async () => {
    const f = setup({ survey: () => Promise.reject(new Error("No position from the boat")) });
    await open(f.api);
    fireEvent.click(screen.getByRole("button", { name: "Compare" }));
    expect((await screen.findByRole("alert")).textContent).toBe("No position from the boat");
  });
});

describe("Week ahead", () => {
  const SPEED = 2.5722; // 5 kn
  const caps = { capabilities: () => Promise.resolve({ chartDrawing: false, fallbackSpeedMps: SPEED }) };
  const SHORT: RouteChoice[] = [
    { id: "r1", name: "Shilshole to Neah Bay", lengthM: 50_000 },
    { id: "r2", name: "Neah Bay to Newport", lengthM: 50_000 },
  ];

  const summaryOf = (spec: ReturnType<typeof rated>) =>
    withTimeDifferences([summarizeDeparture(T0, run(T0, [spec, spec]))])[0] as DepartureSummary;

  const setup = (over: Partial<Api> = {}, spec: ReturnType<typeof rated> = rated({})) => {
    const bodies: SurveyBody[] = [];
    const f = fakeApi({
      listRoutes: () => Promise.resolve(SHORT),
      here: () => Promise.resolve(HERE_ACTIVE),
      ...caps,
      survey: (b) => {
        bodies.push(b);
        const cells: SurveyCell[] = (b.from === "here" ? [] : b.from.departures).map((departure) => ({
          routeId: b.routeIds[0] ?? "",
          routeName: null,
          departure,
          start: null,
          summary: summaryOf(spec),
        }));
        return Promise.resolve({
          forecast: { provider: "p", models: [], runs: [], runTime: "2026-12-03T00:00:00.000Z", fetchedAt: "2026-12-03T14:00:00.000Z" },
          advisory: "Week advisory.",
          warnings: [],
          cells,
        });
      },
      ...over,
    });
    return { ...f, bodies };
  };

  const open = async (api: Api) => {
    render(<App api={api} nowMs={NOW} now={() => NOW} timeZone={TZ} storage={memoryStorage().storage} />);
    await screen.findByRole("button", { name: "Run from here" });
    fireEvent.click(screen.getByRole("button", { name: "Week ahead" }));
  };

  const show = async () => {
    await waitFor(() => expect(screen.getByRole<HTMLButtonElement>("button", { name: "Show the week" }).disabled).toBe(false));
    fireEvent.click(screen.getByRole("button", { name: "Show the week" }));
    return screen.findByRole("table", { name: "Week ahead" });
  };

  const hourButtons = () => screen.getAllByRole<HTMLButtonElement>("button", { name: /^Open / });

  it("shows the week for the chosen route", async () => {
    const f = setup();
    await open(f.api);
    await show();
    expect(f.bodies).toHaveLength(1);
    expect(f.bodies[0]?.routeIds).toEqual(["r2"]);
    const from = f.bodies[0]?.from;
    expect(typeof from === "object" && from.departures.length).toBeGreaterThan(8);
    expect(hourButtons().length).toBe(typeof from === "object" ? from.departures.length : -1);
  });

  it("re-marks when a limit changes, with no request", async () => {
    const f = setup({}, rated({ levels: { roll: "high" } }));
    await open(f.api);
    const grid = await show();
    const rollCell = () => within(grid).getByRole("rowheader", { name: "Rolling" }).nextElementSibling;
    expect(rollCell()?.className).toContain("cell-over");
    fireEvent.change(screen.getByLabelText("Rolling"), { target: { value: "any" } });
    expect(rollCell()?.className).not.toContain("cell-over");
    expect(f.bodies).toHaveLength(1);
  });

  it("opening two departures shows both cards, in time order", async () => {
    const f = setup();
    await open(f.api);
    await show();
    const [first, second] = hourButtons();
    fireEvent.click(second as HTMLElement);
    await waitFor(() => expect(f.calls.assess).toHaveLength(1));
    await screen.findByRole("list", { name: "Departures" });
    fireEvent.click(first as HTMLElement);
    await waitFor(() => expect(f.calls.assess).toHaveLength(2));
    const both = f.calls.assess[1]?.departures ?? [];
    expect(both).toHaveLength(2);
    expect(Date.parse(both[0] ?? "")).toBeLessThan(Date.parse(both[1] ?? ""));
    expect(f.calls.assess[1]?.routeId).toBe("r2");
    await waitFor(() => expect(hourButtons().filter((b) => b.getAttribute("aria-pressed") === "true")).toHaveLength(2));
  });

  it("closing the last opened departure clears the result", async () => {
    const f = setup();
    await open(f.api);
    await show();
    fireEvent.click(hourButtons()[0] as HTMLElement);
    await screen.findByRole("list", { name: "Departures" });
    fireEvent.click(hourButtons()[0] as HTMLElement);
    await waitFor(() => expect(screen.queryByRole("list", { name: "Departures" })).toBeNull());
    expect(screen.getByRole("table", { name: "Week ahead" })).toBeTruthy();
  });

  it("keeps the earlier cards and pressed buttons when opening another departure fails", async () => {
    const f = setup();
    let n = 0;
    const api: Api = { ...f.api, assess: (b) => (++n === 2 ? Promise.reject(new Error("Boom")) : f.api.assess(b)) };
    await open(api);
    await show();
    fireEvent.click(hourButtons()[0] as HTMLElement);
    await screen.findByRole("list", { name: "Departures" });
    fireEvent.click(hourButtons()[1] as HTMLElement);
    expect((await screen.findByRole("alert")).textContent).toContain("Boom");
    expect(screen.getByRole("list", { name: "Departures" })).toBeTruthy();
    expect(hourButtons().map((b) => b.getAttribute("aria-pressed"))).toEqual([
      "true",
      "false",
      ...hourButtons()
        .slice(2)
        .map(() => "false"),
    ]);
  });

  it("sends nothing when the passage is longer than the forecast", async () => {
    const f = setup({ listRoutes: () => Promise.resolve(SHORT.map((r) => ({ ...r, lengthM: 5_000_000_000 }))) });
    await open(f.api);
    await waitFor(() => expect(screen.getByText(/longer than the forecast reaches/)).toBeTruthy());
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Show the week" }).disabled).toBe(true);
    expect(f.bodies).toHaveLength(0);
  });

  it("runs without a fallback speed", async () => {
    const f = setup({ capabilities: () => Promise.reject(new Error("no")) });
    await open(f.api);
    await waitFor(() => expect(screen.getByText(/^Passage time unknown/)).toBeTruthy());
    await show();
    expect(f.bodies).toHaveLength(1);
  });

  it("changing route clears the grid and the opened cards", async () => {
    const f = setup();
    await open(f.api);
    await show();
    fireEvent.click(hourButtons()[0] as HTMLElement);
    await screen.findByRole("list", { name: "Departures" });
    fireEvent.change(screen.getByLabelText("Route"), { target: { value: "r1" } });
    expect(screen.queryByRole("table", { name: "Week ahead" })).toBeNull();
    expect(screen.queryByRole("list", { name: "Departures" })).toBeNull();
  });

  it("changing mode clears the grid and the opened cards", async () => {
    const f = setup();
    await open(f.api);
    await show();
    fireEvent.click(hourButtons()[0] as HTMLElement);
    await screen.findByRole("list", { name: "Departures" });
    fireEvent.click(screen.getByRole("button", { name: "Compare routes" }));
    fireEvent.click(screen.getByRole("button", { name: "Week ahead" }));
    expect(screen.queryByRole("table", { name: "Week ahead" })).toBeNull();
    expect(screen.queryByRole("list", { name: "Departures" })).toBeNull();
  });

  it("tints a cell by its level", async () => {
    const f = setup({}, rated({ levels: { roll: "moderate" } }));
    await open(f.api);
    const grid = await show();
    expect(within(grid).getByRole("rowheader", { name: "Rolling" }).nextElementSibling?.className).toContain("level-moderate");
  });

  it("labels each hour button with its day and time", async () => {
    const f = setup();
    await open(f.api);
    await show();
    expect(hourButtons()[0]?.getAttribute("aria-label")).toMatch(/^Open (Mon|Tue|Wed|Thu|Fri|Sat|Sun) \d+ \d\d:00$/);
  });

  it("disables the mode buttons while an assessment is running", async () => {
    const pending: { release: () => void } = { release: () => undefined };
    const f = setup();
    const api: Api = {
      ...f.api,
      assess: (b) => new Promise((resolve) => (pending.release = () => resolve(f.a))).then(() => f.api.assess(b)),
    };
    await open(api);
    await show();
    fireEvent.click(hourButtons()[0] as HTMLElement);
    await waitFor(() => expect(screen.getByRole<HTMLButtonElement>("button", { name: "From here" }).disabled).toBe(true));
    const modes = ["From here", "Plan a departure", "Compare routes", "Week ahead"];
    expect(modes.map((m) => screen.getByRole<HTMLButtonElement>("button", { name: m }).disabled)).toEqual([true, true, true, true]);
    pending.release();
    await screen.findByRole("list", { name: "Departures" });
    await waitFor(() => expect(screen.getByRole<HTMLButtonElement>("button", { name: "From here" }).disabled).toBe(false));
  });

  it("plans the departures from the time Show the week is pressed", async () => {
    const clock = { ms: NOW };
    const f = setup();
    render(<App api={f.api} nowMs={NOW} now={() => clock.ms} timeZone={TZ} storage={memoryStorage().storage} />);
    await screen.findByRole("button", { name: "Run from here" });
    fireEvent.click(screen.getByRole("button", { name: "Week ahead" }));
    clock.ms = NOW + 24 * 3_600_000;
    await show();
    const from = f.bodies[0]?.from;
    const first = typeof from === "object" ? from.departures[0] : undefined;
    expect(first).toBe("2026-12-04T17:00:00.000Z");
  });

  it("shows the week again with no cards and no pressed buttons", async () => {
    const f = setup();
    await open(f.api);
    await show();
    fireEvent.click(hourButtons()[0] as HTMLElement);
    await screen.findByRole("list", { name: "Departures" });
    fireEvent.click(screen.getByRole("button", { name: "Show the week" }));
    await waitFor(() => expect(screen.queryByRole("list", { name: "Departures" })).toBeNull());
    await screen.findByRole("table", { name: "Week ahead" });
    expect(screen.queryByRole("list", { name: "Departures" })).toBeNull();
    expect(hourButtons().filter((b) => b.getAttribute("aria-pressed") === "true")).toHaveLength(0);
  });

  it("labels each Limits cell", async () => {
    const f = setup();
    await open(f.api);
    const grid = await show();
    const cell = within(grid).getByRole("rowheader", { name: "Limits" }).nextElementSibling;
    expect(cell?.getAttribute("aria-label")).toBe("Meets your limits");
  });
});
