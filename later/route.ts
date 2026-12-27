export interface Route {
	summary: string;
	/** Points on c3nav's local grid with their level id. */
	points: { x: number; y: number; level: number }[];
	steps: string[];
}

interface RouteItem {
	/** x, y and altitude, all in metres. */
	coordinates: [number, number, number];
	/** Only present where the route enters another level. */
	level?: { id: number } | null;
	descriptions: [icon: string, text: string][];
}

export function parseRoute(result: { summary: string; items: RouteItem[] }): Route {
	let level = result.items[0]?.level?.id ?? 0;
	return {
		summary: result.summary,
		points: result.items.map((item) => {
			level = item.level?.id ?? level;
			return { x: item.coordinates[0], y: item.coordinates[1], level };
		}),
		steps: result.items.flatMap((item) => item.descriptions.map((d) => d[1])),
	};
}

/** Asks c3nav for the way. Throws an Error with a readable message if there is none. */
export async function findRoute(origin: number, destination: number, signal: AbortSignal): Promise<Route> {
	const response = await fetch('/api/v2/routing/route/', {
		method: 'POST',
		headers: { 'X-API-Key': 'anonymous', 'Content-Type': 'application/json' },
		body: JSON.stringify({ origin, destination }),
		signal,
	});
	if (!response.ok) throw new Error(`c3nav could not be reached (HTTP ${response.status}).`);
	const data = await response.json();
	if (data.error || !data.result) throw new Error(data.error ?? 'c3nav found no route.');
	return parseRoute(data.result);
}
