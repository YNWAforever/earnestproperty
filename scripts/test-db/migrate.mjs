import { execFileSync } from "node:child_process";
import "./local-proxy.mjs";

let migratedUrl;
export function migrateTestDatabase(url) {
  if (!url) throw new Error("A disposable TEST_DATABASE_URL is required");
  if (url === migratedUrl) return;
  execFileSync(
    "node",
    ["--import", "./scripts/test-db/local-proxy.mjs", "scripts/neon/apply-migrations.mjs"],
    {
      env: {
        ...process.env,
        TEST_DATABASE_URL: url,
        DATABASE_URL: url,
        DATABASE_URL_UNPOOLED: url,
      },
      stdio: ["ignore", "ignore", "inherit"],
    },
  );
  migratedUrl = url;
}
