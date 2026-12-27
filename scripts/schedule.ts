/** Reads the schedule format of the CCC, see https://github.com/voc/schedule. */
import type { Talk } from '../src/format.ts';

export interface Lecture extends Omit<Talk, 'place'> {
	/** Name of the lecture hall. */
	hall: string;
}

/** The part of the schedule that is used here. */
export interface Schedule {
	schedule: {
		conference: {
			rooms: { name: string; type: string }[];
			days: { rooms: Record<string, { date: string; duration: string; title: string; language: string | null; slug: string }[]> }[];
		};
	};
}

export function lectures({ schedule: { conference } }: Schedule): Lecture[] {
	const halls = new Set(conference.rooms.filter((room) => room.type === 'lecturehall').map((room) => room.name));
	return conference.days
		.flatMap((day) => Object.entries(day.rooms))
		.filter(([hall]) => halls.has(hall))
		.flatMap(([hall, events]) => events.map(({ date, duration, title, language, slug }): Lecture => {
			const [hours, minutes] = duration.split(':').map(Number);
			return { hall, start: Date.parse(date) / 60_000, minutes: hours * 60 + minutes, title, language: language ?? undefined, slug };
		}))
		.sort((a, b) => a.start - b.start || a.hall.localeCompare(b.hall));
}
