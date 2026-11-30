import { neonConfig } from "@neondatabase/serverless";

// Loaded only by the integration tests and their migration subprocess.
const url = process.env.TEST_DATABASE_URL && new URL(process.env.TEST_DATABASE_URL);
if (url && url.hostname === "db.localtest.me" && url.port) {
  neonConfig.fetchEndpoint = (host) => {
    if (host !== url.hostname) throw new Error("Unexpected database host during local tests");
    return `http://127.0.0.1:${url.port}/sql`;
  };
}
