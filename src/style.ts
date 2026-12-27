import { inlineSources, osm } from '@versatiles/style';
import type { ExpressionSpecification, LayerSpecification, SourceSpecification, StyleSpecification, SymbolLayerSpecification } from 'maplibre-gl';
import { CATEGORIES, type Tier } from './format.ts';
import type { Scheme } from './themes.ts';

const TILE_SERVER = 'https://tiles.versatiles.org';

/**
 * Zoom levels at which the symbol and the text of each tier appear, and where the label disappears again.
 * The start view is at about zoom 16 on a computer and 15 on a phone. Later entries win if labels collide.
 */
const LABELS: { tier: Tier; symbol: number; text: number; end?: number; size: number }[] = [
	{ tier: 'minor', symbol: 18.4, text: 19.2, size: 11 },
	{ tier: 'project', symbol: 18.2, text: 19.2, size: 11 },
	{ tier: 'toilet', symbol: 17, text: 19.2, size: 11 },
	{ tier: 'small', symbol: 17.7, text: 18.5, size: 12 },
	{ tier: 'habitat', symbol: 16.5, text: 17.2, end: 19.2, size: 14 },
	{ tier: 'major', symbol: 16.5, text: 17.4, size: 13 },
	{ tier: 'stage', symbol: 0, text: 0, size: 15 },
	{ tier: 'hall', symbol: 0, text: 0, end: 18.6, size: 17 },
];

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
		sources: { ...basemap, shapes: { ...empty, tolerance: 0.1 }, labels: empty, selected: empty },
		layers: [
			...style.layers.filter((l) => l.type === 'background' || ('source' in l && l.source in basemap)),
			...venueLayers(scheme),
		],
	};
}

function venueLayers({ map: c }: Scheme): LayerSpecification[] {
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
		{ id: 'holes', type: 'fill', source: 'shapes', filter: kind('hole'), paint: { 'fill-color': c.hole } },
		{ id: 'ramps', type: 'fill', source: 'shapes', filter: kind('ramp'), paint: { 'fill-color': c.area } },
		{ id: 'areas', type: 'fill', source: 'shapes', filter: kind('area'), paint: { 'fill-color': byCategory(c.area) } },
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
	];

	const label = (id: string, filter: ExpressionSpecification, from: number, to: number, layout: SymbolLayerSpecification['layout']): void => {
		if (from >= to) return;
		layers.push({
			id: `labels-${id}`, type: 'symbol', source: 'labels', filter, minzoom: from, maxzoom: to,
			layout: { 'symbol-sort-key': ['get', 'order'], ...layout },
			paint: { 'text-color': c.text, 'text-halo-color': c.halo, 'text-halo-width': 1.6 },
		});
	};
	for (const { tier, symbol, text, end = 24, size } of LABELS) {
		const inTier: ExpressionSpecification = ['==', ['get', 'tier'], tier];
		const withSymbol: ExpressionSpecification = ['all', inTier, ['has', 'icon']];
		const icon = { 'icon-image': ['get', 'icon'] as ExpressionSpecification, 'icon-size': Math.min(1, size / 15) };
		const words = {
			'text-field': ['get', 'label'] as ExpressionSpecification,
			'text-font': ['noto_sans_bold'],
			'text-size': size,
			'text-max-width': 8,
		};
		label(`${tier}-symbol`, withSymbol, symbol, text, icon);
		label(`${tier}-both`, withSymbol, text, end, {
			...icon, ...words,
			'text-optional': true,
			'text-variable-anchor': ['top', 'bottom', 'left', 'right'],
			'text-radial-offset': 0.9,
			'text-justify': 'auto',
		});
		// Without a symbol, the text itself marks the place.
		label(`${tier}-text`, ['all', inTier, ['!', ['has', 'icon']]], text, end, words);
	}
	return layers;
}
