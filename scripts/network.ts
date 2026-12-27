/** Joins c3nav's answers to route requests into one network of paths. */
import type { Point } from '../src/format.ts';
import { crosses } from '../src/geometry.ts';

/** The part of c3nav's answer that is used here. */
export interface RouteAnswer {
	items: {
		/** Missing for the selected place itself, at the start or the end. */
		id: number | null;
		/** x, y and altitude, all in metres. */
		coordinates: [number, number, number];
		waytype?: { id: number } | null;
		/** Only present where the route enters another room. */
		space?: { id: number } | null;
	}[];
}

export interface Network {
	/** c3nav's map update during the collection. */
	mapUpdate: string;
	/** [id, room, x, y, altitude] */
	nodes: [number, number, number, number, number][];
	/** [from, to, way], see WAYS in src/format.ts */
	edges: [number, number, number][];
}

/** From c3nav's ids, see /api/v2/mapdata/waytypes/, to the index in WAYS. */
const WAY_TYPES: Record<number, number> = { 1: 1, 2: 2, 3: 3, 34: 3 };
const ESCALATOR = 2;

export function joinRoutes(mapUpdate: string, answers: RouteAnswer[]): Network {
	const nodes = new Map<number, Network['nodes'][number]>();
	const edges = new Map<string, Network['edges'][number]>();
	for (const { items } of answers) {
		let space = 0;
		let previous: number | undefined;
		for (const item of items) {
			space = item.space?.id ?? space;
			if (item.id === null) continue;
			nodes.set(item.id, [item.id, space, ...item.coordinates]);
			if (previous !== undefined) {
				const way = item.waytype ? WAY_TYPES[item.waytype.id] : 0;
				if (way === undefined) throw new Error(`Unknown way type ${item.waytype?.id}`);
				// Everything except escalators is stored once, for both directions.
				const [from, to] = way === ESCALATOR || previous < item.id ? [previous, item.id] : [item.id, previous];
				edges.set(`${from} ${to}`, [from, to, way]);
			}
			previous = item.id;
		}
	}
	return {
		mapUpdate,
		nodes: [...nodes.values()].sort((a, b) => a[0] - b[0]),
		edges: [...edges.values()].sort((a, b) => a[0] - b[0] || a[1] - b[1]),
	};
}

/**
 * In metres. Up to 20 m, every tenth route within a hall made a detour through other buildings. From 30 m on, almost none
 * did.
 */
const MAX_SHORTCUT = 30;

/**
 * The collected routes do not contain every connection. This adds the ones between nearby points in the same room,
 * unless one of the lines in `barriers` is in between.
 */
export function shortcuts({ nodes, edges }: Pick<Network, 'nodes' | 'edges'>, barriers: (room: number) => Point[][]): Network['edges'] {
	const known = new Set(edges.flatMap(([a, b]) => [`${a} ${b}`, `${b} ${a}`]));
	const result: Network['edges'] = [];
	for (const [a, room, ax, ay, az] of nodes) {
		const lines = barriers(room);
		for (const [b, otherRoom, bx, by, bz] of nodes) {
			if (a >= b || room !== otherRoom || known.has(`${a} ${b}`)) continue;
			if (Math.abs(az - bz) > 0.3 || Math.hypot(ax - bx, ay - by) > MAX_SHORTCUT) continue;
			const isBlocked = lines.some((line) => line.some((p, i) => i > 0 && crosses([ax, ay], [bx, by], line[i - 1], p)));
			if (!isBlocked) result.push([a, b, 0]);
		}
	}
	return result;
}
