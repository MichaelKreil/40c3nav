/** The grid of c3nav's map images. An image has 256 × 256 pixels, and at zoom level 0, a pixel is a metre. */
export interface Tile {
	z: number;
	x: number;
	/** Counts downwards, from 0 at the origin of the local grid. */
	y: number;
}
const PIXELS = 256;
/** 3 centimetres per pixel. There are no images beyond that. */
export const MAX_ZOOM = 5;

/** Length of an image's side in metres. */
export const sizeOf = (z: number) => PIXELS / 2 ** z;

/** The first zoom level that is at least as sharp as the screen. */
export const zoomFor = (metresPerPixel: number) => Math.min(MAX_ZOOM, Math.max(0, Math.ceil(-Math.log2(metresPerPixel) - 0.01)));

/** All images that cover a box in metres. */
export function tilesIn([[x0, y0], [x1, y1]]: [[number, number], [number, number]], z: number): Tile[] {
	const size = sizeOf(z);
	const result: Tile[] = [];
	for (let x = Math.floor(x0 / size); x * size < x1; x++) {
		for (let y = Math.floor(-y1 / size); y * size < -y0; y++) result.push({ z, x, y });
	}
	return result;
}
