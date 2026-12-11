# @route-comfort/kernel

The small shared base the other packages build on: types, angle helpers, unit conversions, number formatting for reason strings, and the `Valued<T>` provenance record. It has no dependencies.

- Types: `LatLon`, `WaveSystem`, `PointConditions` and `ConditionsLookup` (what a forecast source returns), `SailedOption`, `SegmentMode`, `WaveKind`, `WaveSide` and `AngleClass`.
- Angles (radians): `wrap2Pi`, `wrapPi`, `angleDiffRad` and `interpolateAngleRad`. Every angle in the other packages passes through these.
- Units: `knToMps`, `mpsToKn`, `nmToM`, `mToNm`, `degToRad` and `radToDeg`. Values are SI everywhere else; these are for the edges.
- Formatting: `fmtKn`, `fmtKnVs`, `fmtDegVs`, `fmtM`, `fmtS`, `fmtDeg`, `hoursPhrase`, `waveLabel`, `sideLabel` and the other helpers that put numbers into reasons.
- Provenance: `Valued<T>` and `entered`, `fromSignalK`, `fromModel` and `estimated`, which record where a figure came from.

**Pure.** No Signal K, no I/O, no clock.

Not published yet. Licence: Apache-2.0 ([LICENSE](LICENSE)).
