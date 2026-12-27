/**
 * Makes the app and the base map available offline. The venue data is not handled here but in src/data.ts.
 *
 * "kept" holds what the page asked for: the app itself and the base map around the venue.
 * "seen" holds other parts of the base map that were looked at, up to a limit.
 */
const KEPT = 'kept-v1';
const SEEN = 'seen-v1';
const SEEN_LIMIT = 300;
const TILE_SERVER = 'https://tiles.versatiles.org';

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('message', (event) => {
	if (event.data?.type === 'keep') event.waitUntil(keep(event.data.urls));
});

async function keep(urls) {
	const cache = await caches.open(KEPT);
	const wanted = urls.filter((url) => url.startsWith(self.location.origin) || url.startsWith(TILE_SERVER));
	const results = await Promise.allSettled(
		wanted.map(async (url) => {
			const isApp = url.startsWith(`${self.location.origin}/assets/`);
			// File names in /assets/ contain a hash, so they never change.
			if (isApp && (await cache.match(url))) return;
			await cache.add(url);
		}),
	);
	// Remove files of older app versions, but only once the current version is complete.
	if (results.some((result) => result.status === 'rejected')) return;
	for (const request of await cache.keys()) {
		if (request.url.startsWith(`${self.location.origin}/assets/`) && !wanted.includes(request.url)) await cache.delete(request);
	}
}

async function find(request) {
	return caches.match(request, { ignoreVary: true });
}

/** The newest page if the server answers in time, otherwise the stored one. */
async function page(request) {
	try {
		return await fetch(request, { signal: AbortSignal.timeout(4000) });
	} catch (error) {
		const stored = await find(new URL('/', self.location.href).href);
		if (stored) return stored;
		throw error;
	}
}

async function refresh(request) {
	const response = await fetch(request);
	if (response.ok) {
		const kept = await caches.open(KEPT);
		if (await kept.match(request, { ignoreVary: true })) {
			await kept.put(request, response.clone());
		} else {
			const seen = await caches.open(SEEN);
			await seen.put(request, response.clone());
			const keys = await seen.keys();
			for (const old of keys.slice(0, Math.max(0, keys.length - SEEN_LIMIT))) await seen.delete(old);
		}
	}
	return response;
}

self.addEventListener('fetch', (event) => {
	const { request } = event;
	if (request.method !== 'GET') return;
	const url = new URL(request.url);

	if (request.mode === 'navigate' && url.origin === self.location.origin) {
		event.respondWith(page(request));
	} else if (url.origin === self.location.origin && url.pathname.startsWith('/assets/')) {
		event.respondWith(find(request).then((stored) => stored ?? fetch(request)));
	} else if (url.origin === TILE_SERVER) {
		// Show what is stored and renew it in the background.
		const fresh = refresh(request);
		event.waitUntil(fresh.catch(() => {}));
		event.respondWith(find(request).then((stored) => stored ?? fresh));
	}
});
