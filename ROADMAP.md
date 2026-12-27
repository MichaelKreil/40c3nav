# Later versions

## Step-free routes

Routes avoid elevators, like c3nav's default. A switch for step-free routes needs the paths to all elevators and ramps,
which `scripts/paths.ts` could collect with c3nav's route options.

## Inner walls and doors

What someone has seen on site can be drawn with `npm run compare`. This is less exact than c3nav's own data.

The following sources may not be used without permission:

- **c3nav** has the exact data, but gives it only to accounts with access to the base map data. With such a key in
  `C3NAV_API_KEY`, `npm run data` would use the real room outlines. Doors would still have to be added.
- **c3nav's map images** show the walls and doors, but tracing them would rebuild the data that guests do not get. They are
  only used to find mistakes (`npm run compare`).
- **Hamburg Messe** publishes a ground plan of every hall and floor as a vector PDF
  (<https://www.hamburg-messe.de/locations/downloads>). Every plan says that it may not be copied or passed on without
  approval by Hamburg Messe und Congress GmbH.
