/**
 * Collects the main paths of the venue from c3nav's public route search into scripts/paths.json, with 100 requests,
 * one at a time. Run it by hand if the paths have changed, not regularly: the file is part of the repository.
 * With --reuse, it only converts the answers in data/routes.json again, for example after adding some.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { joinRoutes, type RouteAnswer } from './network.ts';

const API = process.env.C3NAV_API ?? 'https://40c3.c3nav.de/api/v2';
const HEADERS = { 'X-API-Key': 'anonymous', 'Content-Type': 'application/json' };
/** Requests between the places that are furthest from all known paths. */
const TARGETED = 80;
/** Requests between random places. They find connections that the others miss. */
const RANDOM = 20;
/** Milliseconds between two requests, so that c3nav's server has time for its visitors. */
const PAUSE = 1000;

interface Place {
	id: number;
	level: number;
	x: number;
	y: number;
	/** Distance to the nearest known point on the same floor. */
	gap: number;
}
interface Collection {
	mapUpdate: string;
	answers: RouteAnswer[];
}

const file = (name: string) => new URL(`../data/${name}.json`, import.meta.url);
const read = (name: string) => JSON.parse(readFileSync(file(name), 'utf8'));

async function collect(): Promise<Collection> {
	const floors = new Map<number, number>(read('levels').map((l: any) => [l.id, l.on_top_of ?? l.id]));
	const floorOfRoom = new Map<number, number>(read('spaces').map((s: any) => [s.id, floors.get(s.level)]));
	let places: Place[] = read('locations')
		.filter((l: any) => l.point && ['space', 'area', 'poi'].includes(l.locationtype))
		.map((l: any) => ({ id: l.id, level: floors.get(l.point[0]), x: l.point[1], y: l.point[2], gap: Infinity }));
	const answers: RouteAnswer[] = [];
	let failures = 0;

	async function ask(from: Place, to: Place): Promise<void> {
		await new Promise((done) => setTimeout(done, PAUSE));
		const response = await fetch(`${API}/routing/route/`, {
			method: 'POST', headers: HEADERS, signal: AbortSignal.timeout(30_000),
			body: JSON.stringify({ origin: from.id, destination: to.id }),
		});
		// A single place can cause an error, but the server should not be bothered while it has a problem.
		failures = response.status >= 500 ? failures + 1 : 0;
		if (response.status === 429 || failures > 1) throw new Error(`c3nav answers with HTTP ${response.status}, stopping.`);
		const result: RouteAnswer | undefined = response.ok ? (await response.json()).result : undefined;
		if (!result) {
			places = places.filter((p) => p !== from && p !== to);
			return;
		}
		answers.push(result);
		from.gap = to.gap = 0;
		let floor: number | undefined;
		for (const { space, coordinates: [x, y] } of result.items) {
			if (space) floor = floorOfRoom.get(space.id);
			for (const p of places) if (p.level === floor) p.gap = Math.min(p.gap, Math.hypot(p.x - x, p.y - y));
		}
	}

	for (let i = 0; i < TARGETED; i++) {
		const [from, ...others] = [...places].sort((a, b) => b.gap - a.gap || a.id - b.id);
		await ask(from, others.find((p) => p.level !== from.level || Math.hypot(p.x - from.x, p.y - from.y) > 40)!);
	}
	const random = () => places[Math.floor(Math.random() * places.length)];
	for (let i = 0; i < RANDOM; i++) await ask(random(), random());
	console.log(`${answers.length} routes, no place is more than ${Math.max(...places.map((p) => p.gap)).toFixed(0)} m from a path.`);
	return { mapUpdate: read('meta').mapUpdate, answers };
}

const reuse = process.argv.includes('--reuse');
const collection: Collection = reuse ? read('routes') : await collect();
if (!reuse) writeFileSync(file('routes'), JSON.stringify(collection));

const network = joinRoutes(collection.mapUpdate, collection.answers);
const rows = (list: unknown[]) => `[\n${list.map((row) => `\t\t${JSON.stringify(row)}`).join(',\n')}\n\t]`;
writeFileSync(
	new URL('paths.json', import.meta.url),
	`{\n\t"mapUpdate": ${JSON.stringify(network.mapUpdate)},\n\t"nodes": ${rows(network.nodes)},\n\t"edges": ${rows(network.edges)}\n}\n`,
);
console.log(`scripts/paths.json: ${network.nodes.length} points, ${network.edges.length} connections`);
