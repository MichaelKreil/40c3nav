import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { isIphoneSafari } from '../src/install.ts';

test('only Safari on iPhones shows the hint for the home screen', () => {
	const iphone = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko)';
	assert.ok(isIphoneSafari(`${iphone} Version/26.2 Mobile/15E148 Safari/604.1`));
	for (const other of [
		`${iphone} CriOS/143.0.7499.38 Mobile/15E148 Safari/604.1`,
		`${iphone} FxiOS/146.0 Mobile/15E148 Safari/604.1`,
		`${iphone} Version/18.0 EdgiOS/143.0.0.0 Mobile/15E148 Safari/604.1`,
		`${iphone} Mobile/15E148`,
		'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.2 Safari/605.1.15',
		'Mozilla/5.0 (Linux; Android 16) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36',
	]) assert.ok(!isIphoneSafari(other), other);
});

test('all icons exist in the promised sizes', () => {
	const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url));
	const { icons } = JSON.parse(read('public/manifest.webmanifest').toString()) as { icons: { src: string; sizes: string }[] };
	const apple = /rel="apple-touch-icon" href="\/([^"]+)"/.exec(read('index.html').toString())![1];
	for (const { src, sizes } of [...icons, { src: apple, sizes: '180x180' }]) {
		const png = read(`public/${src}`);
		assert.equal(`${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`, sizes, src);
	}
});
