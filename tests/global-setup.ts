import { execSync } from "node:child_process";
import { rmSync } from "node:fs";
import path from "node:path";

// Start every run from an empty throwaway SQLite file, never from an existing database.
const TEST_DB_FILE = path.resolve(__dirname, "..", "prisma", "vitest.db");

export default function setup(): () => void {
  rmSync(TEST_DB_FILE, { force: true });
  rmSync(`${TEST_DB_FILE}-journal`, { force: true });
  execSync("npx prisma db push --skip-generate", {
    stdio: "ignore",
    env: { ...process.env, DATABASE_URL: "file:./vitest.db" },
  });
  return () => {
    rmSync(TEST_DB_FILE, { force: true });
    rmSync(`${TEST_DB_FILE}-journal`, { force: true });
  };
}
