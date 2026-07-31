import { defineConfig } from 'vitest/config';

export default defineConfig({
    build: {
        lib: {
            entry: 'src/index.ts',
            formats: ['es'],
            fileName: () => 'index.js',
        },
        outDir: 'dist',
        emptyOutDir: true,
        target: 'es2022',
        // dist/ is committed (ST installs by cloning the repo); keep it reviewable.
        minify: false,
        sourcemap: false,
    },
    test: {
        environment: 'node',
        include: ['src/**/*.test.ts'],
    },
});
