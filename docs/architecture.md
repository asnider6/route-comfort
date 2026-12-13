# Architecture

How the plugin is put together, why, and where to make a change. For what it does and how to run it, see the [README](../README.md).

## The parts

The repository is a pnpm workspace: the plugin is the app in `apps/signalk-route-comfort`, and the code it is built from is in six packages under `packages/`. Paths below that start `src/`, `web/` or `test/` are inside the app; packages are named in full.

```mermaid
flowchart TB
  web["Web app (web/)<br/>Preact components render a plain-TypeScript view model"]
  sk["Signal K server<br/>routes, position, design.*, Polar Management, tidal-currents · Freeboard-SK"]
  plugin["Signal K layer (src/plugin)<br/>REST routes, settings, service, store, chart notes"]
  core["Pure core (src/core, packages/route-timing, packages/sea-state, packages/sail-plan)<br/>segment, timeline, waves, hazards, discomfort, sail plan"]
  source["SeaStateSource (packages/open-meteo)<br/>Open-Meteo, cached"]
  web -- "HTTP" --> plugin
  sk <-- "reads data, writes notes" --> plugin
  plugin -- "assessRoute(points, times, config, lookup, currents)" --> core
  plugin -- "prepare(points, window)" --> source
```

| Folder                  | Holds                                                                                                                                                  | May touch                                            |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------- |
| `packages/kernel`       | Shared types, angle helpers, units, number formatting for reasons, the `Valued<T>` provenance record                                                   | Nothing: no Signal K, no network, no files, no clock |
| `packages/route-timing` | Segmenting a route, the ETA chain from the polar and the wind, the boat speed model the timeline reads, the route-from-here join, sunrise and sunset   | Nothing: no Signal K, no network, no files, no clock |
| `packages/sea-state`    | Wave physics and geometry, the conditions record, seakeeping hazards, discomfort by kind                                                               | Nothing: no Signal K, no network, no files, no clock |
| `packages/sail-plan`    | The heel model, the sail plan and the reef schedule, heel discomfort                                                                                   | Nothing: no Signal K, no network, no files, no clock |
| `packages/boat`         | The boat estimator, the built-in list of boat models (`data/sailboats.json`) and the Signal K `design.*` reader (`/signalk`)                           | Nothing in `.`; `/signalk` reads Signal K paths      |
| `packages/open-meteo`   | `SeaStateSource` and its Open-Meteo implementation, with a cache                                                                                       | The network                                          |
| `src/core`              | Assembling an assessment from the packages, reports, departure summaries, limits and runs, the discomfort set, the thresholds and their presets        | Nothing: no Signal K, no network, no files, no clock |
| `src/plugin`            | Settings schema, REST routes, the assessment service, the `routeAssessments` resource, Freeboard notes and regions                                     | Signal K, the filesystem, the clock                  |
| `web`                   | The Preact web app: a view model in plain TypeScript (`view.ts`, `compare.ts`, `week.ts`) and components that only render it                           | The browser and the plugin's REST API                |
| `test`                  | The app's unit tests per folder, end-to-end runs over the fixture routes, lint-rule tests, golden outputs; each package keeps its own tests in `test/` | Never the network                                    |

Packages depend only downwards: `kernel` has no dependencies; `route-timing`, `sea-state`, `boat` and `open-meteo` depend on it; `sail-plan` depends on `kernel` and `sea-state`. The app depends on all of them and bundles them into `dist/index.js`, so the installed plugin needs no workspace packages.

## A request end to end

One `POST /assess` goes through six steps. Steps 1, 3 and 6 have side effects; everything between them is pure.

1. **Route handler** (`src/plugin/router.ts`) checks read/write access and hands the body to the service.
2. **Service** (`src/plugin/service.ts`) validates the departures and builds the configuration from the settings and the boat's figures (`src/plugin/inputs.ts`), and reads the boat speed model: `src/index.ts` passes `readSpeedModel` (`src/plugin/polarManagement.ts`) the Polar Management service it discovered through `app.onPropertyValues` (the latest `polarManagement` record, checked by its setter and API version, and dropped on `stop`). `src/index.ts` discovers a second service the same way, the tidal-currents plugin's `currentsApi` record (`latestCurrentsApi` in `src/plugin/currents.ts`, checked for API version 1, and dropped on `stop`). `service.ts` and `survey.ts` call `fetchCurrents` once per request, after the segment midpoints are known: it finds the nearest vector-capable station within range of each midpoint, reads each station's timeline over the passage window once, and returns a synchronous lookup, so the core never awaits. With no service, or a failure, the lookup is empty and the timing is unchanged. Failures add a warning; a missing service adds nothing. With no service or no active polar the model is empty and the timeline uses the fixed speed. One assessment runs at a time; a second request gets `429`.
3. **Forecast.** `SeaStateSource.prepare(points, window)` fetches, or reuses from the cache, forecasts for every segment midpoint over the whole passage window. It returns a synchronous `ConditionsLookup`, so the core never awaits.
4. **Core.** `assessRoute(points, departuresMs, config, lookup, currents)` in `src/core/assess.ts`:
   1. `segmentRoute` (`packages/route-timing`) cuts the legs into segments no longer than the configured length.
   2. `buildTimeline` (`packages/route-timing`) times each segment from that speed model or the fallback speed, sailing upwind and downwind legs at the best VMG angle. When the lookup has a current for a segment's midpoint at the time it is reached, the same step applies it to the speed along the leg (`madeGoodWithCurrent` in `packages/route-timing/src/current.ts`) and adds a note with the numbers.
   3. For each segment and each tack or gybe: the conditions per wave system (`packages/sea-state`: `conditions.ts`, `waves.ts`), `evaluateHazards`, `evaluateDiscomfort` and the sail needed (`packages/sail-plan`), with the heel discomfort assembled in `src/core/discomfortSet.ts`.
   4. `sailSchedule` (`packages/sail-plan`) turns the sail needed into a reefing plan, and the heel is rechecked with the sail actually carried.
   5. Each departure gets a summary and a status (`src/core/report.ts`, `src/core/departure.ts`). Departures are compared on time differences only; nothing is scored or ranked.
