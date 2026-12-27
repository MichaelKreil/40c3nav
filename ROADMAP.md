# Later versions

## Routing

A first version worked: c3nav calculates the route, and the map draws it floor by floor. The tested code for the
request is in `later/route.ts`; the buttons and the drawing have to be written again.

- The c3nav API rejects the CORS preflight request for `POST /api/v2/routing/route/`, so the web server has to
  forward `/api` to c3nav.
- The third coordinate of a route point is its altitude, not its level.
- Offline routing would need c3nav's routing graph, which guests cannot download as far as we know.

## Inner walls and doors

Neither source may be used without permission:

- **c3nav** has the exact data, but gives it only to accounts with access to the base map data. With such a key in
  `C3NAV_API_KEY`, `npm run data` would use the real room outlines. Doors would still have to be added.
- **Hamburg Messe** publishes a ground plan of every hall and floor as a vector PDF
  (<https://www.hamburg-messe.de/locations/downloads>). Every plan says that it may not be copied or passed on without
  approval by Hamburg Messe und Congress GmbH.
