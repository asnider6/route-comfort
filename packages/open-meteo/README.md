# @route-comfort/open-meteo

The forecast source. It fetches wind and wave forecasts from Open-Meteo, converts them to SI units and radians, and answers lookups for any position and time.

- `SeaStateSource`: the interface all forecast access goes through. `prepare(points, window)` fetches (or reuses from its cache) what a passage needs and returns a synchronous `ConditionsLookup` and a `ForecastMeta` naming the models and their run times. Also exports `ForecastGrid`, `ForecastMeta` and `ModelRun`.
- `createOpenMeteoSource`: the Open-Meteo implementation. It fetches per 0.25 degree cell and interpolates in time. Also exports `DEFAULT_WIND_MODEL`, `cellKey`, `marineForecastEndMs` and the `OpenMeteoDeps` it takes (the `fetch` and clock are passed in).
- `createTtlCache`: a small time-limited cache. `inSequence` and `reduceInSequence` run asynchronous steps one after another.

**Edge.** It is the only package that makes network calls, and it takes `fetch` and the clock as arguments so tests can replace them. It depends on `@route-comfort/kernel`.

`@route-comfort/open-meteo/test-support` serves the recorded Open-Meteo responses in `test/fixtures/open-meteo` through a fake `fetch`. To re-record them, run `pnpm --filter @route-comfort/open-meteo record`.

Forecast data is from Open-Meteo.com and the model providers, CC BY 4.0, free for non-commercial use only.

Not published yet. Licence: Apache-2.0 ([LICENSE](LICENSE)).
