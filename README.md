# 40c3nav

An unofficial vector map of the 40C3 venue. It takes the data from the public [c3nav](https://40c3.c3nav.de/) API,
packs it into one small file and draws it with MapLibre. After the first visit, it also works offline.

**Open the map: <https://michaelkreil.github.io/40c3nav/>**

## What it adds to c3nav

- **Vector map instead of images.** It stays sharp at every zoom level, can be turned and tilted, and moves smoothly. The
  whole venue with all floors is one file of about 150 KB.
- **Works offline,** including search, directions and talks. On phones it can be added to the home screen like an app.
- **Directions without a server.** Routes are calculated in the browser and lead across the open floor of the halls. Tap a
  place or any spot on the map to start there.
- **Talks and sessions.** The cards of lecture halls, stages and many other places show what is on now and what comes next,
  with links to the schedule.
- **Search that sorts by distance.** "Toilet" lists the nearest ones first, from your pin, the selected place or the middle
  of the map. Words like "WC", "Klo" and "bathroom" all work, and accents are optional.
- **Pins.** Press long on the map, or click with the right mouse button, to mark a position. It can be shared
  ("You can find me here"), and be the start or the destination of a route. The position is only in the link.
- **Every place is visible.** The symbols of all assemblies are always shown and grow with the map. Only names make way for
  each other.
- **Seven themes,** each in light and dark: from high contrast to CGA, and one that looks like c3nav.
- **Private.** There are no cookies, accounts or statistics. Apart from the page itself, only the street map is loaded,
  from [VersaTiles](https://versatiles.org).

c3nav is still the better choice for exact walls and doors, for routes without stairs, for changes of the last hour, and for
finding your own position. This map would not exist without its data.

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
| Talks | `scripts/talks.ts` | `data/talks.json`: talks and sessions, from the [schedule](https://api.events.ccc.de/congress/2026/schedule.json) |
| Halls | `scripts/halls.ts` | `scripts/halls.json`: outer walls of the halls and four neighbouring buildings from OpenStreetMap, renewed by hand with `npm run halls` |
| Own shapes | `scripts/edits.geojson` | Closed rooms, walls and doors that we drew ourselves, see [below](#comparing-with-c3nav) |
| Pack | `scripts/pack.ts` | `public/venue.json`: coordinates as centimetre differences |
| Paths | `scripts/paths.ts` | `scripts/paths.json`: main paths for the directions, renewed by hand with `npm run paths` |
| Icons | `scripts/icons.ts` | `src/icons.json`: only the symbols in use |
| App icon | `scripts/app-icon.ts` | `public/icon-*.png`: from `public/icon.svg`, renewed by hand with `npm run app-icon` |
| Link preview | `scripts/preview-image.ts` | `public/preview.png`: a picture of the map, renewed by hand with `npm run preview-image` |
| Compare | `scripts/tiles.ts`, `tools/compare/` | An internal page that shows differences to c3nav's images, see below |
| Draw | `src/` | GeoJSON sources in MapLibre, one level at a time |

- **Format:** described in `src/format.ts`. Raise its number after an incompatible change.
- **Themes:** `src/themes.ts`. Every theme has a light and a dark scheme. A new entry in the list appears in the menu.
  The tests check that its labels are readable.
- **Place categories and label tiers:** `scripts/pack.ts` assigns every place to a category, which sets its colour,
  and to a tier, which sets how early its label appears. The zoom levels of the tiers are in the `LABELS` table in
  `src/style.ts`.

## Directions

`src/route.ts` calculates routes in the browser, so they also work offline:

- **Halls are open spaces.** `src/floor.ts` puts a grid with half-metre cells on the floor and looks for the shortest way
  between the tables, with a preference for the aisles. `src/plan.ts` collects what is in the way.
- **Doors, stairs and small rooms** come from a network of known paths. It is based on 100 requests to c3nav's public
  route search (`scripts/paths.ts`), whose answers `scripts/network.ts` joins.

The line is dotted where the exact way to a place is not known. Travel times assume 1 m/s, like c3nav.

## Comparing with c3nav

`npm run compare` downloads c3nav's map images (about 1 MB) and opens a page that puts them next to our map, with a slider,
the differences in colour, and a list of the largest ones. It shows mistakes in our data and in the c3nav theme. What is
left are mostly inner walls and closed rooms, which c3nav does not give to guests. The page and the images are not published. Walls and doors must not be traced from the images, see [ROADMAP.md](ROADMAP.md).

The page can also draw what c3nav does not give to guests, after a look on site: closed rooms, walls and doors. While
drawing, it only shows our own map. Every shape is saved at once in `scripts/edits.geojson`, which has to be committed.
The map shows the shapes, and routes lead around them and through the doors. The file can also be edited by hand. Every
shape needs the properties `kind` (`closed` for an area, `wall` or `door` for a line) and `level` (like `"0"` or `"Z"`).

## On the home screen

Safari on iPhones never hides its bars completely. Added to the home screen, the map opens like an app, without them.
`public/manifest.webmanifest` describes this app, and `src/install.ts` explains the steps to visitors with an iPhone. The app
does not share its storage with Safari, so it needs a connection when it is opened for the first time.

## Updates

The browser stores the venue data and looks for a newer `venue.json` once an hour while it is online.

`.github/workflows/deploy.yml` publishes the site on GitHub Pages after every push to `main`. It also runs every hour,
and publishes again if the map or the talks have changed. In the settings of the repository, the source of GitHub Pages has to be
"GitHub Actions". GitHub pauses the hourly runs if a public repository has no activity for 60 days.

## Limits

- **Rooms are simplified.** The outer walls of the halls are exact, but c3nav gives guests only a rectangle for each
  room, and no doors. Some rooms therefore overlap or are too large. See [ROADMAP.md](ROADMAP.md).
- **Routes can be outdated or wrong.** If c3nav closes or opens a path, this map only knows it after `npm run paths`. A
  way through a hall can also lead past something that is not on the map. Every route therefore has a link to the same
  route in c3nav.
- **Routes are not step-free.** They use stairs and escalators.
- **Talks can be outdated.** A change in the schedule takes an hour or more to appear. The card of a place shows
  how old the schedule is, and links to the official one.
- **Many sessions have no place.** Rooms of the schedule are only matched with places of the same name. `npm run pack` lists
  the others, and they can be linked by hand in `scripts/rooms.ts`.

## Licence and credits

The code is under the [MIT licence](LICENSE). It does not cover the map data (including `scripts/halls.json` and `scripts/paths.json`) and the icons:

Venue data and paths: c3nav. Schedule: Chaos Computer Club. Street map and hall outlines: © OpenStreetMap contributors (ODbL). Tiles, fonts and base style:
VersaTiles. Icons: Material Symbols by Google (Apache 2.0).

The c3nav maintainers do not accept contributions made with generative AI. This project was written with it, so do not
submit any of this code there.
