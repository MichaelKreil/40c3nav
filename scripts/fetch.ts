/**
 * Downloads the map from the c3nav API into data/. If the map has not changed, it only notes the time of this check.
 * Set C3NAV_API_KEY to use a personal key instead of guest access.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';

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

await mkdir(DATA, { recursive: true });

const update = (await get('updates/fetch/')).last_map_update as string;
const checkedAt = new Date().toISOString();
const access = KEY === 'anonymous' ? 'guest' : 'key';
const previous = await readFile(new URL('meta.json', DATA), 'utf8').then(JSON.parse, () => null);
if (previous?.mapUpdate === update && previous.access === access && !process.argv.includes('--force')) {
	await writeFile(new URL('meta.json', DATA), JSON.stringify({ ...previous, checkedAt }));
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
	JSON.stringify({ mapUpdate: update, access, fetchedAt: new Date().toISOString(), checkedAt }),
);
console.log(`Downloaded map ${update}: ${files.spaces.length} rooms, ${hidden.length} of them simplified.`);
