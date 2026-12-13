# signalk-route-comfort

[![verify](https://github.com/asnider6/signalk-route-comfort/actions/workflows/verify.yml/badge.svg)](https://github.com/asnider6/signalk-route-comfort/actions/workflows/verify.yml)

A [Signal K](https://signalk.org) server plugin that reads the sea along a route you drew in Freeboard-SK and answers two questions before you go: **is any of it dangerous for this boat, and which route and departure time fit the limits you set for this trip?**

It looks at each wave system on its own (the wind sea and up to three swells), where it meets the boat and how often, and checks it against seakeeping hazards: breaking seas against your boat's length, broaching and surf-riding, resonant and parametric rolling, and your boat's design category. Those hazards are kept apart from discomfort, and every flag comes with its numbers. Then it lays out routes side by side, or a whole forecast week of departures, against your limits, without ranking them for you.

> **Advisory only.** Results come from forecasts and from provisional rules of thumb. They don't guarantee conditions, and they don't replace a skipper's judgment. The plugin never steers, never sets a course and never talks to an autopilot.

![Four departures of the same passage side by side, each with its hazard badge, discomfort chips and sail plan summary](docs/images/departure-cards.jpg)

It's written for cruisers planning passages of a day or more, and for coastal sailing when the forecast is less than ideal.

> **Status: paused (December 2026).** It works end to end against a live Signal K server and forecast, but it isn't published to the App Store and isn't under active development. Issues and feedback are still welcome.

## Contents

- [What it does](#what-it-does)
- [Requirements](#requirements)
- [Install](#install)
- [Getting started](#getting-started)
- [Reading the results](#reading-the-results)
- [Settings](#settings)
- [Polar Management](#polar-management)
- [Tidal currents](#tidal-currents)
- [Signal K data and privacy](#signal-k-data-and-privacy)
- [Forecast data and its terms](#forecast-data-and-its-terms)
- [Limitations](#limitations)
- [FAQ](#faq)
- [REST API](#rest-api)
- [Development](#development)
- [How this was built](#how-this-was-built)
- [Issues](#issues)
- [License](#license)

## What it does

What it's for:

- **Flags seakeeping hazards for your boat.** Breaking seas measured against your boat's length, broaching where a following sea can make the boat surf, heavy rolling when a steep sea meets the boat at its roll period (synchronous) or half of it (parametric), strong wind, and conditions beyond your boat's design category. Each is a caution or a warning, reported apart from discomfort.
- **Explains every wave system**, not one blended sea: "2.9 m primary swell at 10.8 s ahead (steepness 0.016)", and cross seas where two systems meet. Every flag gives its reason with numbers. No reason, no flag.
- **Reports discomfort by kind**: seasickness, slamming, rolling, heel, confused sea. There's no score and no "best departure"; nothing is added together.
- **Helps you choose.** **Compare routes** runs up to 8 of your saved routes from the same start, side by side against the limits you set for this trip, so you can rule some out. **Week ahead** lays one route's forecast week out as a grid, a departure every 3 hours, with the departures that meet your limits ticked; good windows show as runs of ✓. **From here** does the same for the rest of an active route from the boat's position. It never picks for you.

How it gets there:

- **Times the passage.** It splits the route into short segments and estimates when the boat reaches each one, from your boat's polar in [Polar Management](#polar-management) or, without one, a fixed fallback speed. Upwind and downwind legs are sailed at the best VMG angle, and both tacks or gybes are rated.
- **Fetches forecasts** from [Open-Meteo](https://open-meteo.com/): wind, gusts, and the sea broken into wind sea and up to three swells, for the whole passage window.
- **Describes every segment** in plain language: point of sail, wind, the wave systems that matter and where they hit the boat, the sail you'd carry and how far it heels.
- **Suggests a sail plan.** For each departure, when to reef and shake out, from your boat's reef point and your heel tolerance. Reefs come before they're needed, before dusk where it helps, and shake-outs wait out short lulls, the night and strong-wind hazards.
- **Builds a boat profile** from your settings, the boat's own Signal K data, a built-in list of boat models, or an estimate, and shows which source each figure came from.
- **Draws on the chart** when you ask: one departure's flagged segments, forecast gaps and sail changes as Freeboard-SK notes and regions.
- **Stays light.** Nothing runs in the background. It works only when you ask for an assessment, and caches forecasts, so it suits a Raspberry Pi.

## Requirements

- A Signal K server, version 2 or later, on Node 22 or later.
- **Internet access when you run an assessment**, to fetch forecasts. Saved assessments can be read later without it.
- A route in the server's resources. [Freeboard-SK](https://github.com/SignalK/freeboard-sk), which ships with the server, is the easiest way to draw one.
- Recommended: the Polar Management plugin with a polar for your boat (see [Polar Management](#polar-management)), and your boat's first reef point (see [Sail plan](#sail-plan)). Both make the results much better.
- Recommended for coastal passages and tidal straits: the tidal-currents plugin (see [Tidal currents](#tidal-currents)).
- The forecasts are free for **non-commercial use only**; see [Forecast data and its terms](#forecast-data-and-its-terms).

## Install

The plugin isn't published to the Signal K App Store. Install it from source on the machine running the server:

```sh
git clone https://github.com/asnider6/signalk-route-comfort.git
cd signalk-route-comfort
pnpm install
pnpm build
cd ~/.signalk && npm install /path/to/signalk-route-comfort/apps/signalk-route-comfort
```

Then restart the Signal K server.

## Getting started

1. **Enable it.** In the admin UI, under **Server → Plugin Config → Route Comfort**, enable the plugin.
2. **Describe the boat.** At the least, set the length overall (or pick your boat model from the list, or have `design.length` in Signal K) and the fallback speed. Install Polar Management and give it your polar if you have one. Under **Sail plan (reefing)**, enter the apparent wind at which you put in your first reef.
3. **Draw a route** in Freeboard-SK and save it.
4. **Open the web app** under **Webapps → Route Comfort**. It's listed only while the plugin is enabled.
5. **Pick the route and the departure times** to compare (by default now, +6 h, +12 h and +24 h) and run the assessment. It takes a few seconds.
6. **Compare the departures.** Each card shows the safety badge and the discomfort kinds that reach moderate or worse. Click a card to see its sail plan, the conditions over time, and each segment.
7. **Ask why.** Open **Why** on any segment to see the forecast figures, what was computed from them, and the reason behind every flag.
8. **Show it on the chart** (optional). Allow chart drawing in the plugin settings, then press **Show on chart** on a departure. **Clear from chart** removes it.

**From here.** If a route is active, the app opens in **From here**: the assessment starts at the boat's position, now, and covers what's left of the route. Pick another saved route from the list to join it at the waypoint nearest the boat. If the boat is already within 10 m of the first waypoint, the passage starts at that waypoint. Choose **Plan a departure** to compare departure times instead. With no active route or no position from the boat, the app opens in **Plan a departure**.

**Compare routes.** Tick up to 8 routes (the active route is ticked first), choose **From here** or a departure time, and press **Compare**. Each route gets a column, in the order you ticked them. **Open** on a column shows that route's full assessment below the grid, from the same start. **From here** is offered only when the boat has a position.

**Week ahead.** Pick a route and press **Show the week**.

- **Departures** run every 3 hours, at 00, 03, 06 … on your local clock, from the next one after now until the passage would run past the end of the forecast (about 8 days).
- **How many** depends on the passage time, estimated from the route's length at the fallback speed. The line above the button gives the count. A route that takes longer than the forecast reaches gets a sentence saying so instead.
- **Each cell** is coloured by the worst level for that departure, outlined when it is over your limit, and marked `?` where a forecast gap leaves it undecided. The bottom row ticks the departures that meet every limit.
- **Press a departure's time** to open its full assessment below the grid; press it again to close it. Open up to 12 and they sit side by side as cards, in time order.

![The week ahead for one route: a departure every 3 hours as columns, hazards and each kind of discomfort as rows, and a limits row ticking the departures that meet this trip's limits](docs/images/week-ahead.jpg)

Running an assessment needs a Signal K user with read/write access. Reading saved assessments needs read access.

## Reading the results

**Departure cards.** The safety badge reads `Safety warning`, `Safety caution` or `No hazards found`, never "safe". A chip appears for each kind of discomfort that reaches moderate or worse, with how much of the trip it covers. A departure that runs past the end of the forecast, or through a place or time with no wind forecast or no breakdown of the sea, shows its forecast gaps beside the badge.

**Conditions over time.** One lane per kind of discomfort, a lane for the sail plan, and ticks for safety hazards. Patterns, not just colours, tell the levels and sail steps apart.

![Discomfort by kind over the passage, with the sail plan lane and hazard ticks](docs/images/discomfort-strip.jpg)

**Sail plan.** Each change says where and when, what to do, and why, with flags such as night or a big sea. It also says when a reef is suggested before dusk, and when a reef is kept and why.

![The sail plan for one departure: leave with full sail, reef as the wind builds, shake out as the gusts ease, and keep a reef through the night](docs/images/sail-plan.jpg)

**Why.** Every figure is labelled with its source: forecast, computed, your settings, Signal K, the boat model, or estimated.

![A segment with its Why panel open: wind, waves, boat, sail and the reason behind each flag](docs/images/segment-why.jpg)

### Your limits

In **From here**, **Compare routes** and **Week ahead**, set what you'll accept on this trip. **Hazards** is `none` (the default) or `cautions accepted`. A warning-level hazard never passes. Each kind of discomfort is `low`, `up to moderate` (the default) or `any`. **Over your limits** then lists each stretch that goes over, in time order, with the reason and the numbers, and the conditions strip marks those stretches. Changing a limit updates the list at once. The limits are remembered in this browser only; the server doesn't store them.

A forecast gap never passes a limit. A stretch with no forecast shows as `Safety checks unknown` or `<kind> unknown`, never as within your limits. There's no ranking: the list shows what is over, and you decide.

In **Compare routes**, each row (passage time, hazards, each kind of discomfort) shows the worst level on that route and how long it lasts. A cell over your limit is outlined, and a cell that forecast gaps leave undecided is hatched and says how many hours are unknown. A route that meets every limit says `✓ meets your limits` and nothing more. Passage times show how much slower each route is than the fastest. A route that can't be read, for example one deleted since you ticked it, keeps its column with the reason. Changing a limit re-marks the grid without running it again. **Week ahead** reads the same way, one departure per column.

## Settings

Settings use the units sailors use: knots, nautical miles, degrees, metres and hours. Internally everything is SI.

| Setting                                                                                                                         | Default        | Notes                                                                                                                                                                                                                                                |
| ------------------------------------------------------------------------------------------------------------------------------- | -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Boat: length overall, waterline length, beam, draft (m), displacement, ballast (kg), design year, keel type, CE design category | none           | Each is optional. A figure left blank comes from Signal K, then the boat model, then an estimate, and the assessment records which.                                                                                                                  |
| Boat: model                                                                                                                     | none           | A model from the built-in list. It fills any figure not entered here or in Signal K. The list, `packages/boat/data/sailboats.json`, is from Wikipedia under CC BY-SA 4.0; see [packages/boat/data/README.md](packages/boat/data/README.md).          |
| Boat: assumed GM (m)                                                                                                            | 0.5            | Used to estimate a roll period nobody entered; 0.5 m matches a measured yacht with its rig up.                                                                                                                                                       |
| Boat: fallback speed (kn)                                                                                                       | 5              | Used without a polar, and when motoring.                                                                                                                                                                                                             |
| Boat: minimum sailing speed (kn)                                                                                                | 3              | Below this speed along the leg, the segment is motored at the fallback speed.                                                                                                                                                                        |
| Boat: natural roll period (s)                                                                                                   | none           | Your own figure, used in place of the estimate: at the dock, rock the boat, time 10 full rolls and divide by 10. The roll checks run either way.                                                                                                     |
| Tolerance: preset                                                                                                               | moderate       | `conservative`, `moderate` or `bold`. Sets every threshold, including the heel tolerance (15°, 20° or 25°).                                                                                                                                          |
| Tolerance: threshold overrides                                                                                                  | none           | Each field shows the moderate value in its description. Overrides for limits that no longer exist are ignored, with a warning.                                                                                                                       |
| Longest segment (nm)                                                                                                            | 5              |                                                                                                                                                                                                                                                      |
| Longest segment at the fallback speed (minutes)                                                                                 | 60             | The segment length is the smaller of the two.                                                                                                                                                                                                        |
| Departures to compare (hours from now)                                                                                          | 0, 6, 12, 24   | Used when a request gives no departures. At most 12.                                                                                                                                                                                                 |
| Longest passage (hours)                                                                                                         | 72             |                                                                                                                                                                                                                                                      |
| Furthest the boat may be from the route for From here (nm)                                                                      | 50             | From here refuses to join a route when the boat is farther than this from the point where it would join, and says how far it is.                                                                                                                     |
| Tidal currents: furthest a current station may be from a leg (nm)                                                               | 2              | A leg uses the nearest current station only if it is within this distance of the leg's midpoint. Used only when the tidal-currents plugin is running.                                                                                                |
| Tidal currents: lowest speed made good against a foul current (kn)                                                              | 1              | The speed along a leg is never taken below this once a foul current is applied.                                                                                                                                                                      |
| Keep forecasts for (minutes)                                                                                                    | 60             |                                                                                                                                                                                                                                                      |
| Wind forecast model (Open-Meteo)                                                                                                | `gfs_seamless` | Any Open-Meteo forecast model name.                                                                                                                                                                                                                  |
| Allow drawing an assessed departure on the chart                                                                                | off            | Lets **Show on chart** write notes and regions to Freeboard-SK. It draws one departure at a time, and drawing again replaces the route's earlier notes. **Clear from chart** works even with this off. Nothing is drawn unless you press the button. |

### Sail plan

The settings are under **Boat → Sail plan (reefing)**.

| Setting                              | Default                                                                                                                     | Notes                                                                                                                                                                                                              |
| ------------------------------------ | --------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Reef point: apparent wind (kn)       | none (18 kn)                                                                                                                | **The most useful input.** The apparent wind at which you put in the first reef. Reef points are sustained wind, not gusts. Without it, a default for a typical cruising monohull is used, and the advice says so. |
| Reef point: heel you carry there (°) | 20                                                                                                                          | Used only with the reef point.                                                                                                                                                                                     |
| Sail steps                           | full sail, first reef (0.85), second reef (0.72), second reef with a reduced headsail (0.55), third reef or storm jib (0.4) | Your inventory from full sail down, each as a fraction of full sail area, strictly decreasing.                                                                                                                     |
| Downwind reef points: true wind (kn) | 25, 32, 38, 44                                                                                                              | One per step after full sail. Gusts are checked against them too. With your own steps and no list, the defaults cover as many steps as they reach, then 6 kn more for each extra step.                             |
| Keep a reef in for at least (h)      | 2                                                                                                                           | Short lulls don't shake a reef out. Reefing is never delayed.                                                                                                                                                      |
| Reef before dusk: look ahead (h)     | 4                                                                                                                           |                                                                                                                                                                                                                    |
| Hold reefs until daylight            | on                                                                                                                          |                                                                                                                                                                                                                    |

The reef point calibrates the heel model; it doesn't decide when you reef. That comes from your heel tolerance, so a bolder preset reefs later. Upwind and on a reach, the plan reefs when the heel with the current sail would pass your tolerance, in the mean wind or in gusts. Downwind, where a boat barely heels, it reefs by true wind and gusts, and for a broaching risk. The downwind numbers are judgement, and the advice says so.

## Polar Management

Boat speed comes from the **Polar Management** plugin (`signalk-polar-management`), which this plugin recommends but does not require. Polar Management holds your boat's polar, picks the active one and applies your performance factor. Route Comfort reads speeds from it while it times a passage, and the assessment's boat section names the polar it used. The two plugins talk directly on the server; nothing is bundled and there is no install-time dependency.

Without it, or when it has no active polar, assessments still run. The boat sails at the fixed fallback speed from the settings (5 kn by default), and the report warns that no polar was used.

If you have a polar file, import it once in Polar Management with its "Jieter" import, which reads a semicolon-separated table (a header row of wind speeds in knots, then one row per wind angle in degrees with the boat speeds). It can also look up a polar by boat model, or import Expedition and TimeZero files. Make the polar active there; nothing is set up in Route Comfort.

## Tidal currents

Tidal currents come from the **tidal-currents** plugin, which this plugin recommends but does not require. It matters on coastal passages and in tidal straits, where the stream is a large part of the boat's speed; offshore, with no station nearby, nothing changes. Route Comfort reads predictions from it while it times a passage. For each segment it uses the nearest current station within range of the segment's midpoint (2 nm by default), and applies the current at the time the boat reaches it. The segment's notes give the current, the station and how far away it is, and the speed through the water and made good.

The current changes only the timing: the speed along each leg, and so each arrival time. It is applied to sailed legs and to motored ones, and a foul current never takes the speed below the lowest speed made good in the settings. The wind and waves are not adjusted for it; see [Limitations](#limitations).

Without the plugin installed, or when no station is in range, assessments run as before and the report says nothing. If the plugin is installed but stopped, has no station data loaded, or a call fails, the report carries a warning and those segments are timed without a current.

Routes from other plugins that put routes into Signal K, such as `weather-router-plus`, appear in the server's routes like any other, so you can pick them in **Compare routes**. Nothing in this plugin is specific to them.

## Signal K data and privacy

**Reads:**

- Routes, from the Resources API.
- The boat's position (`navigation.position`) and the active route (the Course API, read only), for **From here** and **Compare routes**.
- The boat's active polar, from Polar Management's service, when that plugin is installed.
- Tidal current predictions, from the tidal-currents plugin's service, when that plugin is running.
- The boat's design data, where present: `design.length`, `design.beam`, `design.draft`, `design.displacement`, `design.keel`, `design.hullType`.

**Writes:**

- Each assessment, as a `routeAssessments` resource. Route comparisons and the week ahead aren't stored.
- Freeboard-SK `notes` and `regions`, only when chart drawing is allowed and you press **Show on chart**.

**Never writes** the Course API (it only reads it), `navigation.course*` paths, or anything that controls an autopilot.

**Sends:** the route's positions and the passage times to Open-Meteo, to fetch the forecast. Nothing else leaves the server: no account, no key, no telemetry.

## Forecast data and its terms

Forecasts come from [Open-Meteo.com](https://open-meteo.com/):

- **Free for non-commercial use only.** Commercial use needs an Open-Meteo subscription. The plugin uses the free API and has no setting for a commercial API key.
- **Licensed CC BY 4.0.** The web app credits Open-Meteo and the model behind each forecast it used:
  - waves: Météo-France MFWAM (`meteofrance_wave`);
  - wind: NOAA GFS and HRRR (`gfs_seamless`, the default) or whichever model you choose;
  - total wave height, where MFWAM has none: ECMWF WAM (`ecmwf_wam025`).
- The free API is limited per IP address (under 10,000 calls a day). One assessment makes a handful of batched calls, and forecasts are cached for an hour by default.

The advisory line on every assessment names each model and its run time, or says the run time is unknown. It never guesses one.

## Limitations

What it doesn't do yet, so you know where to look elsewhere:

- **Currents only near tide stations, and the wind is taken over the ground, not over the water.** A current is applied only where the tidal-currents plugin has a station within range of the segment, and the forecast wind is not corrected for the current: the boat feels the wind over the moving water, not over the ground. A current is read only inside the forecast window, so a passage slowed past the window's end loses its current for the late segments, as it loses its forecast. Timing still gives one arrival time with no spread.
- **One forecast provider.** Forecasts come from Open-Meteo, online, when you assess. There's no Signal K Weather API source and no offline GRIB.
- **Reefing doesn't change speed.** The sail plan is advice on top of the timing, not fed back into it.
- **No slatting.** Light air with a leftover swell, where the sails stop damping the roll, isn't rated.
- **Not tested at sea.** The thresholds are rules of thumb from published sources, not values checked against logged passages. See [docs/sources.md](docs/sources.md) for how strong each one is.

## FAQ

**How is this different from signalk-passage-briefing?**
[signalk-passage-briefing](https://github.com/meri-imperiumi/signalk-passage-briefing) is a full offshore briefing for the route you're sailing: one comfort rating per hour, sail changes learned from your logbook, bulletins, official alerts, fronts and more. This plugin is narrower: it checks each wave system against seakeeping hazards for your boat, keeps those apart from discomfort, and helps you choose between routes and departure times against your own limits. The two can be used together.

**Which departure is best?**
The plugin doesn't say, on purpose. A short, rough passage and a long, gentle one aren't comparable on one scale, and only the skipper knows the crew and the boat. It lays the departures out in time order with the same readouts, so you can weigh them. In **Compare routes** and **Week ahead**, ✓ means only that a route or departure meets the limits you set; several can, and none is ranked above another.

**Why does heel read high for hours?**
Usually because the boat is close-hauled in 24 kn or more with the default reef point. Set your own reef point under **Sail plan (reefing)**; it's the input that matters most. If even your deepest step heels past your tolerance, the plan says so: the default steps have no storm sails yet.

**Does reefing change the arrival times?**
No. Timing uses your polar's speeds; the effect of reefing on speed isn't modelled, and the sail plan says so.

**What are "forecast gaps"?**
Stretches where the forecast ran out, or where there was no wind forecast or no breakdown of the sea. Those segments read "unknown" rather than calm, and the card shows the gap beside the badge. Where the wind is unknown, there's no sail plan for that stretch.

**Is a quartering swell ignored because it's long and gentle?**
No. Roll resonance is always checked. Rolling reads high when a beam or quarter sea is met within 20% of the boat's roll period, and moderate within 40%. On a broad reach or run, a quartering or following sea of 2 m or more (moderate preset) reads moderate as "rolly downwind". Without a roll period you entered, the plugin estimates one from the boat's dimensions and says so. An estimate can be well off, so the windows widen to about 32% and 47%; timing your boat's roll at the dock gives a better figure and the tighter windows. The heavy rolling hazard is separate: it fires for a steep sea met at the roll period (synchronous rolling, from the beam or quarter) or at half the roll period (parametric rolling, from any direction).

**How much should I trust the thresholds?**
Treat them as a prompt to look closer, not a verdict. They're rules of thumb from the design and the sources it cites, not values tested against real passages. Three presets are provided, and you can override any single threshold.

**The web app isn't listed under Webapps.**
It's listed only while the plugin is enabled. Enable it under **Server → Plugin Config**.

**The report says there is no polar, or that Polar Management is not installed.**
Boat speed comes from the active polar in Polar Management. Install and enable it, then give it a polar (see [Polar Management](#polar-management)). Without one, every assessment still runs, with the boat at the fixed fallback speed and a warning saying so. If Polar Management rejects your file, its import message says why; check for decimal commas (`5,4`) and convert them to points.

**An assessment returns `429`.**
One assessment runs at a time. Wait for the first to finish.

**Can I use it on a commercial vessel or in a paid service?**
Not with the free Open-Meteo API. See [Forecast data and its terms](#forecast-data-and-its-terms).

## REST API

The web app uses these. Plugin routes are under `/plugins/signalk-route-comfort`.

- `POST /assess`, with body `{ "routeId": "<route id>", "departures": ["2026-12-04T15:00:00Z", …], "tolerance": { "preset": "conservative" } }`. Only `routeId` is required. Instead of `departures`, give `"from": "here"` to start at the boat's position and the current time (`routeId` is then optional and defaults to the active route), or a fixed start `{ "position": {…}, "departure": "…", "routePointIndex": 0, "reverse": false }`; neither combines with `departures`. It returns `{ assessmentId, assessment }`. Needs read/write access, and runs one assessment at a time: a second request gets `429` until the first finishes. From here answers `409` when there's no position from the boat or no active route, `404` when the active route has been deleted, and `400` when the boat is already at the end of the route.
- `GET /here`: the boat's position and the active route, as `{ position, activeRoute }`, either of which may be `null`. Needs read access.
- `POST /survey`, with body `{ "routeIds": ["<route id>", …], "from": "here", "tolerance": { "preset": "conservative" } }`. Compares several routes from one start, with summary cells only (no segment detail). Nothing is stored.
  - **`from`** is `"here"` (the boat's position and the current time, joined to each route) or `{ "departures": ["2026-12-04T15:00:00Z", …] }` (times from each route's first point).
  - **It returns** `{ forecast, advisory, warnings, cells }`. The `cells` are in request order, route by route, and each route's departures in the order given. Time differences are across all the cells.
  - **A cell** is `{ routeId, routeName, departure, start, summary }`, or `{ routeId, routeName, departure, error }` when that route could not be read or the boat is past its end. `start` is the resolved start of a from-here cell (null otherwise); send it as `from` to `POST /assess` to replay that cell in full.
  - **Limits:** at most 8 routes and 64 departures: several routes from one start, or one route at several departures, not both. The segments of every route times the departures may total at most 16,000, so the work stays within a few seconds on a Raspberry Pi; a larger survey gets `400` before any forecast is fetched.
  - **Access and errors:** needs read/write access and shares the one-at-a-time lock with `POST /assess` (`429` while one runs). Answers `409` when there is no position from the boat, and `400` when no route could be assessed.
- `GET /assessments?routeId=<id>`: a list of saved assessments, newest first.
- `GET /assessments/<id>`: one saved assessment.
- `GET /capabilities`: what the plugin may do, as `{ "chartDrawing": true, "fallbackSpeedMps": 2.57 }`, so the web app can hide the chart buttons when drawing is off and estimate passage times for **Week ahead**. Needs read access.
- `POST /assessments/<id>/chart`, with body `{ "departure": "2026-12-04T15:00:00Z" }`: draws that departure in Freeboard-SK, replacing the route's earlier notes. Returns `204`. Needs read/write access and the drawing setting on.
- `DELETE /chart/<routeId>`: removes the route's notes and regions from the chart. Returns `204`. Needs read/write access.
- `GET /signalk/v2/api/resources/routeAssessments`: the same documents, through the Resources API.

## Development

The repository is a pnpm workspace in strict TypeScript. The plugin is the app in `apps/signalk-route-comfort`; the rest of the code is in packages under `packages/`. The assessment core (`apps/signalk-route-comfort/src/core`) and the pure packages have no I/O and no clock. Forecast access sits behind the `SeaStateSource` interface in `packages/open-meteo`. The Signal K layer is in the app's `src/plugin`, and the Preact web app is in its `web/`.

### Repository layout

- `apps/signalk-route-comfort`: the plugin. Its `src/core` assembles the assessment, reports and departure summaries; `src/plugin` is the Signal K layer; `web/` is the Preact web app. It bundles the packages below into one installable folder.
- `packages/kernel`: shared types, angle helpers, units, number formatting and the provenance record. Pure.
- `packages/route-timing`: segments a route and times each segment from a boat speed model and the wind; sunrise and sunset. Pure.
- `packages/sea-state`: wave and geometry analysis, seakeeping hazards and discomfort from the sea's motion. Pure.
- `packages/sail-plan`: the heel model, the sail plan and the reef schedule, and heel discomfort. Pure.
- `packages/boat`: the boat estimator, the list of boat models (CC BY-SA, licensed separately) and, in `/signalk`, the reader for Signal K's `design.*` paths. Pure apart from `/signalk`.
- `packages/open-meteo`: the `SeaStateSource` interface and its Open-Meteo implementation, with a cache. The only code that uses the network.

Each package has its own README. The packages are private and not published yet.

### Design

[docs/architecture.md](docs/architecture.md) walks through a request end to end, the trade-offs behind these choices, and where to make a change.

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

- **A pure core.** Segmenting the route, timing the passage, the wave and geometry analysis, the hazard and discomfort rules and the sail plan are pure functions in the app's `src/core` and in `packages/route-timing`, `packages/sea-state` and `packages/sail-plan`. They never import Signal K, touch the network or filesystem, or read the clock: the time is passed in. That makes every rule testable with plain data.
- **Effects at the edges.** Forecasts come through one `SeaStateSource` interface. The Open-Meteo implementation is the only code that makes network calls, and the tests replace it with recorded responses, so the suite runs offline and gives the same result every time.
- **Functional and immutable throughout.** Readonly types, no classes, no mutation, enforced by `eslint-plugin-functional` as errors with zero warnings allowed. The few side-effecting lines at the edges are disabled one by one, each with a reason.
- **A view model apart from the view.** The web app's view model is plain TypeScript with no Preact imports, and is tested on its own; the components only render it.
- **Every figure has a provenance.** Each value in an assessment records where it came from (forecast, computed, your settings, Signal K, the boat model or an estimate), and every flag carries a reason with its numbers.
- **Light enough for a Raspberry Pi.** No background polling; work happens only on request, forecasts are cached, and large comparisons are capped before any forecast is fetched.

Development needs Node 22 or later and pnpm; the pnpm version is pinned in `package.json`, and `corepack enable` picks it up.

```sh
pnpm install
pnpm verify      # typecheck, lint, format check and all tests (no network: the tests use recorded fixtures)
pnpm format      # rewrite the code in the project's Prettier style
pnpm build       # apps/signalk-route-comfort: dist/ (the plugin, bundled with its packages), public/app.js (the web app) and data/ (the boat models)
pnpm check:pack  # packs the plugin and each library, and checks every tarball holds what it needs (the plugin also runs from a plain install)
```

### Local Signal K server in Docker

`compose.yaml` runs `signalk/signalk-server` on <http://localhost:3000>, bound to this machine only. It plays sample NMEA 0183 data, so there is a boat moving. The plugin package (`apps/signalk-route-comfort`) is mounted read-only at `/plugin`, and server data is kept in `dev/signalk-data/`, which git ignores. Freeboard-SK is included in the image.

1. Build, then start the server:

   ```sh
   pnpm build
   docker compose up -d
   ```

2. Open <http://localhost:3000> and create the admin user. Signal K asks for one on first visit, because the image runs with security on.

3. Link the plugin into the server, once, then restart:

   ```sh
   docker compose exec signalk sh -c 'cd ~/.signalk && npm install /plugin'
   docker compose restart signalk
   ```

   `npm install` of a folder makes a symlink, so the server loads `dist/` and `public/` straight from your checkout.

4. Under **Server → Plugin Config**, enable **Route Comfort**. **Webapps → Route Comfort** then appears.

After changing code, run `pnpm build` and `docker compose restart signalk`. For web-app-only changes, `pnpm --filter signalk-route-comfort build:web` and a browser reload are enough.

### Loading the fixture routes

The design's two test routes are in `packages/route-timing/test/fixtures/routes/`:

- `puget-sound.json`: Shilshole → Point Wilson → Port Angeles → Neah Bay.
- `offshore-newport.json`: Neah Bay → 100 nm offshore → Newport, OR.

Draw them in Freeboard-SK, or post them through the Resources API with a token:

```sh
TOKEN=$(curl -s -X POST -H 'content-type: application/json' \
  -d '{"username":"admin","password":"<your password>"}' \
  http://localhost:3000/signalk/v1/auth/login | node -pe 'JSON.parse(require("fs").readFileSync(0)).token')

for f in packages/route-timing/test/fixtures/routes/*.json; do
  curl -s -X POST -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' \
    --data-binary @"$f" http://localhost:3000/signalk/v2/api/resources/routes
done
```

Then pick a route in the web app and run it.

### Without Docker

With a Signal K server installed natively:

```sh
pnpm build
cd apps/signalk-route-comfort && npm link  # in this repository
cd ~/.signalk && npm link signalk-route-comfort
```

Restart the server, then enable the plugin as above.

### Screenshots

The images in `docs/images/` are from the Newport fixture route against a live forecast, so the figures in them are one day's weather, not test values.

## How this was built

I wrote this with Claude Code as a pair programmer. I set the goals and made the design decisions; the code was written with it, under strict typing and test-driven development (1,300+ tests), with a review at each stage. The sailing rules come from published sources, each cited in the app and labelled as judgement where it is; [docs/sources.md](docs/sources.md) lists every figure and rule with its source and how strong the evidence is. I'd especially value feedback from sailors on where the advice is wrong.

## Issues

Bugs and ideas: [GitHub issues](https://github.com/asnider6/signalk-route-comfort/issues).

## License

Apache-2.0. Forecast data © Open-Meteo.com and the model providers above, CC BY 4.0. Boat data from Wikipedia, CC BY-SA 4.0.
