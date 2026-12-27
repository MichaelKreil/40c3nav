/**
 * Downloads the congress schedule and keeps what the map shows of the talks and sessions. The file only changes if they
 * do. Without an answer, the last version stays, because the map is more important than the talks.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { sessions, type Session } from './schedule.ts';

const SCHEDULE = process.env.SCHEDULE ?? 'https://api.events.ccc.de/congress/2026/schedule.json';
const DATA = new URL('../data/', import.meta.url);
const FILE = new URL('talks.json', DATA);

const previous: { fetchedAt: string; talks: Session[] } | undefined = await readFile(FILE, 'utf8').then(JSON.parse, () => undefined);
let talks: Session[] | undefined;
try {
	const response = await fetch(SCHEDULE, { signal: AbortSignal.timeout(60_000) });
	if (!response.ok) throw new Error(`HTTP ${response.status}`);
	talks = sessions(await response.json());
	if (!talks.length) throw new Error('there are no talks in it');
} catch (error) {
	console.warn(`The schedule could not be loaded, ${previous ? 'the last version stays' : 'so there are no talks'}: ${error}`);
}

if (talks && JSON.stringify(talks) === JSON.stringify(previous?.talks)) {
	console.log('The talks have not changed.');
} else if (talks || !previous) {
	await mkdir(DATA, { recursive: true });
	await writeFile(FILE, JSON.stringify({ fetchedAt: new Date().toISOString(), talks: talks ?? [] }));
	console.log(`${talks?.length ?? 0} talks`);
}
