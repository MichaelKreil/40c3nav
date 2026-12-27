/** Calculates routes in the browser, so that they also work offline. */
import { decodePath, WAYS, type Location, type Point, type Venue, type Way } from './format.ts';
import { mainLevel } from './geo.ts';
import { inside, nearestOn } from './geometry.ts';

/** Where a route starts or ends. */
export interface Stop {
	name: string;
	/** Floor, never an intermediate level. */
	level: number;
	/** Outlines, or a single point, in metres. */
	shapes: Point[][];
	/** The room it is, or is in. */
	room?: number;
	/** For links to this page: a location id, or a level id with coordinates. */
	key: string;
	/** For links to c3nav. */
	official: string;
	location?: Location;
}

export interface Step {
	text: string;
	/** Metres walked until the next step. */
	distance: number;
}

export interface Route {
	/** Metres. */
	distance: number;
	/** Seconds. */
	duration: number;
	/** The line, cut wherever it changes floors. */
	parts: { level: number; points: Point[] }[];
	/** From the places to the nearest path. The exact way is not known there. */
	joins: { level: number; points: Point[] }[];
	steps: Step[];
}

/** Metres per second. c3nav's own times also result in this speed. */
const SPEED = 1;
/** Further away from all paths, a place counts as unreachable. */
const MAX_JOIN = 45;
/** All paths that are at most this much further away than the nearest one are possible starts, in metres. */
const JOIN_TOLERANCE = 8;
/** Shorter walks are not worth a step of their own, in metres. */
const LANDING = 8;
/** Elevators are only used if there is no other way, like in c3nav. */
const ELEVATOR_PENALTY = 100_000;

export function stopAtLocation(venue: Venue, location: Location): Stop {
	const outlines = [...venue.areas, ...venue.rooms].filter((s) => s[2] === location.id).map((s) => decodePath(s[1][0], true));
	const point = location.point?.map((v) => v / 100) as Point | undefined;
	return {
		name: location.en,
		level: mainLevel(venue, location.level),
		shapes: outlines.length ? outlines : point ? [[point]] : [],
		room: location.type === 'space' ? location.id : location.room,
		key: String(location.id),
		official: encodeURIComponent(location.slug ?? location.id),
		location,
	};
}

export function stopAtPoint(venue: Venue, level: number, [x, y]: Point, near?: Location): Stop {
	const position = `${x.toFixed(1)}:${y.toFixed(1)}`;
	return {
		name: near ? `Point near ${near.en}` : 'Point on the map',
		level,
		shapes: [[[x, y]]],
		key: `${level}:${position}`,
		official: `c:${venue.levels.find((l) => l.id === level)?.index}:${position}`,
	};
}

/** The reverse of Stop.key. */
export function stopFromKey(venue: Venue, key: string): Stop | undefined {
	const [id, x, y] = key.split(':').map(Number);
	if (Number.isFinite(x) && Number.isFinite(y)) {
		return venue.levels.some((l) => l.id === id && !l.parent) ? stopAtPoint(venue, id, [x, y]) : undefined;
	}
	const location = venue.locations.find((l) => l.id === id && l.type !== 'level');
	return location && stopAtLocation(venue, location);
}

export type Router = (from: Stop, to: Stop) => Route | undefined;

