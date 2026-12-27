/**
 * Downloads the outer walls of the halls from OpenStreetMap into scripts/halls.json. They hardly ever change, so the
 * file is part of the repository. The Overpass server also refuses connections from GitHub Actions.
 */
import { writeFile } from 'node:fs/promises';

const query = `[out:json][timeout:30];
	way["building"]["name"~"^([AB][1-7]|Eingang Ost)$"](53.5585,9.968,53.5650,9.986);
	out geom;`;
const response = await fetch('https://overpass-api.de/api/interpreter', {
	method: 'POST',
	headers: { 'User-Agent': 'venue-map' },
	body: new URLSearchParams({ data: query }),
	signal: AbortSignal.timeout(40_000),
});
if (!response.ok) throw new Error(`Overpass: HTTP ${response.status}`);
const { elements } = await response.json();
if (!elements?.length) throw new Error('Overpass returned no halls.');
await writeFile(new URL('halls.json', import.meta.url), JSON.stringify(elements));
console.log(`Downloaded the outlines of ${elements.length} halls.`);
