/** The current and the next talks, for the cards of the lecture halls. */
import { element } from './dom.ts';
import type { Talk, Venue } from './format.ts';

const FAHRPLAN = 'https://fahrplan.events.ccc.de/congress/2026/fahrplan/';
/** Number of upcoming talks. */
const UPCOMING = 2;

/** Always the time at the venue, wherever the visitor is. */
const inHamburg = (options: Intl.DateTimeFormatOptions) => {
	const format = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Berlin', ...options });
	return (minutes: number) => format.format(minutes * 60_000);
};
const clock = inHamburg({ hour: '2-digit', minute: '2-digit' });
const weekday = inHamburg({ weekday: 'short' });

/** `now` is in minutes, like the start of a talk. */
export function talksAt(talks: Talk[], place: number, now: number): { current: Talk[]; next: Talk[] } {
	const here = talks.filter((t) => t.place === place);
	return {
		current: here.filter((t) => t.start <= now && now < t.start + t.minutes),
		next: here.filter((t) => t.start > now).slice(0, UPCOMING),
	};
}

/** The time of day, with the weekday if it is not today. */
export const timeOf = (minutes: number, now: number): string =>
	weekday(minutes) === weekday(now) ? clock(minutes) : `${weekday(minutes)} ${clock(minutes)}`;

const link = (text: string, href: string) => element('a', text, { href, target: '_blank', rel: 'noopener' });

function row({ start, title, language, slug }: Talk, now: number): HTMLElement {
	const name = link(title, `${FAHRPLAN}event/${encodeURIComponent(slug)}/`);
	const text = element('span', '', {}, name);
	if (language) {
		name.lang = language;
		text.append(' ', element('small', language));
	}
	return element('li', '', {}, element('time', timeOf(start, now)), text);
}

/** Returns nothing for places without any talks. */
export function talkSection({ talks: { list, fetchedAt } }: Venue, place: number, now = Date.now() / 60_000): HTMLElement | undefined {
	if (!list.some((t) => t.place === place)) return undefined;
	const { current, next } = talksAt(list, place, now);
	const section = element('section', '', { className: 'talks' });
	if (current.length) {
		const end = Math.max(...current.map((t) => t.start + t.minutes));
		section.append(element('h3', `Now, until ${timeOf(end, now)}`), element('ul', '', {}, ...current.map((t) => row(t, now))));
	}
	if (next.length) section.append(element('h3', 'Next'), element('ul', '', {}, ...next.map((t) => row(t, now))));
	if (!current.length && !next.length) section.append(element('p', 'No more talks here.'));
	const updated = Date.parse(fetchedAt) / 60_000;
	section.append(element('p', '', {}, link('Full schedule', FAHRPLAN), element('small', ` · from ${weekday(updated)} ${clock(updated)}`)));
	return section;
}
