# @route-comfort/boat

Works out a boat's figures (length, waterline, beam, draft, displacement, keel type) from what the skipper entered, what Signal K reports and a model from a list, and estimates what is still missing. Every figure carries where it came from.

- `@route-comfort/boat`: `resolveBoat`, `estimatedFields`, `loadBoatModels`, `mapSignalKKeel` and the types. Pure: no Signal K, no I/O, no clock.
- `@route-comfort/boat/signalk`: `readSignalKBoat`, which reads the `design.*` paths from Signal K (read only) and checks every value.
- `@route-comfort/boat/data/sailboats.json`: the boat-model list.

It depends on `@route-comfort/kernel`. Not published yet.

## Licences

This package has two licences.

- **Code: Apache-2.0**, the same as the rest of the repository ([LICENSE](LICENSE)).
- **`data/sailboats.json`: CC BY-SA 4.0**, from English Wikipedia contributors. It is licensed separately from the code. The licence text and attribution are in [data/LICENSE](data/LICENSE), and [data/README.md](data/README.md) describes the file. Keep the attribution when you redistribute it. The dimension estimators in `src/boatFits.ts` are fitted from this file.

## Refitting the estimators

```
pnpm --filter @route-comfort/boat fit:boats
```

This regenerates `src/boatFits.ts` from `data/sailboats.json`. `test/boatFits.test.ts` re-fits from the file and fails if `boatFits.ts` no longer matches it.
