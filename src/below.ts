/** What one can see of the lower floors through the openings of a floor. */
import { decodePath, type Path, type Point, type Shape, type Venue } from './format.ts';
import { inside } from './geometry.ts';

const PARTS = ['hall', 'room', 'ramp', 'area', 'obstacle', 'column', 'closed'] as const;
/** "ground" is where the lower floor has nothing. "shade" comes last and covers the whole opening. */
export type BelowPart = (typeof PARTS)[number] | 'ground' | 'shade';
export interface Below {
	part: BelowPart;
	/** The place, for its colour, or 0. */
	id: number;
	/** In metres. They have to be drawn in this order. */
	rings: Point[][];
}

const cross = ([ax, ay]: Point, [bx, by]: Point, [cx, cy]: Point) => (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);

const area = (ring: Point[]) => ring.reduce((sum, [x, y], i) => {
	const [nextX, nextY] = ring[(i + 1) % ring.length];
	return sum + (x * nextY - y * nextX) / 2;
}, 0);

/** Square metres. Clipping with a smaller piece is not reliable: a needle lets whole walls through. */
const MIN_PIECE = 0.01;

/** Cuts a polygon without holes into triangles that turn left. */
export function triangles(ring: Point[]): Point[][] {
	const rest = ring.filter((p, i) => i === 0 || p[0] !== ring[i - 1][0] || p[1] !== ring[i - 1][1]);
	if (rest[0][0] === rest.at(-1)![0] && rest[0][1] === rest.at(-1)![1]) rest.pop();
	if (area(rest) < 0) rest.reverse();

	const result: Point[][] = [];
	while (rest.length > 3) {
		const ear = rest.findIndex((b, i) => {
			const [a, c] = [rest.at(i - 1)!, rest[(i + 1) % rest.length]];
			if (cross(a, b, c) <= 0) return false;
			return !rest.some((p) => p !== a && p !== b && p !== c && cross(a, b, p) >= 0 && cross(b, c, p) >= 0 && cross(c, a, p) >= 0);
		});
		// Corners on a straight line are no ears, but can go.
		const i = ear >= 0 ? ear : rest.findIndex((b, k) => Math.abs(cross(rest.at(k - 1)!, b, rest[(k + 1) % rest.length])) < 1e-9);
		if (i < 0) break;
		if (ear >= 0) result.push([rest.at(i - 1)!, rest[i], rest[(i + 1) % rest.length]]);
		rest.splice(i, 1);
	}
	if (rest.length === 3 && cross(rest[0], rest[1], rest[2]) > 0) result.push(rest);
	return result;
}

/** The part of a ring inside of a convex polygon that turns left (Sutherland–Hodgman). */
export function clip(ring: Point[], convex: Point[]): Point[] {
	let result = ring.slice(0, -1);
	for (let i = 0; i < convex.length && result.length; i++) {
		const [a, b] = [convex[i], convex[(i + 1) % convex.length]];
		const input = result;
		result = [];
		input.forEach((p, k) => {
			const q = input[(k + 1) % input.length];
			const [dp, dq] = [cross(a, b, p), cross(a, b, q)];
			if (dp >= 0) result.push(p);
			if (dp >= 0 !== dq >= 0) result.push([p[0] + ((q[0] - p[0]) * dp) / (dp - dq), p[1] + ((q[1] - p[1]) * dp) / (dp - dq)]);
		});
	}
	return result.length < 3 ? [] : [...result, result[0]];
}

/** Part of the plane: convex pieces and, unless it is a part of an opening, its outline. */
interface Region {
	pieces: Point[][];
	outline?: Point[];
	box: [number, number, number, number];
}
const boxOf = (points: Point[]): Region['box'] => points.reduce<Region['box']>(
	([a, b, c, d], [x, y]) => [Math.min(a, x), Math.min(b, y), Math.max(c, x), Math.max(d, y)], [Infinity, Infinity, -Infinity, -Infinity],
);
const apart = (a: Region['box'], b: Region['box']) => a[0] > b[2] || b[0] > a[2] || a[1] > b[3] || b[1] > a[3];
const crossing = (a: Point, b: Point, c: Point, d: Point) => cross(a, b, c) > 0 !== cross(a, b, d) > 0 && cross(c, d, a) > 0 !== cross(c, d, b) > 0;

function isInside(ring: Point[], outline: Point[]): boolean {
	if (!ring.every((p) => inside(p, outline))) return false;
	return !ring.some((p, i) => i > 0 && outline.some((q, k) => k > 0 && crossing(ring[i - 1], p, outline[k - 1], q)));
}

