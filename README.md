# 40c3nav

An unofficial vector map of the 40C3 venue. It takes the data from the public [c3nav](https://40c3.c3nav.de/) API,
packs it into one small file and draws it with MapLibre. After the first visit, it also works offline.

## Run it

```sh
npm install
npm run data   # download and pack the map
npm run dev
```

Offline use needs the production version: `npm run build && npx vite preview`.

## How it works

| Step | File | Result |
| --- | --- | --- |
| Download | `scripts/fetch.ts` | API responses in `data/` |
| Halls | `scripts/halls.ts` | `scripts/halls.json`: outer walls from OpenStreetMap, renewed by hand with `npm run halls` |
| Pack | `scripts/pack.ts` | `public/venue.json`: coordinates as centimetre differences |
| Icons | `scripts/icons.ts` | `src/icons.json`: only the symbols in use |
| Draw | `src/` | GeoJSON sources in MapLibre, one level at a time |

- **Format:** described in `src/format.ts`. Raise its number after an incompatible change.
- **Themes:** `src/themes.ts`. Every theme has a light and a dark scheme. A new entry in the list appears in the menu.
  The tests check that its labels are readable.
- **Place categories and label tiers:** `scripts/pack.ts` assigns every place to a category, which sets its colour,
  and to a tier, which sets how early its label appears. The zoom levels of the tiers are in the `LABELS` table in
  `src/style.ts`.

## Updates

The browser stores the venue data and looks for a newer `venue.json` once an hour while it is online.

`.github/workflows/deploy.yml` publishes the site on GitHub Pages after every push to `main`. It also runs every hour,
and publishes again if c3nav reports a change. In the settings of the repository, the source of GitHub Pages has to be
"GitHub Actions". GitHub pauses the hourly runs if a public repository has no activity for 60 days.

## Limits

- **Rooms are simplified.** The outer walls of the halls are exact, but c3nav gives guests only a rectangle for each
  room, and no doors. Some rooms therefore overlap or are too large. See [ROADMAP.md](ROADMAP.md).
- **No routing yet.** It is planned for a later version.

## Licence and credits

The code is under the [MIT licence](LICENSE). It does not cover the map data (including `scripts/halls.json`) and the icons:

Venue data: c3nav. Street map and hall outlines: © OpenStreetMap contributors (ODbL). Tiles, fonts and base style:
VersaTiles. Icons: Material Symbols by Google (Apache 2.0).

The c3nav maintainers do not accept contributions made with generative AI. This project was written with it, so do not
submit any of this code there.
