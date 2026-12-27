/** Turns the downloaded API responses in data/ into one compact file for the browser. */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { brotliCompressSync, gzipSync } from 'node:zlib';
import { decodePath, encodePath, type Category, type Location, type Paths, type Point, type Shape, type Tier, type Venue } from '../src/format.ts';
import { inside } from '../src/geometry.ts';
import { shortcuts, type Network } from './network.ts';
import { exactInverse, fitProjection } from './projection.ts';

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

/** The halls on every level where the event uses a room in them. */
function hallShapes(): Shape[] {
	const toLocal = exactInverse(read('projection'));
	const used = spaces.flatMap((s): { level: number; point: Point }[] => {
		const point = details.get(s.id)?.point;
		return point ? [{ level: levels.find((l) => l.id === s.level)?.on_top_of ?? s.level, point: [point[1], point[2]] }] : [];
	});
	return parse('halls.json').flatMap((hall: any): Shape[] => {
		const ring: Point[] = hall.geometry.map((p: any) => toLocal(p.lon, p.lat));
		const hallLevels = new Set(used.filter((u) => inside(u.point, ring)).map((u) => u.level));
		return [...hallLevels].map((level) => [level, [encodePath(ring, true)], 0]);
	});
}

/** The collected paths, without rooms that no longer exist and with additional shortcuts. */
function paths(): Paths {
	const network: Network = parse('paths.json');
	const nodes = network.nodes.filter(([, room]) => levelOfSpace.has(room));
	const index = new Map(nodes.map(([id], i) => [id, i]));
	const edges = network.edges.filter(([a, b]) => index.has(a) && index.has(b));

	const rings = (geometry: any): Point[][] =>
		geometry?.type === 'Polygon' ? geometry.coordinates : geometry?.type === 'MultiPolygon' ? geometry.coordinates.flat() : [];
	const things: any[] = [
		...['obstacles', 'lineobstacles', 'columns', 'holes'].flatMap(read),
		// Around assemblies and bars instead of through them.
		...areas.filter(categoryOf),
	];
	const floorOf = (level: number) => levels.find((l) => l.id === level)?.on_top_of ?? level;
	/** Everything that a shortcut in this room must not cross. */
	const barriers = (id: number): Point[][] => {
		const room = rooms.find((r) => r.id === id);
		const floor = floorOf(room.level);
		return [
			...things.filter((t) => t.space === id).flatMap((t) => rings(t.buffered_geometry ?? t.geometry)),
			...halls.filter(([level]) => level === floor).map(([, paths]) => decodePath(paths[0], true)),
			// Small rooms inside of this one. Larger rectangles only overlap because they are simplified.
			...rooms.filter((r) => r.id !== id && floorOf(r.level) === floor && size(r) < size(room) / 2).flatMap((r) => rings(r.geometry)),
		];
	};
	const links = [...edges, ...shortcuts({ nodes, edges }, barriers)];
	return {
		points: nodes.map(([, room, x, y, z]) => [room, ...toCm(x, y), Math.round(z * 100)]),
		links: links.map(([a, b, way]) => [index.get(a)!, index.get(b)!, way]),
	};
}

const simplifiedRooms = spaces.some((s) => !s.geometry);
const rooms = spaces
	.map((s) => ({ ...s, geometry: s.geometry ?? footprints[s.id] }))
	// Large rooms first, so that they do not cover the small ones.
	.sort((a, b) => Number(b.outside) - Number(a.outside) || size(b) - size(a));

const halls = hallShapes();
const [[x0, y0], [x1, y1]] = settings.initial_bounds;
const own = (item: any) => item.id;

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
	locations: [
		...levels.filter((l) => !l.on_top_of).map((l) => location({ ...l, level: l.id }, 'level')),
		...spaces.map((s) => location(s, 'space')),
		...areas.map((a) => location(a, 'area')),
		...pois.map((p) => location(p, 'poi')),
	],
	halls,
	rooms: shapes(rooms, own),
	areas: shapes([...areas].sort((a, b) => size(b) - size(a)), own),
	ramps: shapes(read('ramps')),
	holes: shapes(read('holes')),
	columns: shapes(read('columns')),
	obstacles: shapes([
		...read('obstacles'),
		...read('lineobstacles').map((o: any) => ({ ...o, geometry: o.buffered_geometry })),
	]),
	stairs: shapes(read('stairs')),
	paths: paths(),
};

const json = JSON.stringify(venue);
mkdirSync(new URL('../public/', import.meta.url), { recursive: true });
writeFileSync(new URL('../public/venue.json', import.meta.url), json);
console.log(`${venue.paths.points.length} points and ${venue.paths.links.length} connections for routes`);
const kb = (n: number) => `${(n / 1000).toFixed(0)} KB`;
console.log(
	`public/venue.json: ${kb(json.length)}, gzip ${kb(gzipSync(json).length)}, brotli ${kb(brotliCompressSync(json).length)}`,
);
