# Data

## sailboats.json

Boat-model list: 1,243 monohulls from 6 to 25 m, used for the model dropdown and to fit the dimension estimators in `src/core/boatFits.ts`.

- **Source:** English Wikipedia, articles using the "Infobox sailboat specifications" template. Each boat keeps its article title (`model`) and revision id (`revision`).
- **Licence:** CC BY-SA 4.0 (https://creativecommons.org/licenses/by-sa/4.0/), from Wikipedia contributors. Keep this attribution when redistributing.
- **Caveat:** nearly all of those articles cite SailboatData.com. The figures are brochure values, and SailboatData is not an independent check on them.
- **Units:** lengths in metres, masses in kilograms. Unknown values are `null`.

## Rebuilding

```
python3 scripts/sailboats/fetch_wikipedia.py   # fetch the articles
python3 scripts/sailboats/build_dataset.py     # filter and write data/sailboats.json
npm run fit:boats                              # refit and regenerate src/core/boatFits.ts
```

`test/core/boatFits.test.ts` re-fits from this file and fails if `boatFits.ts` no longer matches it.
