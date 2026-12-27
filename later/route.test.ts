import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseRoute } from './route.ts';

test('route points keep their level until the route enters another one', () => {
	const route = parseRoute({
		summary: '50 s (49 m)',
		items: [
			{ coordinates: [1, 2, 0], level: { id: 2 }, descriptions: [] },
			{ coordinates: [3, 4, 2.6], level: null, descriptions: [['stairs', 'Take the stairs upwards.']] },
			{ coordinates: [5, 6, 7], level: { id: 214 }, descriptions: [] },
			{ coordinates: [7, 8, 7], descriptions: [['done', 'You have arrived.']] },
		],
	});
	assert.deepEqual(route.points.map((p) => p.level), [2, 2, 214, 214]);
	assert.deepEqual(route.steps, ['Take the stairs upwards.', 'You have arrived.']);
});
