/** Compares two pictures of the same part of the map. */
export const KINDS = {
	missing: { color: [0, 90, 255], text: 'solid at c3nav, open floor here' },
	extra: { color: [255, 140, 0], text: 'open floor at c3nav, solid here' },
	other: { color: [230, 0, 60], text: 'another colour' },
} as const;
export type Kind = keyof typeof KINDS;
const NAMES = Object.keys(KINDS) as Kind[];

export interface Region {
	kind: Kind;
	/** Number of pixels that differ. */
	size: number;
	/** Middle and extent in pixels. */
	x: number;
	y: number;
	width: number;
	height: number;
}

/** The grey of c3nav for walls and everything else that nobody can enter. */
const SOLID = 0xaa;
const isSolid = (d: Uint8ClampedArray, i: number) => Math.abs(d[i] - SOLID) < 9 && Math.abs(d[i + 1] - SOLID) < 9 && Math.abs(d[i + 2] - SOLID) < 9;

/** Pixels that thin lines may be moved without counting. */
const SHIFT = 2;
/** Size of the squares that are joined to regions, in pixels. */
const CELL = 4;
/** A square counts if so many of its 16 pixels differ. */
const FILLED = 9;

/** `out` becomes a pale version of theirs, with the differences in colour. */
export function compare(ours: ImageData, theirs: ImageData, out: ImageData, limit: number): { share: number; regions: Region[] } {
	const { width, height } = ours;
	const [a, b, o] = [ours.data, theirs.data, out.data];
	const differs = (i: number, j: number) => Math.max(Math.abs(a[i] - b[j]), Math.abs(a[i + 1] - b[j + 1]), Math.abs(a[i + 2] - b[j + 2])) > limit;
	/** Whether a picture has the colour of the other one close to this pixel. */
	const isNear = (x: number, y: number, matches: (i: number) => boolean) => {
		for (let v = Math.max(0, y - SHIFT); v <= Math.min(height - 1, y + SHIFT); v++) {
			for (let u = Math.max(0, x - SHIFT); u <= Math.min(width - 1, x + SHIFT); u++) if (matches((v * width + u) * 4)) return true;
		}
		return false;
	};

	const [columns, rows] = [Math.ceil(width / CELL), Math.ceil(height / CELL)];
	const counts = NAMES.map(() => new Uint8Array(columns * rows));
	let different = 0;
	for (let y = 0; y < height; y++) {
		for (let x = 0; x < width; x++) {
			const i = (y * width + x) * 4;
			// Something is missing here, or it is here and not there.
			const isDifferent = differs(i, i) && (!isNear(x, y, (j) => !differs(j, i)) || !isNear(x, y, (j) => !differs(i, j)));
			if (isDifferent) {
				different++;
				const kind = isSolid(b, i) ? 0 : isSolid(a, i) ? 1 : 2;
				counts[kind][Math.floor(y / CELL) * columns + Math.floor(x / CELL)]++;
				o.set(KINDS[NAMES[kind]].color, i);
			} else {
				for (let k = 0; k < 3; k++) o[i + k] = 255 - (255 - b[i + k]) * 0.35;
			}
			o[i + 3] = 255;
		}
	}

	const regions: Region[] = [];
	counts.forEach((cells, kind) => {
		const open = Array.from(cells, (n) => n >= FILLED);
		for (let first = 0; first < open.length; first++) {
			if (!open[first]) continue;
			open[first] = false;
			const stack = [first];
			let size = 0;
			let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
			while (stack.length) {
				const cell = stack.pop()!;
				const [x, y] = [cell % columns, Math.floor(cell / columns)];
				size += cells[cell];
				[x0, y0, x1, y1] = [Math.min(x0, x), Math.min(y0, y), Math.max(x1, x), Math.max(y1, y)];
				for (const [u, v] of [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]]) {
					const next = v * columns + u;
					if (u < 0 || v < 0 || u >= columns || v >= rows || !open[next]) continue;
					open[next] = false;
					stack.push(next);
				}
			}
			const [w, h] = [(x1 - x0 + 1) * CELL, (y1 - y0 + 1) * CELL];
			regions.push({ kind: NAMES[kind], size, x: x0 * CELL + w / 2, y: y0 * CELL + h / 2, width: w, height: h });
		}
	});
	return { share: different / (width * height), regions: regions.sort((p, q) => q.size - p.size) };
}
