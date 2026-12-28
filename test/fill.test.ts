import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { GeoJSONVT } from '@maplibre/geojson-vt';
import earcut from 'earcut';
import type { Feature, Polygon } from 'geojson';
import { clip, cut } from '../src/below.ts';
import type { Point, Venue } from '../src/format.ts';
import { belowFeatures, collection, shapeFeatures } from '../src/geo.ts';
import { TOLERANCE } from '../src/style.ts';

/** Square metres. Smaller mistakes come from rounding, and nobody sees them. */
const ALLOWED = 20;
/** Corners in a tile, and how many of them are in a pixel. */
const [EXTENT, PER_PIXEL] = [8192, 16];
const VENUE = new URL('../public/venue.json', import.meta.url);

/** The size of the world at the latitude of the venue, in metres. */
const WORLD = 40_075_017 * Math.cos((53.5615 * Math.PI) / 180);
const toWorld = ([lng, lat]: number[]): Point => {
	const s = Math.sin((lat * Math.PI) / 180);
	return [(lng + 180) / 360, 0.5 - (0.25 * Math.log((1 + s) / (1 - s))) / Math.PI];
};
const signedArea = (ring: Point[]) => ring.reduce((sum, [x, y], i) => {
	const [u, v] = ring[(i + 1) % ring.length];
	return sum + (x * v - u * y) / 2;
}, 0);

/** The area that MapLibre fills in one tile: rings that turn like the first one start a new polygon, others are holes. */
function filled(rings: Point[][]): number {
	const polygons: Point[][][] = [];
	const direction = Math.sign(rings.map(signedArea).find((a) => a) ?? 0);
	for (const ring of rings) {
		if (Math.sign(signedArea(ring)) === direction) polygons.push([ring]);
		else if (signedArea(ring)) polygons.at(-1)?.push(ring);
	}
	return polygons.reduce((sum, polygon) => {
		const corners = polygon.flat();
		let start = 0;
		const triangles = earcut(corners.flat(), polygon.slice(0, -1).map((ring) => (start += ring.length)));
		for (let i = 0; i < triangles.length; i += 3) sum += Math.abs(signedArea([0, 1, 2].map((k) => corners[triangles[i + k]])));
		return sum;
	}, 0);
}

/** Shapes that look wrong at a zoom level, because the browser rounds their corners and then fills too much. */
function wrong(features: Feature<Polygon>[], zoom: number): string[] {
	const size = 2 ** zoom;
	const outlines = features.map((f) => f.geometry.coordinates.map((ring) => ring.map(toWorld)));
	const index = new GeoJSONVT(collection(features.map((f, i) => ({ ...f, properties: { i } }))), {
		maxZoom: 20, tolerance: TOLERANCE * PER_PIXEL, extent: EXTENT, buffer: 0, indexMaxZoom: 5,
	});
	const all = outlines.flatMap(([ring]) => ring.map((p) => p.map((v) => Math.floor(v * size))));
	const areas = features.map(() => 0);
	for (const tile of new Set(all.map(String))) {
		const [x, y] = tile.split(',').map(Number);
		for (const { geometry, tags } of index.getTile(zoom, x, y)?.features ?? []) {
			areas[tags!.i] += filled(geometry as unknown as Point[][]) * (WORLD / size / EXTENT) ** 2;
		}
	}
	return features.flatMap((f, i) => {
		// Close to zero, because coordinates of the whole world are not exact enough to calculate areas.
		const [[left, top]] = outlines[i][0];
		const [outer, ...holes] = outlines[i].map((ring) => Math.abs(signedArea(ring.map(([x, y]) => [(x - left) * WORLD, (y - top) * WORLD]))));
		const real = holes.reduce((a, b) => a - b, outer);
		return areas[i] - real > ALLOWED ? [`${f.properties!.part ?? f.properties!.kind}: ${Math.round(real)} m² become ${Math.round(areas[i])} m²`] : [];
	});
}

test('a wall around a hall that is cut at an opening is filled correctly', () => {
	const box = (d: number): Point[] => [[d, d], [90 - d, d], [90 - d, 60 - d], [d, 60 - d], [d, d]];
	const wall = [box(0), box(0.4)];
	const triangle: Point[] = [[-1, -1], [91, -1], [91, 61]];
	const feature = (rings: Point[][]): Feature<Polygon> => ({
		type: 'Feature', properties: { kind: 'wall' },
		geometry: { type: 'Polygon', coordinates: rings.map((ring) => ring.map(([x, y]) => [9.97 + x / 66_100, 53.56 + y / 111_300])) },
	});
	const mistakes = (features: Feature<Polygon>[]) => [15, 16, 17, 18, 19].flatMap((zoom) => wrong(features, zoom));
	assert.deepEqual(mistakes(cut(wall, triangle).map(feature)), []);
	assert.notDeepEqual(mistakes([feature(wall.map((ring) => clip(ring, triangle)))]), [], 'outline and hole must not be cut separately');
});

// A new map must not stop the hourly update, so this only runs when the code changes.
const skip = !existsSync(VENUE) ? 'needs "npm run data"' : process.env.GITHUB_EVENT_NAME === 'schedule' && 'not in the hourly update';
test('no shape on any floor covers more than it should', { skip }, () => {
	const venue: Venue = JSON.parse(readFileSync(VENUE, 'utf8'));
	const shapes = [shapeFeatures(venue), ...venue.levels.filter((l) => !l.parent).map((l) => belowFeatures(venue, l.id))]
		.map((features) => features.filter((f): f is Feature<Polygon> => f.geometry.type === 'Polygon'));
	for (const zoom of [14, 15, 16, 17, 18, 19]) {
		// Furniture only appears later.
		const isVisible = (f: Feature) => zoom >= 16 || (f.properties!.part ?? f.properties!.kind) !== 'obstacle';
		for (const features of shapes) assert.deepEqual(wrong(features.filter(isVisible), zoom), [], `at zoom ${zoom}`);
	}
});
