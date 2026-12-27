import type { Location } from './format.ts';

const normalize = (text: string) =>
	text.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/ß/g, 'ss');

/** Words people use for places that have other names on the map. */
const SYNONYMS: Record<string, string> = {
	wc: 'toilet wc restroom bathroom toilette klo',
	elevator: 'elevator lift aufzug fahrstuhl',
	restaurant: 'food catering essen',
	local_hospital: 'first aid cert medic erste hilfe',
};

export type Search = (query: string) => Location[];

/** Every word of the query has to match; matches in the title count the most. */
export function createSearch(locations: Location[]): Search {
	const index = locations
		.filter((l) => !l.hidden && l.type !== 'level')
		.map((location) => ({
			location,
			titles: [location.en, location.de, location.label, location.slug].flatMap((t) => (t ? [normalize(t)] : [])),
			synonyms: SYNONYMS[location.icon ?? ''] ?? '',
			rest: normalize(`${location.search ?? ''} ${location.subtitle ?? ''}`),
		}));

	return (query) => {
		const phrase = normalize(query).trim();
		if (!phrase) return [];
		const words = phrase.split(/\s+/);
		return index
			.flatMap(({ location, titles, synonyms, rest }) => {
				const all = `${titles.join(' ')} ${synonyms} ${rest}`;
				if (!words.every((w) => all.includes(w))) return [];
				let score = 1;
				if (titles.some((t) => t === phrase)) score = 5;
				else if (titles.some((t) => t.startsWith(phrase))) score = 4;
				else if (synonyms && words.every((w) => synonyms.includes(w))) score = 3.5;
				else if (titles.some((t) => t.includes(` ${phrase}`))) score = 3;
				else if (titles.some((t) => t.includes(phrase))) score = 2;
				return [{ location, score }];
			})
			.sort((a, b) => b.score - a.score || a.location.en.length - b.location.en.length)
			.slice(0, 30)
			.map((r) => r.location);
	};
}
