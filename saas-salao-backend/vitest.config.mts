import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    // Tests share one Postgres role/DB with no CREATEDB privilege (see
    // tests/helpers/tenant.ts) — each file gets its own throwaway salão,
    // but running files in parallel worker processes still risks
    // exhausting the pg pool's connection limit under load, so keep
    // them sequential rather than defaulting to threaded parallelism.
    fileParallelism: false,
  },
});
