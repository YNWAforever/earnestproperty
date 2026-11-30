import { execFileSync, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { setTimeout } from "node:timers/promises";
import { neon } from "@neondatabase/serverless";

const [runner, ...args] = process.argv.slice(2);
const project = `earnest-test-${randomUUID()}`;
const password = randomUUID();
const env = { ...process.env, TEST_DB_PASSWORD: password, TEST_DB_RUN_ID: project };
const compose = ["compose", "-p", project, "-f", "scripts/test-db/compose.yaml"];
const useDocker = !process.env.TEST_DATABASE_URL;

try {
  if (useDocker) {
    execFileSync("docker", [...compose, "up", "--detach", "--wait"], { env, stdio: "inherit" });
    const binding = execFileSync("docker", [...compose, "port", "proxy", "4444"], {
      env,
      encoding: "utf8",
    });
    const port = /^127\.0\.0\.1:(\d+)$/.exec(binding.trim())?.[1];
    if (!port) throw new Error("Could not determine the local test proxy port");
    process.env.TEST_DATABASE_URL = `postgres://postgres:${password}@db.localtest.me:${port}/integration`;
    process.env.TEST_DB_RUN_ID = project;
    await import("./local-proxy.mjs");
    const sql = neon(process.env.TEST_DATABASE_URL);
    const deadline = Date.now() + 30_000;
    for (;;) {
      try {
        await sql.query("SELECT 1");
        break;
      } catch (error) {
        if (Date.now() >= deadline) throw error;
        await setTimeout(250);
      }
    }
  }
  const result = spawnSync(runner, args, { stdio: "inherit", env: process.env });
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
} finally {
  if (useDocker)
    execFileSync("docker", [...compose, "down", "--volumes"], { env, stdio: "inherit" });
}