/** Floors with known walls. There, the rooms and walls show everything that the rough outlines of the halls stand for. */
export const exactLevels = (venue: Venue) => new Set(venue.walls?.map(([level]) => level));

/** What one sees through the openings of one floor. */
export function belowShapes(venue: Venue, level: number): Below[] {
	const floors = venue.levels.filter((l) => !l.parent).map((l) => l.id);
	const floorOf = new Map(venue.levels.map((l) => [l.id, l.parent ?? l.id]));
	const decoded = (paths: Path[]) => paths.map((p) => decodePath(p, true));
	const top = floors.indexOf(level);
	// The lowest floor has no openings. Skipping the rest makes the start faster.
	if (!venue.holes.some(([l]) => floorOf.get(l) === level)) return [];
	interface Item { part: BelowPart; id: number; rings: Point[][]; box: Region['box'] }
	const empty = () => new Map<number, Item[]>(floors.map((f) => [f, []]));
	const [items, openings] = [empty(), empty()];
	const add = (to: typeof items, part: BelowPart, shapes: Shape[]) => {
		for (const [level, paths, id] of shapes) {
			const rings = decoded(paths);
			to.get(floorOf.get(level)!)?.push({ part, id, rings, box: boxOf(rings[0]) });
		}
	};
	const exact = exactLevels(venue);
	const sources: Record<(typeof PARTS)[number], Shape[]> = {
		hall: [...(venue.closed ?? []), ...venue.halls.filter(([l]) => !exact.has(l))], room: venue.rooms, ramp: venue.ramps, area: venue.areas, obstacle: venue.obstacles, column: venue.columns,
		closed: [...(venue.walls ?? []), ...(venue.edits?.closed ?? [])],
	};
	for (const part of PARTS) add(items, part, sources[part]);
	add(openings, 'ground', venue.holes);

	/** How much of a region is covered. */
	function share(covers: Item[], { pieces, box }: Region): number {
		const near = covers.filter((i) => !apart(i.box, box));
		const covered = pieces.flatMap((p) => near.map((i) => Math.abs(area(clip(i.rings[0], p)))));
		return covered.reduce((a, b) => a + b, 0) / pieces.reduce((sum, p) => sum + Math.abs(area(p)), 0);
	}

	const result: Below[] = [];
	/** Everything of a floor and the floors below it that is visible in a region. */
	function draw(floor: number, region: Region): void {
		if (floor < 0) return;
		const emit = ({ part, id, rings, box }: Item) => {
			if (apart(box, region.box)) return;
			if (region.outline && isInside(rings[0], region.outline)) return void result.push({ part, id, rings });
			for (const piece of region.pieces) {
				if (apart(box, boxOf(piece))) continue;
				const [outer, ...inner] = rings.map((r) => clip(r, piece));
				if (outer.length) result.push({ part, id, rings: [outer, ...inner.filter((r) => r.length)] });
			}
		};
		const all = items.get(floors[floor])!;
		// One looks past the few rooms of a mezzanine, like level Z. Other floors have rooms or openings everywhere.
		const isMezzanine = floor > 0 && share([...all.filter((i) => i.part === 'room'), ...openings.get(floors[floor])!], region) < 0.5;
		if (isMezzanine) draw(floor - 1, region);
		for (const item of all) if (item.part === 'room' || (item.part === 'hall' && !isMezzanine)) emit(item);
		for (const opening of openings.get(floors[floor])!) {
			if (apart(opening.box, region.box)) continue;
			const pieces = triangles(opening.rings[0]).flatMap((t) => region.pieces.map((p) => clip([...p, p[0]], t).slice(0, -1))).filter((p) => p.length > 2 && area(p) > MIN_PIECE);
			if (pieces.length) look(floor, { pieces, box: boxOf(pieces.flat()) });
		}
		for (const item of all) if (item.part !== 'hall' && item.part !== 'room') emit(item);
	}
	/** Looks through an opening of a floor. */
	function look(floor: number, region: Region): void {
		const whole = region.outline ? [region.outline] : region.pieces.map((p) => [...p, p[0]]);
		for (const ring of whole) result.push({ part: 'ground', id: 0, rings: [ring] });
		draw(floor - 1, region);
	}
	for (const { rings, box } of openings.get(level)!) {
		look(top, { pieces: triangles(rings[0]).filter((p) => area(p) > MIN_PIECE), outline: rings[0], box });
		result.push({ part: 'shade', id: 0, rings: [rings[0]] });
	}
	return result;
}
