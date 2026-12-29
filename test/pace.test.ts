import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Worker } from 'node:worker_threads';
import { createClock } from '../scripts/pace.ts';

const PAUSE = 30;

test('requests of several threads together keep their distance, also after a break', async () => {
	const clock = createClock();
	const code = `
		import { parentPort, workerData } from 'node:worker_threads';
		const { createPace } = await import(workerData.module);
		const wait = createPace(workerData.clock, ${PAUSE});
		const times = [];
		for (let i = 0; i < 8; i++) {
			// Turns that nobody has used must not be made up for.
			if (i === 4) await new Promise((done) => setTimeout(done, 300));
			await wait();
			times.push(Date.now());
		}
		parentPort.postMessage(times);`;
	const times = (await Promise.all([1, 2, 3].map(() => new Promise<number[]>((resolve, reject) => {
		const worker = new Worker(new URL(`data:text/javascript,${encodeURIComponent(code)}`), {
			workerData: { clock, module: new URL('../scripts/pace.ts', import.meta.url).href },
		});
		worker.once('message', resolve).once('error', reject);
	})))).flat().sort((a, b) => a - b);
	assert.equal(times.length, 24);
	assert.ok(times[23] - times[0] >= 23 * PAUSE - 20, `${times[23] - times[0]} ms in total`);
	// Timers can be late, so single distances are a bit shorter, but there is never a burst.
	for (let i = 4; i < times.length; i++) assert.ok(times[i] - times[i - 4] >= 4 * PAUSE - 25, `${times[i] - times[i - 4]} ms for four turns`);
});
