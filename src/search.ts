import type { Location } from './format.ts';

/** Without accents, because the visitor does not have to know or type them. */
const plain = (text: string) =>
	text.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/ß/g, 'ss');
const accented = (text: string) => text.toLowerCase().normalize('NFC');

/** Words people use for places that have other names on the map. */
const SYNONYMS: Record<string, string> = {
	wc: 'toilet toilets wc restroom restrooms bathroom toilette toiletten klo',
	elevator: 'elevator lift aufzug fahrstuhl',
	restaurant: 'food catering essen',
	local_hospital: 'first aid cert medic erste hilfe',
};
/** Rooms without a name have a number instead. */
const UNNAMED = /^Space \d+$/;

const RESULTS = 30;

export type Search = (query: string) => Location[];

const LETTER = /[\p{L}\p{N}]/u;
/** 3 if the text contains the phrase as whole words, 2 at the start of a word, 1 anywhere, otherwise 0. */
function match(text: string, phrase: string): number {
	let best = 0;
	for (let i = text.indexOf(phrase); i >= 0 && best < 3; i = text.indexOf(phrase, i + 1)) {
		const starts = i === 0 || !LETTER.test(text[i - 1]);
		const ends = i + phrase.length === text.length || !LETTER.test(text[i + phrase.length]);
		best = Math.max(best, starts ? (ends ? 3 : 2) : 1);
	}
	return best;
}

/** Every word of the query has to match; matches in the name count the most. */
export function createSearch(locations: Location[]): Search {
	const index = locations
		.filter((l) => !l.hidden && l.type !== 'level')
		.map((location) => {
			const names = [location.en, location.de, location.label, location.slug].flatMap((t) => (t ? [t] : []));
			return {
				location,
				names: names.map(plain),
				accents: accented(names.join(' ')),
				synonyms: SYNONYMS[location.icon ?? ''] ?? '',
				rest: plain(`${location.search ?? ''} ${location.subtitle ?? ''}`),
				unnamed: UNNAMED.test(location.en),
			};
		});

	return (query) => {
		const phrase = plain(query).trim();
		if (!phrase) return [];
		const words = phrase.split(/\s+/);
		const typed = accented(query).trim();
		const hasAccents = typed !== phrase;

		return index
			.flatMap(({ location, names, accents, synonyms, rest, unnamed }) => {
				const all = `${names.join(' ')} ${synonyms} ${rest}`;
				if (!words.every((w) => all.includes(w))) return [];
				const inName = Math.max(...names.map((n) => (n === phrase ? 4 : match(n, phrase))));
				// "toilet" means all toilets alike, whatever their names are.
				const asKind = synonyms ? match(synonyms, phrase) : 0;
				let score = Math.max(inName, asKind === 3 ? 4 : asKind);
				if (unnamed && inName < 4 && !asKind) score = -1;
				// Who types "spä" does not mean "space".
				if (hasAccents && accents.includes(typed)) score += 10;
				return [{ location, score }];
			})
			.sort((a, b) => b.score - a.score || a.location.en.length - b.location.en.length)
			.slice(0, RESULTS)
			.map((r) => r.location);
	};
}
