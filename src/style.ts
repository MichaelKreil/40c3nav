import { inlineSources, osm } from '@versatiles/style';
import type { ExpressionSpecification, LayerSpecification, SourceSpecification, StyleSpecification, SymbolLayerSpecification } from 'maplibre-gl';
import { CATEGORIES, type Tier } from './format.ts';
import type { Scheme } from './themes.ts';

const TILE_SERVER = 'https://tiles.versatiles.org';

/**
 * Zoom levels at which the symbol and the text of each tier appear, and where the label disappears again.
 * Tiers with many labels close together are "dense".
 * The start view is at about zoom 16 on a computer and 15 on a phone. Later entries win if labels collide.
 */
const LABELS: { tier: Tier; symbol: number; text: number; end?: number; size: number; dense?: true }[] = [
	{ tier: 'minor', symbol: 18.4, text: 19.2, size: 11, dense: true },
	{ tier: 'project', symbol: 18.2, text: 19.2, size: 11, dense: true },
	{ tier: 'small', symbol: 17.7, text: 18.5, size: 12, dense: true },
	{ tier: 'toilet', symbol: 17, text: 19.2, size: 11 },
	{ tier: 'habitat', symbol: 16.5, text: 17.2, end: 19.2, size: 14 },
	{ tier: 'major', symbol: 16.5, text: 17.4, size: 13 },
	{ tier: 'stage', symbol: 0, text: 0, size: 15 },
	{ tier: 'hall', symbol: 0, text: 0, end: 18.6, size: 17 },
];
/** Half the zoom range in which a text of a dense tier fades in. */
const FADE = 0.15;

function basemapStyle(scheme: Scheme): StyleSpecification {
	const style = osm({ ...scheme.basemap, urls: { base: TILE_SERVER }, projection: 'mercator', sky: false });
	// Shops and house numbers of the city would compete with the venue's own labels.
	const layers = style.layers.filter((l) => !/^(poi-|label-address|marking-)/.test(l.id));
	return { ...style, layers };
}

/** The sources of the base map, or none if they cannot be reached. The venue also works without them. */
export async function loadBasemapSources(scheme: Scheme): Promise<Record<string, SourceSpecification>> {
	try {
		const style = await inlineSources(basemapStyle(scheme) as Parameters<typeof inlineSources>[0], {
			fetch: (url) => fetch(url, { signal: AbortSignal.timeout(6000) }),
		});
		return style.sources as StyleSpecification['sources'];
	} catch (error) {
		console.warn('The base map is not available.', error);
		return {};
	}
}

/** The complete style. Its layers are the same in every scheme, only their colours differ. */
export function buildStyle(scheme: Scheme, basemap: Record<string, SourceSpecification>): StyleSpecification {
	const style = basemapStyle(scheme);
	const empty: SourceSpecification = { type: 'geojson', data: { type: 'FeatureCollection', features: [] }, maxzoom: 20 };
	return {
		...style,
		sources: { ...basemap, shapes: { ...empty, tolerance: 0.1 }, labels: empty, selected: empty, route: empty },
		layers: [
			...style.layers.filter((l) => l.type === 'background' || ('source' in l && l.source in basemap)),
			...venueLayers(scheme),
		],
	};
}

