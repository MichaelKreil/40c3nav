/**
 * Traces walls, closed parts, doors and the floors of rooms from c3nav's public map images into scripts/walls.geojson,
 * because its API does not give their shapes to guests, only a rectangle for every room. Run it by hand with "npm run walls". Everything from this source is in that one file.
 */
import { readFile, writeFile } from 'node:fs/promises';
import { chromium } from 'playwright';
import { decodePath, project, type Point, type Venue } from '../src/format.ts';
import { inside } from '../src/geometry.ts';
import { createCache } from '../tools/compare/cache.ts';
import { sizeOf, tilesIn } from '../tools/compare/grid.ts';
import { areaOf, grow, paint, polygonsOf, type Mask, type Polygon } from './vectorize.ts';

/** 6 centimetres per pixel. */
const ZOOM = 4;
const SCALE = 2 ** ZOOM;
const TILE = 256;
/** The images are one pixel larger. The last row and column are the first ones of the next image. */
const IMAGE = 257;
const read = async (path: string) => JSON.parse(await readFile(new URL(path, import.meta.url), 'utf8'));

const venue: Venue = await read('../public/venue.json');
const spaces: { id: number; level: number; outside: boolean; geometry?: any }[] = await read('../data/spaces.json');
const holes: { space: number; geometry: any }[] = await read('../data/holes.json');
const footprints: Record<string, any> = await read('../data/footprints.json');
const points = new Map<number, [level: number, x: number, y: number]>((await read('../data/locations.json')).map((l: any) => [l.id, l.point]));
const get = createCache();
/** Older images can show the map before its last change. */
const since = Date.parse(venue.fetchedAt);
const browser = await chromium.launch({ channel: 'chrome' });
const page = await browser.newPage();

/**
 * Only the brightness, because the image format blurs the colours. Some colours on the darker floor below are as bright as
 * closed parts, so they become a bit brighter.
 */
async function decode(images: Buffer[]): Promise<Buffer[]> {
	const result = await page.evaluate(async (list) => Promise.all(list.map(async (text) => {
		const image = await createImageBitmap(await (await fetch(`data:image/webp;base64,${text}`)).blob());
		const context = new OffscreenCanvas(image.width, image.height).getContext('2d')!;
		context.drawImage(image, 0, 0);
		const { data } = context.getImageData(0, 0, image.width, image.height);
		let out = '';
		for (let i = 0; i < data.length; i += 4) {
			const [r, g, b] = [data[i], data[i + 1], data[i + 2]];
			const brightness = Math.round(0.299 * r + 0.587 * g + 0.114 * b);
			const isColored = Math.max(r, g, b) - Math.min(r, g, b) > 14;
			out += String.fromCharCode(isColored && Math.abs(brightness - 0xaa) < 6 ? 0xc0 : brightness);
		}
		return btoa(out);
	})), images.map((i) => i.toString('base64')));
	return result.map((text) => Buffer.from(text, 'base64'));
}

const boxOf = (points: Point[]) => {
	const [xs, ys] = [points.map((p) => p[0]), points.map((p) => p[1])];
	return [[Math.min(...xs), Math.min(...ys)], [Math.max(...xs), Math.max(...ys)]] as [Point, Point];
};
const main = (level: number) => venue.levels.find((l) => l.id === level)?.parent ?? level;
const ringsOn = (level: number, shapes = venue.halls) => shapes.filter((s) => main(s[0]) === level).map((s) => decodePath(s[1][0], true));

/** Square metres, roughly. */
function sharedArea(a: Point[], b: Point[]): number {
	const [[x0, y0], [x1, y1]] = boxOf(a);
	let count = 0;
	for (let x = x0 + 0.5; x < x1; x++) for (let y = y0 + 0.5; y < y1; y++) if (inside([x, y], a) && inside([x, y], b)) count++;
	return count;
}

