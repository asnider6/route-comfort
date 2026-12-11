# Architecture

How the plugin is put together, why, and where to make a change. For what it does and how to run it, see the [README](../README.md).

## The parts

```mermaid
flowchart TB
  web["Web app (web/)<br/>Preact components render a plain-TypeScript view model"]
  sk["Signal K server<br/>routes, position, polar, design.* · Freeboard-SK"]
  plugin["Signal K layer (src/plugin)<br/>REST routes, settings, service, store, chart notes"]
  core["Pure core (src/core, packages/sea-state, packages/sail-plan)<br/>segment, timeline, waves, hazards, discomfort, sail plan"]
  source["SeaStateSource (packages/open-meteo)<br/>Open-Meteo, cached"]
  web -- "HTTP" --> plugin
  sk <-- "reads data, writes notes" --> plugin
  plugin -- "assessRoute(points, times, config, lookup)" --> core
  plugin -- "prepare(points, window)" --> source
```

| Folder                | Holds                                                                                                                        | May touch                                            |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| `src/core`            | Segmenting, passage timing, assessment, reports, departure summaries                                                         | Nothing: no Signal K, no network, no files, no clock |
| `packages/sea-state`  | Wave physics and geometry, the conditions record, seakeeping hazards, discomfort by kind                                     | Nothing: no Signal K, no network, no files, no clock |
| `packages/sail-plan`  | The heel model, the sail plan and the reef schedule, heel discomfort                                                         | Nothing: no Signal K, no network, no files, no clock |
| `packages/open-meteo` | `SeaStateSource` and its Open-Meteo implementation, with a cache                                                             | The network                                          |
| `src/plugin`          | Settings schema, REST routes, the assessment service, the `routeAssessments` resource, Freeboard notes and regions           | Signal K, the filesystem, the clock                  |
| `web`                 | The Preact web app: a view model in plain TypeScript (`view.ts`, `compare.ts`, `week.ts`) and components that only render it | The browser and the plugin's REST API                |
| `packages/boat`       | The boat estimator, the built-in list of boat models (`data/sailboats.json`) and the Signal K `design.*` reader (`/signalk`) | Nothing in `.`; `/signalk` reads Signal K paths      |
| `test`                | Unit tests per folder, end-to-end runs over the fixture routes, lint-rule tests, recorded forecasts                          | Never the network                                    |

## A request end to end

One `POST /assess` goes through six steps. Steps 1, 3 and 6 have side effects; everything between them is pure.

1. **Route handler** (`src/plugin/router.ts`) checks read/write access and hands the body to the service.
2. **Service** (`src/plugin/service.ts`) validates the departures and builds the configuration from the settings, the polar and the boat's figures (`src/plugin/inputs.ts`). One assessment runs at a time; a second request gets `429`.
3. **Forecast.** `SeaStateSource.prepare(points, window)` fetches, or reuses from the cache, forecasts for every segment midpoint over the whole passage window. It returns a synchronous `ConditionsLookup`, so the core never awaits.
4. **Core.** `assessRoute(points, departuresMs, config, lookup)` in `src/core/assess.ts`:
   1. `segmentRoute` cuts the legs into segments no longer than the configured length.
   2. `buildTimeline` times each segment from the polar or the fallback speed, sailing upwind and downwind legs at the best VMG angle.
   3. For each segment and each tack or gybe: the conditions per wave system (`packages/sea-state`: `conditions.ts`, `waves.ts`), `evaluateHazards`, `evaluateDiscomfort` and the sail needed (`packages/sail-plan`).
   4. `sailSchedule` turns the sail needed into a reefing plan, and the heel is rechecked with the sail actually carried.
   5. Each departure gets a summary and a status. Departures are compared on time differences only; nothing is scored or ranked.
5. **Store.** The result is saved as an `Assessment` (`src/plugin/store.ts`) with the forecast's model runs and fetch time.
6. **Chart.** On request, one departure's flagged segments are drawn as Freeboard-SK notes and regions (`src/plugin/freeboard.ts`).

`POST /survey` (compare routes, the week ahead) runs the same core over several routes or departures and keeps only the summaries.

## Rules the code follows

