import { defineConfig } from 'vitest/config';

export default defineConfig({
    test: {
        environment: 'node',
        include: ['test/**/*.test.ts'],
        setupFiles: ['test/setup.ts'],
        coverage: {
            provider: 'v8',
            include: ['services/**', 'middlewares/**', 'validators/**', 'controllers/**'],
            reporter: ['text', 'html']
        }
    }
});
