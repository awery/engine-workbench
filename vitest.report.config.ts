import { defineConfig } from 'vitest/config';

// `npm run sim:report` prints steady-state operating points of the engine models.
export default defineConfig({
  test: { include: ['scripts/**/*.report.ts'], testTimeout: 600_000 },
});
