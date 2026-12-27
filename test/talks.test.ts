import assert from 'node:assert/strict';
import { test } from 'node:test';
import { lectures, type Schedule } from '../scripts/schedule.ts';
import type { Talk } from '../src/format.ts';
import { talksAt, timeOf } from '../src/talks.ts';

const minutes = (date: string) => Date.parse(date) / 60_000;
const talk = (place: number, start: string, length: number, title: string): Talk => ({ place, start: minutes(start), minutes: length, title, slug: title });
const talks = [
	talk(1, '2026-12-27T18:05+01:00', 40, 'WiFi'),
	talk(2, '2026-12-27T19:00+01:00', 40, 'Other hall'),
	talk(1, '2026-12-27T19:55+01:00', 40, 'Starlink'),
	talk(1, '2026-12-27T20:50+01:00', 60, 'Sanctions'),
	talk(1, '2026-12-28T11:00+01:00', 60, 'Tomorrow'),
];
const at = (date: string) => {
	const { current, next } = talksAt(talks, 1, minutes(date));
	return [current.map((t) => t.title), next.map((t) => t.title)];
};

test('a card shows what is on now and what comes next in this hall', () => {
	assert.deepEqual(at('2026-12-27T18:04+01:00'), [[], ['WiFi', 'Starlink']]);
	assert.deepEqual(at('2026-12-27T18:05+01:00'), [['WiFi'], ['Starlink', 'Sanctions']]);
	assert.deepEqual(at('2026-12-27T18:45+01:00'), [[], ['Starlink', 'Sanctions']], 'a talk ends on time');
	assert.deepEqual(at('2026-12-28T12:00+01:00'), [[], []]);
});

test('times are those in Hamburg, with the weekday if it is not today', () => {
	const now = minutes('2026-12-27T22:00:00Z');
	assert.equal(timeOf(minutes('2026-12-27T18:05:00Z'), now), '19:05');
	// Half past midnight in Hamburg is already the next day.
	assert.equal(timeOf(minutes('2026-12-27T23:30:00Z'), now), 'Mon 00:30');
});

test('only lecture halls are taken from the schedule, in the order of time', () => {
	const event = (date: string, title: string, language: string | null = 'en') => ({ date, duration: '01:30', title, language, slug: `slug-${title}` });
	const schedule: Schedule = {
		schedule: {
			conference: {
				rooms: [{ name: 'fork', type: 'lecturehall' }, { name: 'access', type: 'lecturehall' }, { name: 'Maus', type: 'workshop' }],
				days: [
					{ rooms: { fork: [event('2026-12-27T12:00:00+01:00', 'b', null)], Maus: [event('2026-12-27T10:00:00+01:00', 'x')], access: [event('2026-12-27T11:00:00+01:00', 'a')] } },
					{ rooms: { fork: [event('2026-12-28T11:00:00+01:00', 'c')] } },
				],
			},
		},
	};
	const found = lectures(schedule);
	assert.deepEqual(found.map((l) => [l.hall, l.title, l.language]), [['access', 'a', 'en'], ['fork', 'b', undefined], ['fork', 'c', 'en']]);
	assert.deepEqual([found[0].start, found[0].minutes], [minutes('2026-12-27T10:00:00Z'), 90]);
});