5. **Store.** The result is saved as an `Assessment` (`src/plugin/store.ts`) with the forecast's model runs and fetch time.
6. **Chart.** On request, one departure's flagged segments are drawn as Freeboard-SK notes and regions (`src/plugin/freeboard.ts`).

`POST /survey` (compare routes, the week ahead) runs the same core over several routes or departures and keeps only the summaries.

## Rules the code follows

- **The core is pure.** The app's `src/core` and the packages `kernel`, `route-timing`, `sea-state`, `sail-plan` and `boat` (apart from its `/signalk` entry) never import `@signalk/*` or Node built-ins and never touch the network, the filesystem or the clock; time is an argument. ESLint enforces it, and `test/lint/corePurity.test.ts` checks that the rule catches what it should.
- **Functional and immutable.** Readonly types, no classes, no mutation, enforced by `eslint-plugin-functional` as errors with `--max-warnings 0`. Code at the edges may disable a rule on one line, with a reason (`// eslint-disable-next-line <rule> -- <reason>`); `src/core` and the pure packages never do.
- **SI units inside.** Metres, seconds, m/s and radians, as in Signal K. Knots, degrees and nautical miles appear only in the UI and in settings. Where a unit could be unclear it is in the name: `speedMps`, `bearingRad`, `distanceM`.
- **Angles.** Every angle is wrapped with the helpers in `packages/kernel/src/angles.ts`. A wave direction is where the waves come from. The relative angle μ is 0 in head seas and π in following seas.
- **No reason, no flag.** Every hazard and discomfort level carries a reason with the actual numbers.
- **Every figure has a provenance.** Boat figures are `Valued<T>` (`packages/kernel/src/provenance.ts`): entered, from a Signal K path, from the boat model, or estimated, with the estimate's typical error.
- **Thresholds live in config.** Each package holds the moderate values for its own rules (`packages/sea-state/src/seaStateThresholds.ts`, `packages/sail-plan/src/heelThresholds.ts`), and `src/core/thresholds.ts` composes them with the app's and holds the presets; settings can override any single one. No rule hard-codes a limit.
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

- **Unit tests** sit beside the code they test: each package has a `test/` folder, and the app's `test/core`, `test/plugin` and `test/web` mirror its source folders.
- **Shared test data.** A package that others' tests need exposes it as `@route-comfort/<name>/test-support` (fixture routes and polars, recorded forecasts, record builders). It resolves through the `source` export condition, so it is never part of a built package.
- **Recorded forecasts.** `packages/open-meteo/test/fixtures/open-meteo` holds real Open-Meteo responses; `packages/open-meteo/test/support` serves them. To re-record, run `pnpm --filter @route-comfort/open-meteo record [name ...]` and review the diff before committing.
- **End to end.** The app's `test/e2e` runs the two fixture routes (`packages/route-timing/test/fixtures/routes`) against recorded forecasts, and `newportRegression.test.ts` replays a recorded offshore run and pins its results. `test/golden` records the plugin's outputs for both routes and fails if they change.
- **Lint rules.** The app's `test/lint` checks that the purity and functional rules catch what they should.

`pnpm verify` runs the typecheck, lint, format check and tests, as CI does; CI then runs `pnpm build` and `pnpm check:pack`, which packs the plugin and loads it in a folder with no `node_modules`, and packs each library to check it ships its built code and no sources.

## Making a change

**A new forecast source.** Implement `SeaStateSource` (`packages/open-meteo/src/SeaStateSource.ts`): `prepare` fetches what it needs, then returns a `ConditionsLookup` and a `ForecastMeta` naming the models and their run times (never guessed: `null` when unknown). Record its responses as fixtures; tests never call the network.

**A new hazard.** Add the kind to `HAZARD_ORDER`, `HAZARD_LABEL` and `HAZARD_SOURCE` in `packages/sea-state/src/hazards.ts`, and its rule to `evaluateHazards`. Its limits go in `SeaStateThresholds` and `SEA_STATE_MODERATE` (`packages/sea-state/src/seaStateThresholds.ts`); add them to `SEA_STATE_SCALED_KEYS` only if a bolder crew would accept more of it. Give it a reason with the numbers, and a row in [sources.md](sources.md).

**A new discomfort kind** follows the same pattern in `packages/sea-state/src/discomfort.ts`: `SeaMotionKind`, `SEA_MOTION_LABEL`, `SEA_MOTION_SOURCE` and `evaluateDiscomfort`; then add it to the set the app reports on (`DISCOMFORT_KINDS`, `DISCOMFORT_LABEL` and `DISCOMFORT_SOURCE` in `src/core/discomfortSet.ts`).

**Removing a threshold.** Add its name to `RETIRED_THRESHOLDS` in `src/core/thresholds.ts`, so saved overrides for it are ignored with a warning instead of failing.

**Moving code between packages.** Packages are listed in the root `tsconfig.json`, with their dependencies as project references, and each pure package's `src` is added to the purity block in `eslint.config.mjs`.

**The web app.** Put the logic in the view model (`web/view.ts` and its siblings) and test it there; components only render what it returns.
