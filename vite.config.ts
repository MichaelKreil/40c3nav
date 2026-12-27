import { defineConfig } from 'vite';

export default defineConfig({
	// Relative paths, because GitHub Pages serves the site from a subfolder.
	base: './',
	worker: { format: 'es' },
	build: { target: 'es2023', chunkSizeWarningLimit: 1500 },
});
