import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CATEGORIES, type Location } from '../src/format.ts';
import { createSearch } from '../src/search.ts';
import { themes } from '../src/themes.ts';

const place = (id: number, en: string, more: Partial<Location> = {}): Location => ({ id, type: 'space', level: 2, tier: 'minor', en, ...more });
const search = createSearch([
	place(1, 'TOTA – T-A11', { subtitle: 'Toilets On The Air' }),
	place(2, 'A1 north west restroom', { icon: 'wc' }),
	place(3, 'Hall A1', { de: 'Halle A1', label: 'A1' }),
	place(4, 'Secret', { hidden: true }),
	place(5, 'Café Größenwahn'),
]);
const ids = (query: string) => search(query).map((l) => l.id);

test('search ranks titles and real toilets first', () => {
	assert.deepEqual(ids('toilet'), [2, 1]);
	assert.equal(ids('a1')[0], 3);
	assert.equal(ids('halle')[0], 3);
});

test('search ignores case and accents, and leaves out hidden places', () => {
	assert.deepEqual(ids('CAFE grossen'), [5]);
	assert.deepEqual(ids('secret'), []);
	assert.deepEqual(ids('  '), []);
});

/** WCAG contrast of two #rrggbb colours. */
function contrast(a: string, b: string): number {
	const luminance = (hex: string) => {
		const [r, g, bl] = [1, 3, 5].map((i) => {
			const v = parseInt(hex.slice(i, i + 2), 16) / 255;
			return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
		});
		return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
	};
	const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
	return (x + 0.05) / (y + 0.05);
}

test('labels are readable on every category in every scheme', () => {
	const schemes = themes.flatMap((t) => [
		{ ...t.light, name: `${t.name} light` },
		{ ...t.dark, name: `${t.name} dark` },
	]);
	for (const scheme of schemes) {
		assert.ok(contrast(scheme.map.text, scheme.map.room) >= 7, `${scheme.name}: room`);
		assert.ok(contrast(scheme.ui.ink, scheme.ui.surface) >= 7, `${scheme.name}: panel`);
		assert.ok(contrast(scheme.ui.muted, scheme.ui.surface) >= 4.5, `${scheme.name}: panel subtitle`);
		assert.ok(contrast(scheme.ui.onAccent, scheme.ui.accent) >= 4.5, `${scheme.name}: button`);
		for (const category of CATEGORIES) {
			const { fill, icon } = scheme.map.categories[category];
			assert.ok(contrast(scheme.map.text, fill) >= 4.5, `${scheme.name}: ${category} label`);
			assert.ok(contrast(scheme.map.iconInk, icon) >= 3, `${scheme.name}: ${category} icon`);
		}
	}
});