function venueLayers({ map: c, ui }: Scheme): LayerSpecification[] {
	const kind = (name: string): ExpressionSpecification => ['==', ['get', 'kind'], name];
	const byCategory = (otherwise: string) =>
		['match', ['get', 'category'], ...CATEGORIES.flatMap((k) => [k, c.categories[k].fill]), otherwise] as unknown as ExpressionSpecification;
	const width = (at15: number, at21: number): ExpressionSpecification =>
		['interpolate', ['exponential', 2], ['zoom'], 15, at15, 21, at21];

	const layers: LayerSpecification[] = [
		{
			id: 'halls', type: 'fill', source: 'shapes', filter: kind('hall'),
			paint: { 'fill-color': c.hall },
		},
		{
			id: 'rooms', type: 'fill', source: 'shapes', filter: kind('room'),
			paint: { 'fill-color': byCategory(c.room), 'fill-opacity': ['case', ['has', 'outside'], 0.3, 1] },
		},
		{
			id: 'rooms-pattern', type: 'fill', source: 'shapes', filter: ['all', kind('room'), ['has', 'category']],
			paint: { 'fill-pattern': ['concat', 'pattern/', ['get', 'category']] },
		},
		{ id: 'holes', type: 'fill', source: 'shapes', filter: kind('hole'), paint: { 'fill-color': c.hole } },
		{ id: 'ramps', type: 'fill', source: 'shapes', filter: kind('ramp'), paint: { 'fill-color': c.area } },
		{ id: 'areas', type: 'fill', source: 'shapes', filter: kind('area'), paint: { 'fill-color': byCategory(c.area) } },
		{
			id: 'areas-pattern', type: 'fill', source: 'shapes', filter: ['all', kind('area'), ['has', 'category']],
			paint: { 'fill-pattern': ['concat', 'pattern/', ['get', 'category']] },
		},
		{
			id: 'rooms-line', type: 'line', source: 'shapes', filter: ['all', kind('room'), ['!', ['has', 'outside']]],
			paint: { 'line-color': c.roomLine, 'line-width': width(0.4, 3) },
		},
		{
			id: 'areas-line', type: 'line', source: 'shapes', filter: kind('area'), minzoom: 16.5,
			paint: { 'line-color': c.areaLine, 'line-width': 1 },
		},
		{
			id: 'stairs', type: 'line', source: 'shapes', filter: kind('stair'), minzoom: 16.5,
			paint: { 'line-color': c.stairs, 'line-width': 1 },
		},
		{
			id: 'obstacles', type: 'fill', source: 'shapes', filter: kind('obstacle'), minzoom: 16,
			paint: {
				'fill-color': c.obstacle, 'fill-outline-color': c.obstacleLine,
				'fill-opacity': ['interpolate', ['linear'], ['zoom'], 16, 0, 17, 1],
			},
		},
		{
			id: 'columns', type: 'fill', source: 'shapes', filter: kind('column'), minzoom: 16,
			paint: { 'fill-color': c.column },
		},
		{
			id: 'walls', type: 'line', source: 'shapes', filter: kind('hall'),
			layout: { 'line-join': 'round' },
			paint: { 'line-color': c.wall, 'line-width': width(1.2, 10) },
		},
		{
			id: 'selected-fill', type: 'fill', source: 'selected',
			paint: { 'fill-color': c.selected, 'fill-opacity': 0.2 },
		},
		{
			id: 'selected-line', type: 'line', source: 'selected',
			paint: { 'line-color': c.selected, 'line-width': 3 },
		},
		{
			id: 'route-halo', type: 'line', source: 'route', filter: ['all', kind('path'), ['get', 'here']],
			layout: { 'line-join': 'round', 'line-cap': 'round' },
			paint: { 'line-color': c.halo, 'line-width': 10 },
		},
		{
			id: 'route-path', type: 'line', source: 'route', filter: kind('path'),
			layout: { 'line-join': 'round', 'line-cap': 'round', 'line-sort-key': ['case', ['get', 'here'], 1, 0] },
			paint: { 'line-color': ui.accent, 'line-width': 5, 'line-opacity': ['case', ['get', 'here'], 1, 0.25] },
		},
		{
			id: 'route-join', type: 'line', source: 'route', filter: ['all', kind('join'), ['get', 'here']],
			paint: { 'line-color': ui.accent, 'line-width': 4, 'line-dasharray': [0.8, 1.2] },
		},
		{
			id: 'route-ends', type: 'circle', source: 'route', filter: ['all', ['in', ['get', 'kind'], ['literal', ['start', 'end']]], ['get', 'here']],
			paint: {
				'circle-radius': 8, 'circle-stroke-width': 4, 'circle-stroke-color': ui.accent,
				'circle-color': ['case', kind('end'), ui.accent, c.halo],
			},
		},
	];

	const label = (id: string, filter: ExpressionSpecification, from: number, to: number, layout: SymbolLayerSpecification['layout']): LayerSpecification => ({
		id: `labels-${id}`, type: 'symbol', source: 'labels', filter, minzoom: from, maxzoom: to,
		layout: { 'symbol-sort-key': ['get', 'order'], ...layout },
		paint: { 'text-color': c.text, 'text-halo-color': c.halo, 'text-halo-width': 1.6 },
	});
	for (const { tier, symbol, text, end = 24, size, dense } of LABELS) {
		const inTier: ExpressionSpecification = ['==', ['get', 'tier'], tier];
		const withSymbol: ExpressionSpecification = ['all', inTier, ['has', 'icon']];
		const icon = { 'icon-image': ['get', 'icon'] as ExpressionSpecification, 'icon-size': Math.min(1, size / 15), 'icon-padding': 0 };
		const words = {
			'text-field': ['get', 'label'] as ExpressionSpecification,
			'text-font': ['noto_sans_bold'],
			'text-size': size,
			'text-max-width': 8,
			'text-padding': 1,
		};
		const beside = {
			...words,
			'text-variable-anchor': ['top', 'bottom', 'left', 'right'] as ('top' | 'bottom' | 'left' | 'right')[],
			'text-radial-offset': 0.95,
			'text-justify': 'auto' as const,
		};

		// Without a symbol, the text itself marks the place.
		layers.push(label(`${tier}-text`, ['all', inTier, ['!', ['has', 'icon']]], text, end, words));

		// With a symbol, the layer of the symbol must stay the same when the text appears. Otherwise MapLibre
		// fades the symbol out and in again.
		if (dense) {
			// The text is there from the start, but invisible. So it keeps its place free, and nothing moves later.
			const both = label(`${tier}-symbol`, withSymbol, symbol, end, { ...icon, ...beside, 'text-optional': true });
			const opacity: ExpressionSpecification = ['interpolate', ['linear'], ['zoom'], text - FADE, 0, text + FADE, 1];
			layers.push({ ...both, paint: { ...both.paint, 'text-opacity': opacity } } as LayerSpecification);
		} else {
			// There is enough space to always show the symbol, so that the text can never appear without it.
			layers.push(
				label(`${tier}-beside`, withSymbol, text, end, beside),
				label(`${tier}-symbol`, withSymbol, symbol, end, { ...icon, 'icon-allow-overlap': true }),
			);
		}
	}
	return layers;
}

/** False while the symbol of a label is on its own, although its layer already contains the text. */
export function isTextVisible(tier: Tier, zoom: number): boolean {
	return LABELS.some((l) => l.tier === tier && zoom >= l.text);
}
