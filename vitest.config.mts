import { defineConfig } from "vitest/config";

// Throwaway SQLite database for the authorization tests. The path is relative to
// prisma/schema.prisma; *.db files are git-ignored.
const TEST_DATABASE_URL = "file:./vitest.db";

export default defineConfig({
  resolve: {
    alias: { "@": import.meta.dirname },
  },
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    globalSetup: ["tests/global-setup.ts"],
    // Set before any import: Prisma loads .env on import but never overrides a
    // variable that is already defined, so tests cannot reach the dev database.
    env: { DATABASE_URL: TEST_DATABASE_URL },
    // One database file: run test files one after another.
    fileParallelism: false,
  },
});
