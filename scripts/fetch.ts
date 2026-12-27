/**
 * Downloads the map from the c3nav API into data/. Does nothing if the map has not changed.
 * Set C3NAV_API_KEY to use a personal key instead of guest access.
 */
import { access as exists, mkdir, readFile, writeFile } from 'node:fs/promises';

const API = process.env.C3NAV_API ?? 'https://40c3.c3nav.de/api/v2';
const KEY = process.env.C3NAV_API_KEY ?? 'anonymous';
const PARALLEL = 4; // be kind to the server
const DATA = new URL('../data/', import.meta.url);

async function get(path: string): Promise<any> {
	for (let attempt = 1; ; attempt++) {
		try {
			const response = await fetch(`${API}/${path}`, {
				headers: { 'X-API-Key': KEY },
				signal: AbortSignal.timeout(60_000),
			});
			if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`);
			return await response.json();
		} catch (error) {
			if (attempt === 3) throw error;
			await new Promise((r) => setTimeout(r, 1000 * attempt));
		}
	}
}

async function inParallel<T, R>(items: T[], run: (item: T) => Promise<R>): Promise<R[]> {
	const results: R[] = new Array(items.length);
	let next = 0;
	const worker = async () => {
		while (next < items.length) {
			const i = next++;
			results[i] = await run(items[i]);
		}
	};
	await Promise.all(Array.from({ length: PARALLEL }, worker));
	return results;
}

/** The outer walls of the halls come from OpenStreetMap. They hardly ever change, so one download is enough. */
const HALLS = new URL('halls.json', DATA);
async function fetchHalls(): Promise<void> {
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
	await writeFile(HALLS, JSON.stringify(elements));
	console.log(`Downloaded the outlines of ${elements.length} halls.`);
}
await mkdir(DATA, { recursive: true });
if (!(await exists(HALLS).then(() => true, () => false))) await fetchHalls();

const update = (await get('updates/fetch/')).last_map_update as string;
const access = KEY === 'anonymous' ? 'guest' : 'key';
const previous = await readFile(new URL('meta.json', DATA), 'utf8').then(JSON.parse, () => null);
if (previous?.mapUpdate === update && previous.access === access && !process.argv.includes('--force')) {
	console.log(`Map ${update} is already up to date (use --force to download again).`);
	process.exit(0);
}

const endpoints: Record<string, string> = {
	settings: 'map/settings/',
	projection: 'map/projection/',
	locations: 'map/locations/full/',
	levels: 'mapdata/levels/',
	labelsettings: 'mapdata/labelsettings/',
	locationgroups: 'mapdata/locationgroups/',
	locationgroupcategories: 'mapdata/locationgroupcategories/',
};
for (const name of ['spaces', 'areas', 'pois', 'stairs', 'ramps', 'holes', 'columns', 'obstacles', 'lineobstacles']) {
	endpoints[name] = `mapdata/${name}/?geometry=true`;
}

const names = Object.keys(endpoints);
const results = await inParallel(names, (name) => get(endpoints[name]));
const files = Object.fromEntries(names.map((name, i) => [name, results[i]]));

// Guests do not get room outlines, but c3nav offers a simplified rectangle for each room.
const hidden = files.spaces.filter((space: any) => !space.geometry);
const footprints = await inParallel(hidden, (space: any) => get(`map/locations/${space.id}/geometry/`));
files.footprints = Object.fromEntries(footprints.map((f) => [f.id, f.geometry]));

for (const [name, content] of Object.entries(files)) {
	await writeFile(new URL(`${name}.json`, DATA), JSON.stringify(content));
}
// Last, so that an interrupted run is not mistaken for a complete one.
await writeFile(
	new URL('meta.json', DATA),
	JSON.stringify({ mapUpdate: update, access, fetchedAt: new Date().toISOString() }),
);
console.log(`Downloaded map ${update}: ${files.spaces.length} rooms, ${hidden.length} of them simplified.`);
