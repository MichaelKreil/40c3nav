/**
 * Downloads c3nav's map images into data/tiles/, for comparing them with our map (see tools/compare/). They are only for
 * this comparison: neither the images nor anything traced from them becomes part of the published map.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';

const SERVER = 'https://tiles.40c3.c3nav.de';
/** 0.25 metres per pixel, so an image covers 64 metres. */
const ZOOM = 2;
const SIZE = 256 / 2 ** ZOOM;
const MARGIN = 10;
const PARALLEL = 4; // be kind to the server
const DATA = new URL('../data/', import.meta.url);
const TILES = new URL('tiles/', DATA);

const json = async (url: URL) => JSON.parse(await readFile(url, 'utf8'));
const { mapUpdate } = await json(new URL('meta.json', DATA));
const { initial_bounds: [[x0, y0], [x1, y1]] } = await json(new URL('settings.json', DATA));
const levels: { id: number; on_top_of: number | null }[] = await json(new URL('levels.json', DATA));
const previous = await json(new URL('index.json', TILES)).catch(() => undefined);
if (previous?.mapUpdate === mapUpdate) {
	console.log(`The images of map ${mapUpdate} are already here.`);
	process.exit(0);
}

const tiles: { level: number; x: number; y: number }[] = [];
for (const { id, on_top_of } of levels) {
	if (on_top_of) continue;
	for (let x = Math.floor((x0 - MARGIN) / SIZE); x * SIZE < x1 + MARGIN; x++) {
		// The server counts y downwards from 0.
		for (let y = Math.floor(-(y1 + MARGIN) / SIZE); y * SIZE < -(y0 - MARGIN); y++) tiles.push({ level: id, x, y });
	}
}
console.log(`${tiles.length} images`);

const queue = tiles.values();
const found: typeof tiles = [];
await Promise.all(Array.from({ length: PARALLEL }, async () => {
	for (const { level, x, y } of queue) {
		const response = await fetch(`${SERVER}/${level}/${ZOOM}/${x}/${y}/0.webp`, { signal: AbortSignal.timeout(30_000) });
		// Where a floor has nothing, there is no image.
		if (response.status === 404) continue;
		if (!response.ok) throw new Error(`Image ${level}/${ZOOM}/${x}/${y}: HTTP ${response.status}`);
		await mkdir(new URL(`${level}/`, TILES), { recursive: true });
		await writeFile(new URL(`${level}/${x}_${y}.webp`, TILES), Buffer.from(await response.arrayBuffer()));
		found.push({ level, x, y });
	}
}));
// Last, so that an interrupted download is not mistaken for a complete one.
await writeFile(new URL('index.json', TILES), JSON.stringify({ mapUpdate, size: SIZE, tiles: found }));
console.log(`${found.length} of them exist`);
