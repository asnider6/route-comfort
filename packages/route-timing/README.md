# @route-comfort/route-timing

Turns a route into timed segments: cuts the legs into segments, works out when the boat reaches each one from the polar and the wind there at that time, and tells day from night.

- `segmentRoute` and `segmentMaxLengthM`: cut a route's points into segments no longer than a set length. `isRouteError` recognises the error thrown for a route that cannot be used.
- `buildTimeline`: the ETA chain. Each segment starts when the previous one ends, and its speed comes from the polar (or a fallback speed), sailing upwind and downwind legs at the best VMG angle. Also exports `SailingParams`, `TimedSegment`, `SailedOption` and `SegmentMode`.
- `parsePolar` and `Polar`: read a polar file.
- `routeFromHere` and `JoinRule`: start a route from the boat's position instead of its first point.
- `isNight`: whether it is dark at a position and time.
- `distanceM`, `initialBearingRad` and `destinationPoint`: great-circle helpers.

**Pure.** No Signal K, no I/O, no clock: time is an argument. It depends on `@route-comfort/kernel` and `suncalc`.

`@route-comfort/route-timing/test-support` holds the two fixture routes (Puget Sound and offshore to Newport) and a sample polar, with loaders, for tests. It resolves through the `source` export condition and is not part of the built package.

Not published yet. Licence: Apache-2.0 ([LICENSE](LICENSE)).
