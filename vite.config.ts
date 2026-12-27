import { defineConfig } from 'vite';
import { saveEdits } from './tools/compare/server.ts';

export default defineConfig({
	// Relative paths, because GitHub Pages serves the site from a subfolder.
	base: './',
	// For the comparison page, only while developing.
	plugins: [saveEdits()],
	worker: { format: 'es' },
	build: { target: 'es2023', chunkSizeWarningLimit: 1500 },
});
