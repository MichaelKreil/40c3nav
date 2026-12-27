import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compare } from '../tools/compare/difference.ts';

const [WIDTH, HEIGHT] = [80, 40];
type Box = [x: number, y: number, width: number, height: number, grey: number];
/** A light floor with grey boxes. */
function picture(...boxes: Box[]): ImageData {
	const data = new Uint8ClampedArray(WIDTH * HEIGHT * 4).fill(0xef);
	for (const [x, y, width, height, grey] of boxes) {
		for (let v = y; v < y + height; v++) data.fill(grey, (v * WIDTH + x) * 4, (v * WIDTH + x + width) * 4);
	}
	return { width: WIDTH, height: HEIGHT, data } as unknown as ImageData;
}
const run = (ours: ImageData, theirs: ImageData) => compare(ours, theirs, picture(), 24);

test('the comparison with c3nav finds what is missing, what is too much, and other colours', () => {
	const { regions } = run(picture([40, 8, 12, 12, 0xaa]), picture([8, 8, 20, 20, 0xaa], [60, 8, 8, 8, 0x40]));
	assert.deepEqual(regions.map((r) => r.kind), ['missing', 'extra', 'other']);
	assert.deepEqual([regions[0].x, regions[0].y, regions[0].size], [18, 18, 400]);
});

test('the comparison ignores lines that are slightly moved, and similar colours', () => {
	assert.equal(run(picture([20, 0, 1, 40, 0x66]), picture([22, 0, 1, 40, 0x66])).share, 0);
	assert.equal(run(picture([8, 8, 20, 20, 0xdc]), picture()).share, 0);
	assert.ok(run(picture([20, 0, 1, 40, 0x66]), picture([30, 0, 1, 40, 0x66])).share > 0, 'but not lines somewhere else');
});
