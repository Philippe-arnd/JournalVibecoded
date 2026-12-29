import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    // Many files start a whole Postgres in memory (PGlite): more at once runs a small machine out of it.
    maxWorkers: 3,
    // Test-only keys (crypto/entryCrypto.ts); never used outside the test run.
    env: {
      ENTRY_ENCRYPTION_KEY: Buffer.from('test-key-test-key-test-key-32byt').toString('base64'),
      LEGACY_ENCRYPTION_KEY: 'legacy-test-passphrase',
      RESEND_API_KEY: 're_test',
    },
    exclude: ['**/node_modules/**', '**/dist/**'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json', 'html', 'json-summary'],
      exclude: ['**/node_modules/**', '**/dist/**', '**/*.test.ts', '**/drizzle/**'],
    },
  },
});
