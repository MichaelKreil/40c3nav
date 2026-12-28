/** Turns the downloaded API responses in data/ into one compact file for the browser. */
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { brotliCompressSync, gzipSync } from 'node:zlib';
import { encodePath, LIGHT, type Category, type Location, type Paths, type Point, type Shape, type Status, type Tier, type Venue } from '../src/format.ts';
import { inside, nearestOn } from '../src/geometry.ts';
import { checkEdits } from './edits.ts';
import type { Network } from './network.ts';
import { exactInverse, fitProjection } from './projection.ts';
import { placeFinder } from './rooms.ts';
import type { Session } from './schedule.ts';
import { grow, paint, polygonsOf, type Mask } from './vectorize.ts';

const parse = (path: string) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
const read = (name: string) => parse(`../data/${name}.json`);

const meta = read('meta');
const settings = read('settings');
const spaces: any[] = read('spaces');
const areas: any[] = read('areas');
const pois: any[] = read('pois');
const levels: any[] = read('levels');
const footprints: Record<string, any> = read('footprints');
const groups = new Map<number, any>(read('locationgroups').map((g: any) => [g.id, g]));
const categories = new Map<number, any>(read('locationgroupcategories').map((c: any) => [c.id, c]));
const labelSettings: any[] = read('labelsettings');
const details = new Map<number, any>(read('locations').map((l: any) => [l.id, l]));
const levelOfSpace = new Map<number, number>(spaces.map((s) => [s.id, s.level]));

const levelOf = (item: any): number => {
	const level = item.level ?? levelOfSpace.get(item.space);
	if (level === undefined) throw new Error(`No level for ${JSON.stringify(item).slice(0, 100)}`);
	return level;
};

const GROUP_CATEGORIES: Record<string, Category> = {
	'Helpdesk': 'help',
	'Welcome Center': 'help',
	'CERT / First Aid': 'medical',
	'Lecture Hall': 'stage',
	'Self-organized Sessions': 'sessions',
	'Bar': 'social',
	'Lounge': 'social',
	'Catering / Food': 'food',
	'Vending': 'service',
	'Cash Desk': 'service',
	'Cloakroom': 'service',
	'c3post': 'service',
	'WC': 'toilet',
	'Project': 'project',
	'Assembly': 'assembly',
	'Assembly Habitat': 'assembly',
	'Team Room': 'team',
	'Backstage': 'team',
	'Angels only room': 'team',
	'Hallenmeister': 'team',
	'Elevator': 'transit',
	'Freight Elevator': 'transit',
	'Escalator': 'transit',
	'Quiet Room': 'quiet',
};
const groupCategory = (group: any) => GROUP_CATEGORIES[(group?.titles.en ?? '').trim()];

/** The category of the most important group that has one. */
function categoryOf(item: any): Category | undefined {
	const group = (item.groups as number[])
		.map((id) => groups.get(id))
		.filter(groupCategory)
		.sort(
			(a, b) =>
				categories.get(b.category).priority - categories.get(a.category).priority ||
				b.hierarchy - a.hierarchy ||
				b.priority - a.priority,
		)[0];
	return groupCategory(group);
}