const features: unknown[] = [];
for (const { id: level, label } of venue.levels.filter((l) => !l.parent)) {
	const halls = ringsOn(level);
	const rooms = spaces.filter((s) => main(s.level) === level).map((s) => ({ ...s, ring: (s.geometry ?? footprints[s.id]).coordinates[0] as Point[] }));
	// Bridges and other rooms between the halls.
	const between = rooms.filter((r) => {
		const [[x0, y0], [x1, y1]] = boxOf(r.ring);
		return !r.outside && !halls.some((h) => inside([(x0 + x1) / 2, (y0 + y1) / 2], h));
	}).map((r) => r.ring);
	if (!halls.length && !between.length) continue;
	// The opening of a floor can reach into a hall that is not used there, so not all of that hall is closed.
	const onFloor = holes.filter((h) => rooms.some((r) => r.id === h.space)).flatMap(({ geometry }): Point[][] => (geometry.type === 'Polygon' ? [geometry.coordinates[0]] : geometry.coordinates.map((p: Point[][]) => p[0])));
	const unused = [...new Map(venue.halls.map((s) => [JSON.stringify(s[1]), decodePath(s[1][0], true)])).values()]
		.filter((ring) => !halls.some((h) => JSON.stringify(h) === JSON.stringify(ring)) && onFloor.some((o) => sharedArea(o, ring) > 20));
	const areas = [...halls, ...between, ...unused];

	const tiles = new Map([...areas, ...rooms.map((r) => r.ring)].flatMap((ring) => {
		const [[x0, y0], [x1, y1]] = boxOf(ring);
		return tilesIn([[x0 - 1, y0 - 1], [x1 + 1, y1 + 1]], ZOOM);
	}).map((t) => [`${level}/${t.z}/${t.x}/${t.y}`, t]));
	const answers = await Promise.all([...tiles].map(async ([key, tile]) => ({ tile, image: (await get(key, since)).image })));
	const found = answers.filter((a) => a.image);
	if (!found.length) continue;

	const [left, top] = [Math.min(...found.map((a) => a.tile.x)), Math.min(...found.map((a) => a.tile.y))];
	const width = (Math.max(...found.map((a) => a.tile.x)) - left + 1) * TILE;
	const height = (Math.max(...found.map((a) => a.tile.y)) - top + 1) * TILE;
	const grey = new Uint8Array(width * height);
	for (let i = 0; i < found.length; i += 50) {
		const batch = found.slice(i, i + 50);
		(await decode(batch.map((a) => a.image!))).forEach((pixels, k) => {
			const { x, y } = batch[k].tile;
			for (let row = 0; row < TILE; row++) grey.set(pixels.subarray(row * IMAGE, row * IMAGE + TILE), ((y - top) * TILE + row) * width + (x - left) * TILE);
		});
	}
	const [x0, y0] = [left * sizeOf(ZOOM), -top * sizeOf(ZOOM)];
	const toPixels = (ring: Point[]) => ring.map(([x, y]): Point => [(x - x0) * SCALE, (y0 - y) * SCALE]);
	const toLngLat = ([x, y]: Point) => project(venue.projection, x0 + x / SCALE, y0 - y / SCALE).map((v) => Math.round(v * 1e7) / 1e7);
	const mask = (): Mask => ({ width, height, data: new Uint8Array(width * height) });

	const allowed = mask();
	for (const ring of areas) paint(allowed, toPixels(ring));
	const around = grow(allowed, Math.round(0.5 * SCALE));
	// In openings, one sees the darker floor below, but closed parts can stand there. The same goes for everything around
	// the halls, except for the buildings that are known from OpenStreetMap.
	const openings = mask();
	for (const { space, geometry } of holes) {
		if (rooms.some((r) => r.id === space)) for (const polygon of geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates) paint(openings, toPixels(polygon[0]));
	}
	// Elevators can stand in an opening. The rectangles of such small rooms are exact, but do not include the walls.
	const small = mask();
	for (const { ring } of rooms) if (areaOf(ring) < 15) paint(small, toPixels(ring));
	grow(small, 6).data.forEach((v, i) => {
		if (v) openings.data[i] = 0;
	});
	// The data has openings that reach across other rooms. Nothing on the floor below is as bright as a room.
	const bright = mask();
	grey.forEach((v, i) => {
		if (v > 0xd2) bright.data[i] = 1;
	});
	const lit = grow(bright, 6);
	openings.data.forEach((v, i) => {
		if (v && lit.data[i]) openings.data[i] = 0;
	});
	const others = mask();
	for (const ring of ringsOn(level, [...(venue.neighbours ?? []), ...(venue.closed ?? [])])) paint(others, toPixels(ring));
	const otherBuildings = grow(others, SCALE);
	// The outlines of the halls are not exact, so some outer walls are farther out.
	grow(allowed, 2 * SCALE).data.forEach((v, i) => {
		if (v && !otherBuildings.data[i]) around.data[i] = 1;
	});

	// Closed parts are #aaaaaa with an outline of #666666. Tables have the same shape in other greys, with an outline of
	// #8c8c8c. So the search starts from pixels that only closed parts have.
	let solid = mask();
	const isFill = (i: number) => Math.abs(grey[i] - 0xaa) < 2;
	for (let y = 1; y < height - 1; y++) {
		for (let x = 1; x < width - 1; x++) {
			const i = y * width + x;
			if (!around.data[i] && otherBuildings.data[i]) continue;
			if (isFill(i) && isFill(i - 1) && isFill(i + 1) && isFill(i - width) && isFill(i + width)) solid.data[i] = 1;
			// Thin walls only have an outline.
			else if (around.data[i] && !openings.data[i] && grey[i] > 0 && grey[i] < 0x7c) solid.data[i] = 1;
		}
	}
	// Then come the outlines around them, and their soft pixels. The outlines of tables are a bit brighter.
	for (const [reach, brightest] of [[4, 0x7c], [1, 0x84]]) {
		const near = grow(solid, reach);
		near.data.forEach((v, i) => {
			if (v && grey[i] > 0 && grey[i] < brightest) solid.data[i] = 1;
		});
	}
	// And the soft pixels between the outline and the inside.
	solid = grow(grow(solid, 2), -2);
	const doors = mask();
	around.data.forEach((v, i) => {
		if (v && !openings.data[i] && grey[i] > 0xfa) doors.data[i] = 1;
	});

	// The massive parts of unused halls get another colour than the closed parts of halls in use.
	const closed = mask();
	for (const ring of unused) paint(closed, toPixels(ring));
	closed.data = grow(closed, SCALE / 2).data;
	for (const ring of [...halls, ...between]) paint(closed, toPixels(ring), 0);
	closed.data.forEach((v, i) => {
		if (v && !solid.data[i]) closed.data[i] = 0;
	});
	const massive = grow(grow(closed, -SCALE / 2), SCALE);
	const inUse: Mask = { width, height, data: solid.data.slice() };
	closed.data.forEach((v, i) => {
		if (v && massive.data[i]) inUse.data[i] = 0;
		else closed.data[i] = 0;
	});

	// Columns and fences are in the API, so small parts that are mostly made of them are not needed.
	const columns = ringsOn(level, venue.columns);
	const known = mask();
	for (const ring of [...columns, ...ringsOn(level, venue.obstacles)]) paint(known, toPixels(ring));
	const isKnown = (p: Polygon) => {
		if (areaOf(p[0]) > 6 * SCALE ** 2) return false;
		const [[a, b], [c, d]] = boxOf(p[0]);
		let [all, covered] = [0, 0];
		for (let y = Math.ceil(b); y < d; y++) {
			for (let x = Math.ceil(a); x < c; x++) {
				if (!solid.data[y * width + x] || !inside([x + 0.5, y + 0.5], p[0])) continue;
				all++;
				covered += grownKnown.data[y * width + x];
			}
		}
		return covered > all * 0.6;
	};
	const grownKnown = grow(known, 2);
	/** Remains of other buildings and lines around the halls. */
	const isScrap = (p: Polygon) => areaOf(p[0]) < 5 * SCALE ** 2 && !p[0].some(([x, y]) => around.data[Math.floor(y) * width + Math.floor(x)]);
	const walls = polygonsOf(inUse, 0.9, 0.03 * SCALE ** 2).filter((p) => !isKnown(p) && !isScrap(p));
	const gaps = polygonsOf(doors, 1.1, 0.06 * SCALE ** 2);
	const closedHalls = polygonsOf(closed, 0.9, 5 * SCALE ** 2);
	for (const [kind, polygons] of [['solid', walls], ['door', gaps], ['closed', closedHalls]] as const) {
		for (const polygon of polygons) {
			features.push({ type: 'Feature', properties: { kind, level: label }, geometry: { type: 'Polygon', coordinates: polygon.map((ring) => ring.map(toLngLat)) } });
		}
	}
	const floors: { id: number; polygon: Polygon }[] = [];
	const missing: string[] = [];
	/** The ground outside. Ramps in the halls have the same colour, but are part of a room. */
	const isGround = (i: number) => !allowed.data[i] && Math.abs(grey[i] - 0xdc) < 3 && Math.abs(grey[i + 3] - 0xdc) < 3 && Math.abs(grey[i + 3 * width] - 0xdc) < 3;
	const pillars = mask();
	for (const ring of columns) paint(pillars, toPixels(ring));
	const freePillars = grow(pillars, 3);
	for (const room of rooms) {
		const polygon = floorOf(room.ring, points.get(room.id));
		if (polygon) floors.push({ id: room.id, polygon });
		else missing.push(`${room.id} (${Math.round(areaOf(room.ring))} m²)`);
	}

	/** Fills the floor from the known point of a room up to its walls and doors, but not beyond its rectangle. */
	function floorOf(rectangle: Point[], point?: [number, number, number]): Polygon | undefined {
		if (!point) return;
		const ring = toPixels(rectangle);
		const [[a, b], [c, d]] = boxOf(ring);
		const [x1, y1] = [Math.max(0, Math.floor(a) - 4), Math.max(0, Math.floor(b) - 4)];
		const [w, h] = [Math.min(width, Math.ceil(c) + 4) - x1, Math.min(height, Math.ceil(d) + 4) - y1];
		if (w < 1 || h < 1) return;
		const free: Mask = { width: w, height: h, data: new Uint8Array(w * h) };
		paint(free, ring.map(([x, y]): Point => [x - x1, y - y1]));
		for (let i = 0; i < free.data.length; i++) {
			const at = (y1 + Math.floor(i / w)) * width + x1 + (i % w);
			if (!grey[at] || doors.data[at] || (solid.data[at] && !freePillars.data[at]) || isGround(at)) free.data[i] = 0;
		}
		// There are hairlines between doors and walls. Through them, the floor would get into the shadow outside.
		free.data = grow(free, -2).data;
		const [[px, py]] = toPixels([[point[1], point[2]]]);
		const [sx, sy] = [Math.floor(px) - x1, Math.floor(py) - y1];
		let start = -1;
		// The point can be in a thin wall. Then the nearest free pixel counts.
		for (let reach = 0; reach < SCALE * 1.5 && start < 0; reach++) {
			for (let y = Math.max(0, sy - reach); y <= Math.min(h - 1, sy + reach) && start < 0; y++) {
				for (let x = Math.max(0, sx - reach); x <= Math.min(w - 1, sx + reach); x++) {
					if (free.data[y * w + x]) {
						start = y * w + x;
						break;
					}
				}
			}
		}
		if (start < 0) return;
		const floor: Mask = { width: w, height: h, data: new Uint8Array(w * h) };
		const stack = [start];
		floor.data[start] = 1;
		while (stack.length) {
			const i = stack.pop()!;
			for (const [next, isInside] of [[i - 1, i % w > 0], [i + 1, i % w < w - 1], [i - w, i >= w], [i + w, i < w * (h - 1)]] as const) {
				if (!isInside || floor.data[next] || !free.data[next]) continue;
				floor.data[next] = 1;
				stack.push(next);
			}
		}
		// A bit below the walls, so that there are no gaps.
		const [largest] = polygonsOf(grow(floor, 4), 1.2, 0.5 * SCALE ** 2).sort((p, q) => areaOf(q[0]) - areaOf(p[0]));
		return largest?.map((r) => r.map(([x, y]): Point => [x + x1, y + y1]));
	}

	// Some rooms have several parts, and only one of them contains the known point. The other parts belong to the room with
	// an opening there, or else to the one with the smallest rectangle around them.
	const unclaimed = mask();
	allowed.data.forEach((v, i) => {
		if (v && grey[i] > 0 && !doors.data[i] && !solid.data[i]) unclaimed.data[i] = 1;
	});
	for (const { polygon } of floors) paint(unclaimed, polygon[0], 0);
	for (const polygon of polygonsOf(grow(grow(unclaimed, -3), 5), 1.2, 0.5 * SCALE ** 2)) {
		const area = areaOf(polygon[0]) / SCALE ** 2;
		const [[a, b], [c, d]] = boxOf(polygon[0]);
		const step = Math.max(1, Math.sqrt(((c - a) * (d - b)) / 2000));
		const samples: Point[] = [];
		let ground = 0;
		for (let y = b + step / 2; y < d; y += step) {
			for (let x = a + step / 2; x < c; x += step) {
				const at = Math.floor(y) * width + Math.floor(x);
				if (!unclaimed.data[at] || !inside([x, y], polygon[0])) continue;
				samples.push([x0 + x / SCALE, y0 - y / SCALE]);
				// #dcdcdc, or darker in the shadow of a wall. The floor below an opening is still darker.
				if (grey[at] > 0xc6 && grey[at] < 0xe0) ground++;
			}
		}
		// The outlines of the halls are a bit too large, so there is also some ground.
		if (area < 1 || samples.length < 3 || ground > samples.length / 2) continue;
		const share = (ring: Point[]) => samples.filter((p) => inside(p, ring)).length / samples.length;
		const owner = holes.filter((h) => h.geometry.type === 'Polygon' && rooms.some((r) => r.id === h.space)).find((h) => share(h.geometry.coordinates[0]) > 0.6)?.space
			?? rooms.filter((r) => share(r.ring) > 0.8).sort((p, q) => areaOf(p.ring) - areaOf(q.ring))[0]?.id;
		if (owner) floors.push({ id: owner, polygon });
		if (!owner || area > 20) console.log(`  ${Math.round(area)} m² at ${samples[0].map(Math.round).join(', ')} belong to ${owner ? `room ${owner}` : 'no room'}`);
	}
	for (const { id, polygon } of floors) {
		features.push({ type: 'Feature', properties: { kind: 'room', level: label, id }, geometry: { type: 'Polygon', coordinates: polygon.map((ring) => ring.map(toLngLat)) } });
	}
	const corners = (list: Polygon[]) => list.reduce((sum, p) => sum + p.reduce((s, r) => s + r.length - 1, 0), 0);
	console.log(`Level ${label}: ${found.length} images, ${walls.length} closed parts with ${corners(walls)} corners, ${gaps.length} doors with ${corners(gaps)} corners, ${new Set(floors.map((f) => f.id)).size} rooms with ${corners(floors.map((f) => f.polygon))} corners${missing.length ? `, not found: ${missing.join(', ')}` : ''}`);
}
await browser.close();
const source = 'Traced from the public map images of https://40c3.c3nav.de/, not from its API. See scripts/walls.ts.';
await writeFile(new URL('walls.geojson', import.meta.url), `{"type":"FeatureCollection","source":${JSON.stringify(source)},"mapUpdate":${JSON.stringify(venue.mapUpdate)},"features":[\n${features.map((f) => JSON.stringify(f)).join(',\n')}\n]}\n`);
