import { LngLat, Map as MapLibre, NavigationControl, setWorkerUrl, type GeoJSONSource } from 'maplibre-gl';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import 'maplibre-gl/dist/maplibre-gl.css';
import './style.css';
import { keepNear, minZoom, viewOf } from './camera.ts';
import { keepUpdated, loadVenue } from './data.ts';
import { CATEGORIES, decodePath, project, type Category, type Location, type Point, type Venue } from './format.ts';
import { collection, iconId, labelFeatures, mainLevel, shapeFeatures } from './geo.ts';
import icons from './icons.json';
import { prepareOffline } from './offline.ts';
import { createSearch } from './search.ts';
import { buildStyle, isTextVisible, loadBasemapSources } from './style.ts';
import { patternImage } from './patterns.ts';
import { createPicker } from './picker.ts';
import { applyToPage, resolveMode, savedChoice, type Scheme } from './themes.ts';

setWorkerUrl(workerUrl);

const MAX_ZOOM = 23;

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const query = $<HTMLInputElement>('query');
const results = $('results');
const card = $('card');
const message = $('message');

/** Titles are written by many people, so text only ever enters the page through here. */
function element<K extends keyof HTMLElementTagNameMap>(
	tag: K, text = '', props: Partial<HTMLElementTagNameMap[K]> = {},
): HTMLElementTagNameMap[K] {
	return Object.assign(document.createElement(tag), { textContent: text }, props);
}

function showMessage(text: string): void {
	message.textContent = text;
	message.hidden = !text;
}

/** Everything that depends on the venue data, so that an update can replace it as a whole. */
function prepare(venue: Venue) {
	return {
		venue,
		byId: new Map(venue.locations.map((l) => [l.id, l])),
		floors: venue.levels.filter((l) => !l.parent),
		shapes: shapeFeatures(venue),
		labels: labelFeatures(venue),
		search: createSearch(venue.locations),
	};
}

/** Draws the pattern of every category. Most schemes have none, then the images are empty. */
function drawPatterns(map: MapLibre, { map: { patterns } }: Scheme): void {
	for (const category of CATEGORIES) {
		const image = patternImage(patterns?.[category]);
		const id = `pattern/${category}`;
		if (map.hasImage(id)) map.updateImage(id, image);
		else map.addImage(id, image, { pixelRatio: 2 });
	}
}

async function drawIcons(map: MapLibre, venue: Venue, { map: colors }: Scheme): Promise<void> {
	const ratio = 2;
	const size = 22;
	const needed = new Map<string, { path: string; category?: Category }>();
	for (const { icon, category } of venue.locations) {
		// A symbol that is missing here becomes a dot.
		if (icon) needed.set(iconId(icon, category), { path: (icons as Record<string, string>)[icon] ?? '', category });
	}
	await Promise.all(
		[...needed].map(async ([id, { path, category }]) => {
			const fill = category ? colors.categories[category].icon : colors.icon;
			const circle = `<circle cx="11" cy="11" r="${path ? 10 : 4}" fill="${fill}" stroke="${colors.halo}" stroke-width="1.5"/>`;
			const symbol = path && `<svg x="4" y="4" width="14" height="14" viewBox="0 -960 960 960"><path fill="${colors.iconInk}" d="${path}"/></svg>`;
			const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${size * ratio}" height="${size * ratio}" viewBox="0 0 ${size} ${size}">${circle}${symbol}</svg>`;
			const image = new Image();
			image.src = `data:image/svg+xml,${encodeURIComponent(svg)}`;
			await image.decode();
			if (map.hasImage(id)) map.updateImage(id, image);
			else map.addImage(id, image, { pixelRatio: ratio });
		}),
	);
}