- **The core is pure.** `src/core` never imports `@signalk/*` and never touches the network, the filesystem or the clock; time is an argument. ESLint enforces it, and `test/lint/corePurity.test.ts` checks that the rule catches what it should.
- **Functional and immutable.** Readonly types, no classes, no mutation, enforced by `eslint-plugin-functional` as errors with `--max-warnings 0`. Code at the edges may disable a rule on one line, with a reason (`// eslint-disable-next-line <rule> -- <reason>`); `src/core` never does.
- **SI units inside.** Metres, seconds, m/s and radians, as in Signal K. Knots, degrees and nautical miles appear only in the UI and in settings. Where a unit could be unclear it is in the name: `speedMps`, `bearingRad`, `distanceM`.
- **Angles.** Every angle is wrapped with the helpers in `src/core/angles.ts`. A wave direction is where the waves come from. The relative angle μ is 0 in head seas and π in following seas.
- **No reason, no flag.** Every hazard and discomfort level carries a reason with the actual numbers.
- **Every figure has a provenance.** Boat figures are `Valued<T>` (`src/core/provenance.ts`): entered, from a Signal K path, from the boat model, or estimated, with the estimate's typical error.
- **Thresholds live in config.** `src/core/thresholds.ts` holds the moderate values and the presets; settings can override any single one. No rule hard-codes a limit.
- **Every figure is sourced.** [sources.md](sources.md) lists each figure and rule with its source and how strong the evidence is.
- **Advice only.** The plugin never writes the Course API or `navigation.course*` paths and never controls an autopilot.

## Trade-offs

| Choice                                        | Why                                                                          | What it costs                                                                           |
| --------------------------------------------- | ---------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| Pure core, effects at the edges               | The whole suite runs offline in seconds and gives the same result every time | The clock, the boat and the forecast are passed down explicitly (`ServiceDeps`)         |
| Synchronous lookup from one source            | The core never awaits; another forecast provider fits behind the interface   | Every point is fetched up front for the whole window, so large surveys are capped first |
| Functional style enforced by lint             | No hidden state; each function is tested with plain data                     | Lock state, caches and Express handlers each need an explicit, commented escape hatch   |
| No score, no ranking                          | A short rough passage and a long gentle one aren't comparable on one scale   | The UI has to lay out many readouts side by side instead of one number                  |
| Thresholds in config, with presets            | They are provisional rules of thumb; sailors can tune them without code      | A large settings schema (`src/plugin/settings.ts`)                                      |
| Compute on request, nothing in the background | Suits a Raspberry Pi and Open-Meteo's rate limits                            | No live updates underway unless the skipper asks                                        |
| View model apart from the view                | UI logic is tested without a DOM                                             | Two layers to change for one UI feature                                                 |

## Tests

- **Unit tests** sit in `test/core`, `test/plugin` and `test/web`, mirroring the source folders.
- **Recorded forecasts.** `packages/open-meteo/test/fixtures/open-meteo` holds real Open-Meteo responses; `packages/open-meteo/test/support` serves them. To re-record, run `pnpm --filter @route-comfort/open-meteo record [name ...]` and review the diff before committing.
- **End to end.** `test/e2e` runs the two fixture routes (`packages/route-timing/test/fixtures/routes`) against recorded forecasts, and `newportRegression.test.ts` replays a recorded offshore run and pins its results.
- **Lint rules.** `test/lint` checks that the purity and functional rules catch what they should.

`pnpm verify` runs the typecheck, lint, format check and tests, as CI does; CI then runs `pnpm build` and `pnpm check:pack`.

## Making a change

**A new forecast source.** Implement `SeaStateSource` (`packages/open-meteo/src/SeaStateSource.ts`): `prepare` fetches what it needs, then returns a `ConditionsLookup` and a `ForecastMeta` naming the models and their run times (never guessed: `null` when unknown). Record its responses as fixtures; tests never call the network.

**A new hazard.** Add the kind to `HAZARD_ORDER`, `HAZARD_LABEL` and `HAZARD_SOURCE` in `src/core/hazards.ts`, and its rule to `evaluateHazards`. Its limits go in `Thresholds` and `MODERATE`; add them to `SCALED_KEYS` only if a bolder crew would accept more of it. Give it a reason with the numbers, and a row in [sources.md](sources.md).

**A new discomfort kind** follows the same pattern in `src/core/discomfort.ts`: `DISCOMFORT_KINDS`, `DISCOMFORT_LABEL`, `DISCOMFORT_SOURCE` and `evaluateDiscomfort`.

**Removing a threshold.** Add its name to `RETIRED_THRESHOLDS`, so saved overrides for it are ignored with a warning instead of failing.

**The web app.** Put the logic in the view model (`web/view.ts` and its siblings) and test it there; components only render what it returns.
