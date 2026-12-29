/**
 * Passes c3nav's map images on to the comparison page and keeps them in data/c3nav-tiles/ for an hour, so that its server
 * has little to do. Afterwards it is only asked whether an image has changed. scripts/walls.ts uses the same images.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import type { Plugin } from 'vite';
import { MAX_ZOOM } from './grid.ts';

const SERVER = 'https://tiles.40c3.c3nav.de';
const FOLDER = new URL('../../data/c3nav-tiles/', import.meta.url);
export const HOUR = 3_600_000;
/** Requests at the same time. */
export const PARALLEL = 4;

interface Entry {
	/** When c3nav was asked the last time. */
	checked: number;
	etag?: string;
	/** Where a floor has nothing, there is no image. */
	exists: boolean;
}
export interface Answer {
	image?: Buffer;
	/** Milliseconds until it has to be checked again. */
	fresh: number;
}

/** `path` is like "2/5/37/-25": level id, zoom level, x and y. Images from before `since` have to be checked again. */
export function createCache(folder = FOLDER, load: typeof fetch = fetch, now = Date.now, parallel = PARALLEL): (path: string, since?: number) => Promise<Answer> {
	const running = new Map<string, Promise<Answer>>();
	let free = parallel;
	const waiting: (() => void)[] = [];

	async function ask(path: string, etag?: string): Promise<Response> {
		if (free) free--;
		else await new Promise<void>((resolve) => waiting.push(resolve));
		try {
			return await load(`${SERVER}/${path}/0.webp`, { headers: etag ? { 'If-None-Match': etag } : {}, signal: AbortSignal.timeout(20_000) });
		} finally {
			const next = waiting.shift();
			if (next) next();
			else free++;
		}
	}

	async function get(path: string, since: number): Promise<Answer> {
		const [image, info] = ['webp', 'json'].map((type) => new URL(`${path}.${type}`, folder));
		const old: Entry | undefined = await readFile(info, 'utf8').then(JSON.parse).catch(() => undefined);
		const answer = async (entry: Entry): Promise<Answer> => ({
			image: entry.exists ? await readFile(image) : undefined, fresh: Math.max(0, entry.checked + HOUR - now()),
		});
		if (old && now() - old.checked < HOUR && old.checked >= since) return answer(old);

		const response = await ask(path, old?.exists ? old.etag : undefined).catch((error: Error) => error);
		const isKnown = response instanceof Response && (response.ok || response.status === 304 || response.status === 404);
		if (!isKnown) {
			// An old image is better than none, but it has to be checked again.
			if (old) return { ...(await answer(old)), fresh: 0 };
			throw response instanceof Response ? new Error(`HTTP ${response.status}`) : response;
		}
		const entry: Entry = response.status === 304
			? { ...old!, checked: now() }
			: { checked: now(), etag: response.headers.get('etag') ?? undefined, exists: response.ok };
		await mkdir(new URL('./', info), { recursive: true });
		if (response.ok) await writeFile(image, Buffer.from(await response.arrayBuffer()));
		await writeFile(info, JSON.stringify(entry));
		return answer(entry);
	}

	return (path, since = 0) => {
		let result = running.get(path);
		if (!result) {
			result = get(path, since).finally(() => running.delete(path));
			running.set(path, result);
		}
		return result;
	};
}

export function c3navTiles(): Plugin {
	return {
		name: 'c3nav-tiles',
		apply: 'serve',
		configureServer(server) {
			const get = createCache();
			server.middlewares.use('/c3nav-tiles', async (request, response, next) => {
				const [, path, z] = /^\/(\d+\/(\d)\/-?\d{1,5}\/-?\d{1,5})$/.exec(request.url ?? '') ?? [];
				if (!path || Number(z) > MAX_ZOOM) return next();
				try {
					const { image, fresh } = await get(path);
					response.statusCode = image ? 200 : 204;
					response.setHeader('Content-Type', 'image/webp');
					response.setHeader('Cache-Control', `private, max-age=${Math.round(fresh / 1000)}`);
					response.end(image);
				} catch (error) {
					response.statusCode = 502;
					response.end(String(error));
				}
			});
		},
	};
}
