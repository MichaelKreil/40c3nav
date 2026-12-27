# Later versions

## Fewer buttons on phones

In Safari on an iPhone, there is not enough height for the floors, the pin button and the map controls below each other, so
the pin button sits in the middle of the map. The controls for zooming and turning could go, because two fingers do the
same. Open question: without the compass, a turned or tilted map needs another way back.

## Step-free routes

Routes avoid elevators, like c3nav's default. A switch for step-free routes needs the paths to all elevators and ramps,
which `scripts/paths.ts` could collect with c3nav's route options.

## Inner walls and doors

They are traced from c3nav's public map images (`npm run walls`), because its API does not give their shapes to guests.
**c3nav has not agreed to this yet.** If they do not want it, emptying the list of features in `scripts/walls.geojson`
is enough to remove everything. With a key for the base map data in `C3NAV_API_KEY`, `npm run data` would use the real
outlines of the rooms instead.

What someone has seen on site can be drawn with `npm run compare`.

The following source may not be used without permission:

- **Hamburg Messe** publishes a ground plan of every hall and floor as a vector PDF
  (<https://www.hamburg-messe.de/locations/downloads>). Every plan says that it may not be copied or passed on without
  approval by Hamburg Messe und Congress GmbH.