async function start(): Promise<void> {
	const choice = savedChoice();
	const mode = resolveMode(choice);
	let scheme = choice.theme[mode];
	applyToPage(choice.theme, mode);

	const [loaded, basemap] = await Promise.all([loadVenue(), loadBasemapSources(scheme)]);
	let data = prepare(loaded.venue);
	let level = data.venue.initialLevel;
	let selected: Location | undefined;

	const lngLat = (x: number, y: number) => project(data.venue.projection, x, y);

	const screenSize = () => ({ width: $('map').clientWidth, height: $('map').clientHeight });
	const lowestZoom = () => minZoom(data.venue.initialBounds, data.venue.projection, screenSize());

	const map = new MapLibre({
		container: 'map',
		style: buildStyle(scheme, basemap),
		center: lngLat(...data.venue.projection.center),
		zoom: 16,
		bearing: data.venue.projection.bearing,
		minZoom: lowestZoom(),
		maxZoom: MAX_ZOOM,
		// MapLibre's own bounding box ignores the rotation of the map.
		transformConstrain: ({ lng, lat }, zoom) => ({
			center: new LngLat(...keepNear([lng, lat], data.venue.initialBounds, data.venue.projection)),
			zoom: Math.min(MAX_ZOOM, Math.max(lowestZoom(), zoom)),
		}),
		attributionControl: {
			// The hall outlines also come from OpenStreetMap, which the base map already credits.
			customAttribution: [
				'Venue: <a href="https://40c3.c3nav.de/">c3nav</a>',
				...(Object.keys(basemap).length ? [] : ['<a href="https://www.openstreetmap.org/copyright">© OpenStreetMap contributors</a>']),
			],
			compact: window.innerWidth <= 800,
		},
	});
	map.addControl(new NavigationControl({ visualizePitch: true }), 'bottom-right');

	function fit(points: Point[], animate = true): void {
		const { center, zoom, offset } = viewOf(points, data.venue.projection, map.getBearing(), screenSize());
		map.easeTo({ center, zoom, offset, duration: animate ? 700 : 0 });
	}
	map.on('resize', () => map.setMinZoom(lowestZoom()));
	fit(data.venue.initialBounds, false);

	// Not "load", which waits for all tiles and never comes while the tile server cannot be reached.
	await map.once('style.load');
	drawPatterns(map, scheme);
	await drawIcons(map, data.venue, scheme);

	const onLevel = (features: GeoJSON.Feature[]) => features.filter((f) => f.properties!.level === level);
	const setData = (source: string, features: GeoJSON.Feature[]) =>
		map.getSource<GeoJSONSource>(source)!.setData(collection(features));

	function drawLevel(): void {
		setData('shapes', onLevel(data.shapes));
		setData('labels', onLevel(data.labels));
		$('levels').replaceChildren(
			...data.floors.map((floor) => {
				const button = element('button', floor.label, { type: 'button', title: floor.title });
				button.setAttribute('aria-label', floor.title);
				button.setAttribute('aria-pressed', String(floor.id === level));
				button.dataset.level = String(floor.id);
				button.onclick = () => {
					setLevel(floor.id);
					$('levels').querySelector<HTMLElement>(`[data-level="${floor.id}"]`)?.focus();
				};
				return button;
			}),
		);
		drawSelection();
	}

	function setLevel(id: number): void {
		if (id === level) return;
		level = id;
		drawLevel();
	}

	function drawSelection(): void {
		setData('selected', selected ? onLevel(data.shapes).filter((f) => f.properties!.id === selected!.id) : []);
	}

	function select(location: Location | undefined, move: boolean): void {
		selected = location;
		if (location && move) {
			setLevel(mainLevel(data.venue, location.level));
			const outline = [...data.venue.areas, ...data.venue.rooms].filter((s) => s[2] === location.id);
			if (outline.length) fit(outline.flatMap((s) => decodePath(s[1][0], true)));
			else if (location.point) fit([[location.point[0] / 100, location.point[1] / 100]]);
		}
		drawSelection();
		drawCard();
		history.replaceState(null, '', location ? `#${location.id}` : window.location.pathname + window.location.search);
	}

	function drawCard(): void {
		card.replaceChildren();
		card.hidden = !selected;
		if (!selected) return;
		const close = element('button', '×', { type: 'button', className: 'close' });
		close.setAttribute('aria-label', 'Close');
		close.onclick = () => select(undefined, false);
		const official = element('a', 'Open in c3nav', { target: '_blank', rel: 'noopener' });
		official.href = `https://40c3.c3nav.de/l/${encodeURIComponent(selected.slug ?? selected.id)}/`;
		const link = element('p');
		link.append(official);
		card.append(close, element('h2', selected.en), element('span', selected.subtitle, { className: 'subtitle' }), link);
	}

	function drawResults(): void {
		const found = data.search(query.value);
		results.replaceChildren(
			...found.map((l) => {
				const button = element('button', l.en, { type: 'button' });
				const floor = data.floors.find((f) => f.id === mainLevel(data.venue, l.level));
				button.append(element('small', l.subtitle ?? floor?.title));
				button.onclick = () => choose(l);
				const item = element('li');
				item.append(button);
				return item;
			}),
		);
		if (query.value.trim() && !found.length) results.append(element('li', 'Nothing found.', { className: 'empty' }));
		results.hidden = !query.value.trim();
		card.hidden = !results.hidden || !selected;
	}
	function choose(l: Location): void {
		query.value = '';
		query.blur();
		drawResults();
		select(l, true);
	}
	query.oninput = drawResults;
	query.onkeydown = (event) => {
		if (event.key !== 'Escape') return;
		query.value = '';
		drawResults();
	};
	$<HTMLFormElement>('search').onsubmit = (event) => {
		event.preventDefault();
		const first = data.search(query.value)[0];
		if (first) choose(first);
	};

	function drawStatus(): void {
		const time = new Date(data.venue.fetchedAt).toLocaleString('en-GB', { weekday: 'short', hour: '2-digit', minute: '2-digit' });
		const source = element('a', 'GitHub', { href: 'https://github.com/michaelkreil/40c3nav', target: '_blank', rel: 'noopener' });
		$('status').replaceChildren(`Map from ${time} · ${navigator.onLine ? '' : 'offline · '}`, source);
	}
	window.addEventListener('online', drawStatus);
	window.addEventListener('offline', drawStatus);

	async function setScheme(next: Scheme): Promise<void> {
		if (next === scheme) return;
		scheme = next;
		// Only colours differ between schemes, so the running map can be repainted without loading anything.
		for (const layer of buildStyle(next, basemap).layers) {
			for (const [property, value] of Object.entries(layer.paint ?? {})) {
				map.setPaintProperty(layer.id, property as Parameters<MapLibre['setPaintProperty']>[1], value, { validate: false });
			}
		}
		drawPatterns(map, next);
		await drawIcons(map, data.venue, next);
	}
	createPicker($('colours'), (theme, mode) => {
		applyToPage(theme, mode);
		setScheme(theme[mode]);
	});

	const labelLayers = map.getStyle().layers.map((l) => l.id).filter((id) => id.startsWith('labels-'));
	map.on('click', (event) => {
		// Labels win over areas, and areas over the rooms around them.
		const hit = [labelLayers, ['areas'], ['rooms']]
			.flatMap((layers) => map.queryRenderedFeatures(event.point, { layers }))
			.filter((f) => {
				if (f.geometry.type !== 'Point' || isTextVisible(f.properties.tier, map.getZoom())) return true;
				// Only the symbol can be clicked, not the place that is kept free for its text.
				return map.project(f.geometry.coordinates as Point).dist(event.point) < 14;
			})
			.map((f) => data.byId.get(f.properties.id))
			.find((l) => l !== undefined);
		select(hit, false);
	});
	for (const layer of [...labelLayers, 'areas']) {
		map.on('mouseenter', layer, () => (map.getCanvas().style.cursor = 'pointer'));
		map.on('mouseleave', layer, () => (map.getCanvas().style.cursor = ''));
	}

	const openHash = () => {
		const linked = data.byId.get(Number(window.location.hash.slice(1)));
		if (linked) select(linked, true);
	};
	window.addEventListener('hashchange', openHash);
	drawLevel();
	drawStatus();
	openHash();
	showMessage('');

	keepUpdated(loaded, async (venue) => {
		data = prepare(venue);
		if (!data.floors.some((f) => f.id === level)) level = venue.initialLevel;
		selected = selected && data.byId.get(selected.id);
		await drawIcons(map, venue, scheme);
		drawLevel();
		drawCard();
		drawResults();
		drawStatus();
	});
	if (import.meta.env.PROD) map.once('idle', () => prepareOffline(map, data.venue, workerUrl));
	if (import.meta.env.DEV) Object.assign(window, { map });
}

start().catch((error) => {
	console.error(error);
	showMessage(error instanceof Error ? error.message : 'The map could not be loaded.');
});
