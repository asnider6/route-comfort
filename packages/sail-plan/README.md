# @route-comfort/sail-plan

How much sail the boat needs along a route, and how much it heels. It turns the wind and sea on each segment into a reefing schedule and a heel discomfort rating. Advice only: nothing feeds back into the routing.

- `calibrate`, `heelRad`, `heelPhrase` and `fmtHeel`: a heel model calibrated from the skipper's first reef point.
- `requiredSail` and `carriedSail`: the sail step each segment needs, and the one actually carried. `defaultSailPlanConfig`, `DEFAULT_SAIL_STEPS` and `SailPlanConfig` describe the plan.
- `sailSchedule`: turns the required steps into a passage-long plan. Reefs go in when needed and come out only when the lighter step holds, and not in the dark. Flags (`SailFlag`) say what makes a change harder.
- `heelDiscomfort`: the heel rating, with its reason. Also exports `HEEL_LABEL` and `HEEL_SOURCE`.
- `HeelThresholds`, `HEEL_MODERATE` and `HEEL_SCALED_KEYS`: the limits it reads.

**Pure.** No Signal K, no I/O, no clock. It depends on `@route-comfort/kernel` and `@route-comfort/sea-state`.

`@route-comfort/sail-plan/test-support` holds helpers for tests. It resolves through the `source` export condition and is not part of the built package.

Not published yet. Licence: Apache-2.0 ([LICENSE](LICENSE)).
