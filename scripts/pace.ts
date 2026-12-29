/** Limits how often several threads together send a request, so that c3nav's server has time for its visitors. */
import { setTimeout as sleep } from 'node:timers/promises';

/** The time of the latest turn. All threads share it. */
export const createClock = () => new BigInt64Array(new SharedArrayBuffer(8));

/** Returns a function that waits for the next free turn. Turns are at least `pause` milliseconds apart. */
export function createPace(clock: BigInt64Array, pause: number): () => Promise<void> {
	return async () => {
		for (;;) {
			const last = Atomics.load(clock, 0);
			const now = BigInt(Date.now());
			const next = last + BigInt(pause);
			const turn = next > now ? next : now;
			// Otherwise, another thread was faster and has taken this turn.
			if (Atomics.compareExchange(clock, 0, last, turn) !== last) continue;
			await sleep(Number(turn - now));
			return;
		}
	};
}