/** The colour that c3nav gives it: from the most important of its groups that has one. */
function colorOf(item: any): string | undefined {
	const order = (g: any) => [categories.get(g.category).priority, g.hierarchy, g.priority];
	const [group] = (item.groups as number[])
		.map((id) => groups.get(id))
		// Leaves out a group that is almost transparent.
		.filter((g) => /^#[0-9a-f]{6}$/i.test(g?.color ?? ''))
		.sort((a, b) => order(b).map((v, i) => v - order(a)[i]).find((v) => v) ?? 0);
	return group?.color.toLowerCase();
}

/** Combines our categories with the label settings that c3nav's editors chose. */
function tierOf(item: any, category?: Category): Tier {
	const chosen = item.effective_label_settings;
	const settings = labelSettings.find(
		(s) => s.min_zoom === chosen?.min_zoom && s.max_zoom === chosen?.max_zoom && s.font_size === chosen?.font_size,
	);
	if (category === 'stage') return 'stage';
	if (category === 'toilet') return 'toilet';
	if (category === 'medical' || category === 'food' || category === 'social') return 'major';
	switch (settings?.title) {
		case 'Just rough overiew': // sic
			return category ? 'major' : 'hall';
		case 'Assembly Habitats':
			return 'habitat';
		case 'Important Teams, OCs, etc':
			return 'major';
		case 'Assemblies / Bars':
			return 'small';
		case 'Project':
			return 'project';
		default:
			return 'minor';
	}
}

const toCm = (x: number, y: number): Point => [Math.round(x * 100), Math.round(y * 100)];

function location(item: any, type: Location['type']): Location {
	const detail = details.get(item.id);
	const en = item.titles.en ?? item.title;
	const de = item.titles.de;
	const category = categoryOf(item);
	let point: Point | undefined;
	if (item.geometry?.type === 'Point') point = toCm(item.geometry.coordinates[0], item.geometry.coordinates[1]);
	else if (detail?.point) point = toCm(detail.point[1], detail.point[2]);

	// Undefined properties disappear in JSON.stringify.
	return {
		id: item.id,
		type,
		level: type === 'level' ? item.id : levelOf(item),
		en,
		de: de && de !== en ? de : undefined,
		subtitle: detail?.subtitle ?? item.subtitle ?? undefined,
		slug: item.slug ?? undefined,
		icon: item.effective_icon ?? undefined,
		category,
		color: colorOf(item),
		label: item.label_override && item.label_override !== en ? item.label_override : undefined,
		tier: tierOf(item, category),
		point,
		room: item.space ?? undefined,
		search: item.add_search && item.add_search !== de ? item.add_search : undefined,
		hidden: item.can_search && detail ? undefined : true,
		outside: item.outside || undefined,
	};
}

function shapes(items: any[], locationId: (item: any) => number = () => 0): Shape[] {
	const result: Shape[] = [];
	for (const item of items) {
		const geometry = item.geometry;
		if (!geometry) continue;
		const level = levelOf(item);
		const id = locationId(item);
		const c = geometry.coordinates;
		if (geometry.type === 'Polygon') result.push([level, c.map((r: any) => encodePath(r, true)), id]);
		else if (geometry.type === 'MultiPolygon')
			for (const p of c) result.push([level, p.map((r: any) => encodePath(r, true)), id]);
		else if (geometry.type === 'LineString') result.push([level, [encodePath(c, false)], id]);
		else throw new Error(`Unexpected geometry ${geometry.type}`);
	}
	return result;
}

/** Shoelace formula; good enough for the drawing order. */
function size(item: any): number {
	const polygon = item.geometry?.type === 'MultiPolygon' ? item.geometry.coordinates[0] : item.geometry?.coordinates;
	const ring: number[][] = polygon?.[0] ?? [];
	let sum = 0;
	for (let i = 1; i < ring.length; i++) sum += ring[i - 1][0] * ring[i][1] - ring[i][0] * ring[i - 1][1];
	return Math.abs(sum / 2);
}

/**
 * The highest floor on which a building still stands, by its name or its id in OpenStreetMap, which knows no heights
 * here. Found with "npm run compare".
 */
const HIGHEST: Record<string, string> = { A1: '3', A2: '1', A3: '1', A4: '3', 54048757: '3', 396533946: '3' };
const USUALLY_HIGHEST = '2';

/** The halls on the floors where the event uses a room in them, and everything else that stands there. */
function buildings(): Required<Pick<Venue, 'halls' | 'closed' | 'neighbours'>> {
	const toLocal = exactInverse(read('projection'));
	const used = spaces.flatMap((s): { level: number; point: Point }[] => {
		const point = details.get(s.id)?.point;
		return point ? [{ level: levels.find((l) => l.id === s.level)?.on_top_of ?? s.level, point: [point[1], point[2]] }] : [];
	});
	const floors = levels.filter((l) => !l.on_top_of).sort((a, b) => a.base_altitude - b.base_altitude);
	const result: ReturnType<typeof buildings> = { halls: [], closed: [], neighbours: [] };
	for (const hall of parse('halls.json')) {
		const ring: Point[] = hall.geometry.map((p: any) => toLocal(p.lon, p.lat));
		const hallLevels = new Set(used.filter((u) => inside(u.point, ring)).map((u) => u.level));
		const isHall = hall.tags.name && hallLevels.size > 0;
		const highest = HIGHEST[hall.tags.name] ?? HIGHEST[hall.id] ?? USUALLY_HIGHEST;
		const top = floors.findIndex((f) => f.short_label === highest);
		floors.forEach(({ id: level }, i) => {
			// One can walk below a roof.
			if (hall.tags.building === 'roof' && i === 0) return;
			if (i > top && !hallLevels.has(level)) return;
			const list = !isHall ? result.neighbours : hallLevels.has(level) ? result.halls : result.closed;
			// An opening can reach into a hall that is not used on this floor.
			const parts = list === result.closed ? traced.closed.filter((t) => t.level === level && t.geometry.coordinates[0].every((p) => inside(p, ring) || nearestOn(ring, p).distance < 1)) : [];
			if (parts.length) return void list.push(...shapes(parts));
			list.push([level, [encodePath(ring, true)], 0]);
		});
	}
	return result;
}

/** The shapes that were drawn by hand. */
function edits(): Venue['edits'] {
	const toLocal = exactInverse(read('projection'));
	const result: Venue['edits'] = { closed: [], wall: [], door: [] };
	for (const { properties: { kind, level: label }, geometry } of checkEdits(parse('edits.geojson')).features) {
		const level = levels.find((l) => !l.on_top_of && l.short_label === label);
		if (!level) throw new Error(`scripts/edits.geojson: there is no floor "${label}".`);
		const lines = geometry.type === 'Polygon' ? geometry.coordinates : [geometry.coordinates];
		result[kind].push([level.id, lines.map((line) => encodePath(line.map(([lng, lat]) => toLocal(lng, lat)), kind === 'closed')), 0]);
	}
	return result;
}

/** What scripts/walls.ts found in c3nav's images. The real outlines of rooms replace c3nav's rectangles. */
const traced: Record<'solid' | 'door' | 'room' | 'closed', { level: number; id: number; geometry: { type: 'Polygon'; coordinates: Point[][] } }[]> = { solid: [], door: [], room: [], closed: [] };
{
	const toLocal = exactInverse(read('projection'));
	for (const { properties: { kind, level: label, id = 0 }, geometry } of parse('walls.geojson').features) {
		const level = levels.find((l) => !l.on_top_of && l.short_label === label);
		if (!level) continue;
		const coordinates = geometry.coordinates.map((ring: Point[]) => ring.map(([lng, lat]) => toLocal(lng, lat)));
		traced[kind as keyof typeof traced].push({ level: level.id, id, geometry: { type: 'Polygon', coordinates } });
	}
}
/** Some rooms have several parts. The largest one comes first. */
const floors = new Map<number, { type: 'MultiPolygon'; coordinates: Point[][][] }>();
for (const { id, geometry } of traced.room.sort((a, b) => size(b) - size(a))) {
	const known = floors.get(id);
	if (known) known.coordinates.push(geometry.coordinates);
	else floors.set(id, { type: 'MultiPolygon', coordinates: [geometry.coordinates] });
}

/** Areas and openings end at the walls of their room. In c3nav's data, some reach into the rooms next to it. */
function insideRoom(area: any, tolerance = 0.9, margin = 0): any {
	const room = floors.get(area.space);
	if (!room || !area.geometry) return area;
	const polygons: Point[][][] = area.geometry.type === 'Polygon' ? [area.geometry.coordinates] : area.geometry.coordinates;
	const points = polygons.flatMap((p) => p[0]);
	const SCALE = 16; // pixels per metre
	const [left, bottom] = [0, 1].map((k) => Math.min(...points.map((p) => p[k])) - 0.25);
	const [width, height] = [left, bottom].map((from, k) => Math.ceil((Math.max(...points.map((p) => p[k])) + 0.25 - from) * SCALE));
	// Upside down, because outlines in pixels turn the other way.
	const draw = (mask: Mask, ring: Point[], value: number) => paint(mask, ring.map(([x, y]): Point => [(x - left) * SCALE, height - (y - bottom) * SCALE]), value);
	const empty = (): Mask => ({ width, height, data: new Uint8Array(width * height) });
	const [whole, allowed] = [empty(), empty()];
	for (const polygon of polygons) polygon.forEach((ring, i) => draw(whole, ring, i ? 0 : 1));
	for (const part of room.coordinates) part.forEach((ring, i) => draw(allowed, ring, i ? 0 : 1));
	// Thin remains do not matter, because the walls cover them.
	const beyond = grow({ ...whole, data: whole.data.map((v, i) => (v && !allowed.data[i] ? 1 : 0)) }, -4);
	if (beyond.data.reduce((sum, v) => sum + v, 0) < 0.25 * SCALE ** 2) return area;
	whole.data.forEach((v, i) => {
		if (v && !allowed.data[i]) whole.data[i] = 0;
	});
	const rest = polygonsOf(margin ? grow(whole, margin) : whole, tolerance, 0.5 * SCALE ** 2).map((p) => p.map((ring) => ring.map(([x, y]): Point => [x / SCALE + left, (height - y) / SCALE + bottom])));
	return rest.length ? { ...area, geometry: { type: 'MultiPolygon', coordinates: rest } } : area;
}

/** The collected paths, without rooms that no longer exist. */
function paths(): Paths {
	const network: Network = parse('paths.json');
	const nodes = network.nodes.filter(([, room]) => levelOfSpace.has(room));
	const index = new Map(nodes.map(([id], i) => [id, i]));
	const edges = network.edges.filter(([a, b]) => index.has(a) && index.has(b));

	return {
		points: nodes.map(([, room, x, y, z]) => [room, ...toCm(x, y), Math.round(z * 100)]),
		links: edges.map(([a, b, way]) => [index.get(a)!, index.get(b)!, way]),
	};
}

const simplifiedRooms = spaces.some((s) => !s.geometry);
function talks(): Venue['talks'] {
	const { fetchedAt, talks }: { fetchedAt: string; talks: Session[] } = read('talks');
	const placeOf = placeFinder(locations);
	const unknown = new Set(talks.map((t) => t.room).filter((room) => placeOf(room) === undefined));
	if (unknown.size) console.warn(`${unknown.size} rooms of the schedule are not on the map, see scripts/rooms.ts: ${[...unknown].join(', ')}`);
	return {
		fetchedAt,
		list: talks.flatMap(({ room, ...talk }) => {
			const place = placeOf(room);
			return place === undefined ? [] : [{ place, ...talk }];
		}),
	};
}

const rooms = spaces
	// Without a known floor or a place on the map, only the rectangle is left. It would cover parts of other rooms, except
	// for the stairs and escalators between two floors, which are rectangles.
	.filter((s) => s.geometry || floors.has(s.id) || details.get(s.id)?.point || levels.find((l) => l.id === s.level)?.on_top_of)
	.map((s) => ({ ...s, geometry: s.geometry ?? floors.get(s.id) ?? footprints[s.id] }))
	// Large rooms first, so that they do not cover the small ones.
	.sort((a, b) => Number(b.outside) - Number(a.outside) || size(b) - size(a));

/** Square metres. Elevators, escalators and stairs are smaller. */
const SMALL = 100;
/**
 * Elevators, escalators and stairs stand on a "column" of the room around them. c3nav draws them on top of it, so that one
 * never sees it.
 */
function isHidden(column: any): boolean {
	const own = spaces.find((s) => s.id === column.space);
	const floorOf = (level: number) => levels.find((l) => l.id === level)?.on_top_of ?? level;
	const ring: Point[] = column.geometry.coordinates[0];
	const middle = [0, 1].map((k) => ring.slice(1).reduce((sum, p) => sum + p[k], 0) / (ring.length - 1)) as Point;
	return rooms.some((r) => {
		if (r.id === own.id || floorOf(r.level) !== floorOf(own.level) || size({ geometry: footprints[r.id] ?? r.geometry }) > SMALL) return false;
		const parts: Point[][][] = r.geometry.type === 'Polygon' ? [r.geometry.coordinates] : r.geometry.coordinates;
		return parts.some(([outline]) => inside(middle, outline));
	});
}

const [[x0, y0], [x1, y1]] = settings.initial_bounds;
const own = (item: any) => item.id;

const locations: Location[] = [
	...levels.filter((l) => !l.on_top_of).map((l) => location({ ...l, level: l.id }, 'level')),
	...spaces.map((s) => location(s, 'space')),
	...areas.map((a) => location(a, 'area')),
	...pois.map((p) => location(p, 'poi')),
];

const venue: Venue = {
	format: 3,
	mapUpdate: meta.mapUpdate,
	fetchedAt: meta.fetchedAt,
	simplifiedRooms,
	projection: fitProjection(read('projection'), [Math.round((x0 + x1) / 2), Math.round((y0 + y1) / 2)]),
	initialBounds: settings.initial_bounds,
	initialLevel: settings.initial_level,
	levels: levels
		.sort((a, b) => a.base_altitude - b.base_altitude)
		.map((l) => ({ id: l.id, label: l.short_label, title: l.title, index: l.level_index, parent: l.on_top_of ?? undefined })),
	locations,
	...buildings(),
	edits: edits(),
	walls: shapes(traced.solid),
	doors: shapes(traced.door),
	rooms: shapes(rooms, own),
	areas: shapes(areas.map((a) => insideRoom(a)).sort((a, b) => size(b) - size(a)), own),
	// Escalators have a colour of their own, also where they are steep.
	ramps: shapes(read('ramps').filter((r: any) => !colorOf(spaces.find((s) => s.id === r.space)))),
	// With a margin and few corners, because walls and other rooms cover their edges, and the page starts faster.
	holes: shapes(read('holes').map((h: any) => insideRoom(h, 8, 6)), (h) => h.space),
	columns: shapes(read('columns').filter((c: any) => !isHidden(c))),
	obstacles: shapes([
		...read('obstacles'),
		...read('lineobstacles').map((o: any) => ({ ...o, geometry: o.buffered_geometry })),
	], (o) => (o.color === '#cccccc' ? LIGHT : 0)),
	stairs: shapes(read('stairs')),
	paths: paths(),
	talks: talks(),
};

const version = createHash('sha256').update(JSON.stringify(venue)).digest('hex').slice(0, 12);
const json = JSON.stringify({ version, ...venue });
mkdirSync(new URL('../public/', import.meta.url), { recursive: true });
writeFileSync(new URL('../public/venue.json', import.meta.url), json);
const status: Status = { version, checkedAt: meta.checkedAt ?? meta.fetchedAt };
writeFileSync(new URL('../public/status.json', import.meta.url), JSON.stringify(status));
console.log(`${venue.paths.points.length} points and ${venue.paths.links.length} connections for routes, ${venue.talks.list.length} talks`);
const kb = (n: number) => `${(n / 1000).toFixed(0)} KB`;
console.log(
	`public/venue.json: ${kb(json.length)}, gzip ${kb(gzipSync(json).length)}, brotli ${kb(brotliCompressSync(json).length)}`,
);
