// @vitest-environment happy-dom
// preact/debug reports duplicate keys; it is loaded only in this file so the other component tests stay quiet.
import "preact/debug";
import { cleanup, render } from "@testing-library/preact";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_LIMITS } from "../../src/core/limits";
import { DiscomfortStrip } from "../../web/components/DiscomfortStrip";
import type { Departure } from "../../web/view";
import { assessmentOf, calm, run, T0, TZ } from "../helpers/web";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const ladderOf = (n: number) => ["Full", "One", "Two", "Three", "Four", "Five", "Six"].slice(0, n);

const renderLadder = (names: readonly string[]) => {
  const segments = run(
    T0,
    names.map(() => calm()),
  );
  const d = assessmentOf([{ startMs: T0, specs: [calm()] }]).departures[0] as Departure;
  const sailPlan = { ...d.sailPlan, steps: names.map((n, i) => ({ name: n, areaFraction: 1 - i * 0.1 })), carried: names.map((_, i) => i) };
  return render(<DiscomfortStrip departure={{ ...d, segments, sailPlan }} limits={DEFAULT_LIMITS} timeZone={TZ} />).container;
};

describe("DiscomfortStrip sail legend", () => {
  it.each([5, 6])("gives every step of a %i-step ladder its own cell pattern and legend swatch, under keys of their own", (n) => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const container = renderLadder(ladderOf(n));
    const items = [...container.querySelectorAll('.legend[aria-label="Sail steps"] li')].filter(
      (li) => li.className.startsWith("sail-") && li.className !== "sail-motoring",
    );
    expect(items.map((li) => li.className)).toEqual(Array.from({ length: n }, (_, i) => `sail-${i}`));
    const words = items.map((li) => /\(([^)]*)\)$/.exec(li.textContent.trim())?.[1]);
    expect(new Set(words).size).toBe(n);
    const cells = [...container.querySelectorAll("svg.sail-lane > g")];
    expect(cells.map((g) => g.getAttribute("class"))).toEqual(items.map((li) => li.className));
    // Each cell's marks differ too: the overlay rectangles it draws.
    const marks = cells.map((g) => [...g.querySelectorAll("rect:not(.cell)")].map((r) => r.getAttribute("class")).join("+"));
    expect(new Set(marks).size).toBeGreaterThanOrEqual(n - 1);
    expect(container.querySelector(".legend-note")).toBeNull();
    expect(errors.mock.calls.map((c) => String(c[0])).filter((m) => /same key/i.test(m))).toEqual([]);
  });

  it("says the patterns repeat when the ladder is longer than the patterns", () => {
    const container = renderLadder([...ladderOf(7)]);
    expect(container.querySelector(".legend-note")?.textContent).toBe("Patterns repeat past the sixth step.");
  });
});
