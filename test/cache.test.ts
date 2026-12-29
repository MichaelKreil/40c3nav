import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { createCache, HOUR } from '../tools/compare/cache.ts';
import { sizeOf, tilesIn, zoomFor } from '../tools/compare/grid.ts';

test('images are only loaded once an hour, and then only if they have changed', async () => {
	const folder = pathToFileURL(`${await mkdtemp(join(tmpdir(), 'c3nav-tiles-'))}/`);
	let time = 1e12;
	let status = 200;
	const asked: (string | null)[] = [];
	const load = async (url: unknown, init?: RequestInit) => {
		assert.equal(url, 'https://tiles.40c3.c3nav.de/2/5/37/-25/0.webp');
		asked.push(new Headers(init?.headers).get('if-none-match'));
		if (status === 0) throw new Error('offline');
		return new Response(status === 200 ? `image ${asked.length}` : null, { status, headers: status === 200 ? { etag: '"a"' } : {} });
	};
	const get = createCache(folder, load as typeof fetch, () => time);
	const image = async () => (await get('2/5/37/-25')).image?.toString();

	assert.deepEqual(await Promise.all([image(), image()]), ['image 1', 'image 1']);
	time += HOUR - 1;
	assert.equal(await image(), 'image 1');
	assert.deepEqual(asked, [null], 'asked once');

	time += 1;
	status = 304;
	assert.equal(await image(), 'image 1');
	assert.equal(await image(), 'image 1');
	assert.deepEqual(asked, [null, '"a"'], 'asked with the etag, and then not for another hour');

	time += HOUR;
	status = 0;
	assert.equal(await image(), 'image 1', 'the old one, while the server cannot be reached');
	assert.equal((await get('2/5/37/-25')).fresh, 0, 'and it has to be checked again');
	status = 200;
	assert.equal(await image(), 'image 5');
	assert.equal((await get('2/5/37/-25')).fresh, HOUR);
	status = 0;
	assert.equal((await get('2/5/37/-25', time + 1)).fresh, 0, 'checked recently, but before the last change of the map');
	status = 200;

	time += HOUR;
	status = 404;
	assert.equal(await image(), undefined);
	assert.equal(await image(), undefined);
	assert.equal(asked.length, 7, 'remembers that there is no image');

	status = 200;
	assert.equal((await get('2/5/37/-25', time)).image, undefined, 'checked at the time of the last change');
	time += 1;
	assert.equal((await get('2/5/37/-25', time)).image?.toString(), 'image 8', 'the map has changed since the last check');
	assert.equal((await get('2/5/37/-25', time)).image?.toString(), 'image 8');
	assert.equal(asked.length, 8);
});

test('the images are as sharp as the screen, but not sharper than necessary', () => {
	assert.deepEqual([1, 0.5, 0.4, 0.03125, 0.01].map(zoomFor), [0, 1, 2, 5, 5]);
	assert.equal(sizeOf(5), 8);
	assert.deepEqual(tilesIn([[60, 60], [70, 70]], 2), [{ z: 2, x: 0, y: -2 }, { z: 2, x: 0, y: -1 }, { z: 2, x: 1, y: -2 }, { z: 2, x: 1, y: -1 }]);
});
