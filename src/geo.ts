import type { Feature, FeatureCollection, Geometry, Position } from 'geojson';
import { decodePath, project, type Path, type Shape, type Venue } from './format.ts';

/** Levels between two floors belong to the floor below them. */
export function mainLevel(venue: Venue, id: number): number {
	return venue.levels.find((l) => l.id === id)?.parent ?? id;
}

/** Icons are drawn once per category, because their colour depends on it. */
export const iconId = (icon: string, category?: string) => `${category ?? 'other'}/${icon}`;

export const collection = (features: Feature[]): FeatureCollection => ({ type: 'FeatureCollection', features });

export function shapeFeatures(venue: Venue): Feature[] {
	const levels = new Map(venue.levels.map((l) => [l.id, l.parent ?? l.id]));
	const locations = new Map(venue.locations.map((l) => [l.id, l]));
	const path = (p: Path, closed: boolean): Position[] =>
		decodePath(p, closed).map(([x, y]) => project(venue.projection, x, y));

	const convert = (kind: string, shapes: Shape[], line = false): Feature[] =>
		shapes.map(([level, paths, id]) => {
			const geometry: Geometry = line
				? { type: 'LineString', coordinates: path(paths[0], false) }
				: { type: 'Polygon', coordinates: paths.map((p) => path(p, true)) };
			const properties: Record<string, unknown> = { kind, level: levels.get(level), id };
			const location = locations.get(id);
			if (location?.category) properties.category = location.category;
			if (location?.outside) properties.outside = true;
			return { type: 'Feature', geometry, properties };
		});

	return [
		...convert('hall', venue.halls),
		...convert('room', venue.rooms),
		...convert('hole', venue.holes),
		...convert('ramp', venue.ramps),
		...convert('area', venue.areas),
		...convert('stair', venue.stairs, true),
		...convert('obstacle', venue.obstacles),
		...convert('column', venue.columns),
	];
}

export function labelFeatures(venue: Venue): Feature[] {
	return venue.locations.flatMap((l, order): Feature[] => {
		if (!l.point || l.type === 'level') return [];
		const properties: Record<string, unknown> = {
			id: l.id, level: mainLevel(venue, l.level), label: l.label ?? l.en, order, tier: l.tier,
		};
		if (l.icon) properties.icon = iconId(l.icon, l.category);
		const coordinates = project(venue.projection, l.point[0] / 100, l.point[1] / 100);
		return [{ type: 'Feature', geometry: { type: 'Point', coordinates }, properties }];
	});
}
