# @route-comfort/route-timing

Turns a route into timed segments: cuts the legs into segments, works out when the boat reaches each one from a boat speed model and the wind there at that time, and tells day from night.

- `segmentRoute` and `segmentMaxLengthM`: cut a route's points into segments no longer than a set length. `isRouteError` recognises the error thrown for a route that cannot be used.
- `buildTimeline`: the ETA chain. Each segment starts when the previous one ends, and its speed comes from a boat speed model (or a fallback speed when there is none), sailing upwind and downwind legs at the best VMG angle. An optional last argument, `currents` (a `CurrentInput`: a lookup and the lowest speed made good), applies a tidal current to the speed along each leg and adds a note with the numbers. Also exports `SailingParams`, `TimedSegment`, `SailedOption` and `SegmentMode`.
- `BoatSpeedModel`: what the timeline needs from a boat's speed: `speedAt(twsMps, twaRad)`, `bestVmg(twsMps, "up" | "down")` and `lightestTwsMps`. Pass one as `SailingParams.speedModel`, or `null` to time every segment at the fallback speed.
- `currentLookupFrom` and `madeGoodWithCurrent`: build a synchronous `CurrentLookup` from per-station `CurrentSeries` (interpolating in time), and work out the speed made good along a leg from the speed through the water and a current. The types are `CurrentInput`, `CurrentLookup`, `CurrentReading`, `CurrentSample`, `CurrentSeries`, `CurrentSource` and `MadeGood`. `setRad` is the direction the water flows towards.
- `routeFromHere` and `JoinRule`: start a route from the boat's position instead of its first point.
- `isNight`: whether it is dark at a position and time.
- `distanceM`, `initialBearingRad` and `destinationPoint`: great-circle helpers.

## Off Signal K

route-timing has no polar reader and does not depend on `polar-math`. To time a route off Signal K, build a `BoatSpeedModel` from a polar table with [polar-math](https://www.npmjs.com/package/polar-math) (the maths behind Polar Management):

```ts
import { Polar } from "polar-math";
import type { BoatSpeedModel } from "@route-comfort/route-timing";

// table: a polar table in polar-math's format, in SI units (m/s, radians)
const polar = Polar.fromTable(table);

const speedModel: BoatSpeedModel = {
  speedAt: (twsMps, twaRad) => polar.speedAt({ tws: twsMps, twa: twaRad }).value ?? 0,
  bestVmg: (twsMps, dir) => {
    const targets = polar.targetsAt({ tws: twsMps }).value;
    const target = dir === "up" ? targets?.beat : targets?.run;
    return target ? { angleRad: target.twa, boatSpeedMps: target.speed } : { angleRad: dir === "up" ? 0 : Math.PI, boatSpeedMps: 0 };
  },
  lightestTwsMps: table.axes.tws[0] ?? 0,
};
```

**Pure.** No Signal K, no I/O, no clock: time is an argument. It depends on `@route-comfort/kernel` and `suncalc`.

`@route-comfort/route-timing/test-support` holds the two fixture routes (Puget Sound and offshore to Newport) and a sample polar file with `tableSpeedModel` to build a `BoatSpeedModel` from it, for tests. It resolves through the `source` export condition and is not part of the built package.

Not published yet. Licence: Apache-2.0 ([LICENSE](LICENSE)).
