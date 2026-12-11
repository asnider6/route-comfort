# @route-comfort/sea-state

What the sea does to a boat, wave system by wave system: the conditions on board for one segment, the seakeeping hazards, and the discomfort from the sea's motion. Hazards (safety) are kept apart from discomfort. Every rating carries a reason with the actual numbers.

- `buildConditions` and `ConditionsRecord`: for one sailed option on one segment, what each wave system (wind sea and swells) does against the boat's heading, speed and figures. `analyzeWave` is the wave and geometry analysis behind it.
- `evaluateHazards`: breaking seas, broaching and surf-riding, resonant and parametric rolling, the boat's design category, strong wind (gusts or sustained wind past a limit), and a big sea whose direction is unknown (rated on height alone), at most one hazard per kind. Also exports `HAZARD_ORDER`, `HAZARD_LABEL` and `HAZARD_SOURCE`.
- `evaluateDiscomfort`: seasickness, slamming, roll and confused sea, each with a level. Also exports `SEA_MOTION_LABEL` and `SEA_MOTION_SOURCE`. Missing data is `unknown`, never `none`.
- `apparentWind` and `PointOfSail`.
- `SeaStateThresholds`, `SEA_STATE_MODERATE` and `SEA_STATE_SCALED_KEYS`: the limits the rules read. None are hard-coded in the rules.
- `SeakeepingBoat`: the boat figures the rules need.

**Pure.** No Signal K, no I/O, no clock. It depends on `@route-comfort/kernel`.

`@route-comfort/sea-state/test-support` holds record builders for tests. It resolves through the `source` export condition and is not part of the built package.

The thresholds are provisional rules of thumb. [docs/sources.md](../../docs/sources.md) lists each figure and rule with its source and how strong the evidence is.

Not published yet. Licence: Apache-2.0 ([LICENSE](LICENSE)).