export function createRouter(venue: Venue): Router {
	const rooms = new Map(venue.locations.filter((l) => l.type === 'space').map((l) => [l.id, l]));
	const titles = new Map(venue.levels.map((l) => [l.id, l.title]));
	/** From the lowest to the highest. */
	const floors = venue.levels.map((l) => l.id);
	const nodes = venue.paths.points.map(([room, x, y, z]) => ({
		room, x: x / 100, y: y / 100, z: z / 100, level: mainLevel(venue, rooms.get(room)?.level ?? 0),
		/** In a stairwell between two floors. */
		isBetween: venue.levels.some((l) => l.id === rooms.get(room)?.level && l.parent !== undefined),
	}));
	type Link = { to: number; way: Way; length: number };
	const links: Link[][] = nodes.map(() => []);
	for (const [a, b, index] of venue.paths.links) {
		const way = WAYS[index];
		const length = Math.hypot(nodes[a].x - nodes[b].x, nodes[a].y - nodes[b].y, nodes[a].z - nodes[b].z);
		links[a].push({ to: b, way, length });
		if (way !== 'escalator') links[b].push({ to: a, way, length });
	}

	/** The points of the network from which a place can be reached. */
	function joinsOf(stop: Stop): Map<number, { point: Point; distance: number }> {
		const joins = nodes.flatMap((node, i) => {
			if (node.level !== stop.level || !stop.shapes.length) return [];
			const here: Point = [node.x, node.y];
			// The outlines of rooms are only approximate, but it is known which room every path is in.
			const isWithin = stop.location?.type === 'space' ? node.room === stop.room : stop.shapes.some((s) => s.length > 3 && inside(here, s));
			if (isWithin) return [{ i, room: node.room, point: here, distance: 0 }];
			const nearest = stop.shapes.map((s) => nearestOn(s, here)).sort((a, b) => a.distance - b.distance)[0];
			return nearest.distance <= MAX_JOIN ? [{ i, room: node.room, ...nearest }] : [];
		});
		// The nearest path in the same room, because there can be a wall in front of all others.
		const sameRoom = joins.filter((j) => j.room === stop.room);
		const candidates = sameRoom.length ? sameRoom : joins;
		const limit = Math.min(...candidates.map((j) => j.distance)) + JOIN_TOLERANCE;
		return new Map(candidates.filter((j) => j.distance <= limit).map((j) => [j.i, j]));
	}

	/** Dijkstra's algorithm. The network is so small that it needs no priority queue. */
	function search(starts: ReturnType<typeof joinsOf>, ends: ReturnType<typeof joinsOf>) {
		const cost = new Map([...starts].map(([i, join]) => [i, join.distance]));
		const cameFrom = new Map<number, { from: number; link: Link }>();
		const done = new Set<number>();
		let best = { end: -1, cost: Infinity };
		for (;;) {
			let current = -1;
			let lowest = Infinity;
			for (const [i, c] of cost) if (c < lowest && !done.has(i)) [current, lowest] = [i, c];
			if (lowest >= best.cost || current < 0) break;
			done.add(current);
			const end = ends.get(current);
			if (end && lowest + end.distance < best.cost) best = { end: current, cost: lowest + end.distance };
			for (const link of links[current]) {
				const total = lowest + link.length + (link.way === 'elevator' ? ELEVATOR_PENALTY : 0);
				if (total < (cost.get(link.to) ?? Infinity)) {
					cost.set(link.to, total);
					cameFrom.set(link.to, { from: current, link });
				}
			}
		}
		if (best.end < 0) return undefined;
		const path: Link[] = [];
		let start = best.end;
		for (let step = cameFrom.get(start); step; step = cameFrom.get(start)) {
			path.unshift(step.link);
			start = step.from;
		}
		return { start, end: best.end, path };
	}

	function describe(start: number, path: Link[]): Step[] {
		/** `from` and `to` are positions in `points`. */
		interface Run { way: Way; room: number; from: number; to: number; distance: number }
		const points = [nodes[start], ...path.map((link) => nodes[link.to])];
		const runs: Run[] = [];
		for (const [i, { way, length }] of path.entries()) {
			const { room } = points[i + 1];
			let last = runs.at(-1);
			const before = runs.at(-2);
			// A landing between two flights of stairs does not start a new step.
			if (way !== 'walk' && last?.way === 'walk' && last.distance < LANDING && before?.way === way) {
				before.distance += last.distance;
				runs.pop();
				last = before;
			}
			if (last?.way === way && (way !== 'walk' || last.room === room)) {
				last.to = i + 1;
				last.distance += length;
			} else runs.push({ way, room, from: i, to: i + 1, distance: length });
		}
		return runs.flatMap(({ way, room, from, to, distance }): Step[] => {
			if (way === 'walk') {
				const name = rooms.get(room)?.en ?? '';
				// Stairwells and rooms without a name of their own do not help to find the way.
				return distance < LANDING || points[to].isBetween || /^Space \d+$/.test(name) ? [] : [{ text: `Walk through ${name}`, distance }];
			}
			// Look for the floors on both sides of the stairwell. Altitudes are less reliable: some escalators have the
			// same one at both ends.
			const before = (points.slice(0, from + 1).findLast((p) => !p.isBetween) ?? points[from]).level;
			const after = (points.slice(to).find((p) => !p.isBetween) ?? points[to]).level;
			if (before === after) return [{ text: `Take the ${way} ${points[to].z > points[from].z ? 'up' : 'down'}`, distance }];
			return [{ text: `Take the ${way} ${floors.indexOf(after) > floors.indexOf(before) ? 'up' : 'down'} to ${titles.get(after)}`, distance }];
		});
	}

	return (from, to) => {
		const [starts, ends] = [joinsOf(from), joinsOf(to)];
		const found = search(starts, ends);
		if (!found) return undefined;
		const { start, end, path } = found;

		const at = (i: number): Point => [nodes[i].x, nodes[i].y];
		const parts: Route['parts'] = [{ level: nodes[start].level, points: [at(start)] }];
		for (const { to: next } of path) {
			// The connection between two floors is drawn on both.
			const previous = parts.at(-1)!;
			previous.points.push(at(next));
			if (nodes[next].level !== previous.level) parts.push({ level: nodes[next].level, points: [previous.points.at(-2)!, at(next)] });
		}
		const [first, last] = [starts.get(start)!, ends.get(end)!];
		const joins = [
			{ level: from.level, points: [first.point, at(start)] },
			{ level: to.level, points: [at(end), last.point] },
		];
		const distance = first.distance + path.reduce((sum, link) => sum + link.length, 0) + last.distance;
		return { distance, duration: distance / SPEED, parts, joins, steps: describe(start, path) };
	};
}
