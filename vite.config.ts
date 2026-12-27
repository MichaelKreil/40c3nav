import { defineConfig } from 'vite';
import { c3navTiles } from './tools/compare/cache.ts';
import { saveEdits } from './tools/compare/server.ts';

export default defineConfig({
	// Relative paths, because GitHub Pages serves the site from a subfolder.
	base: './',
	// For the comparison page, only while developing.
	plugins: [saveEdits(), c3navTiles()],
	worker: { format: 'es' },
	build: { target: 'es2023', chunkSizeWarningLimit: 1500 },
});
