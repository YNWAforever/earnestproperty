import assert from "node:assert/strict";
import { resolve, dirname } from "node:path";
import { build } from "vite";
import react from "@vitejs/plugin-react";
import tailwind from "@tailwindcss/vite";
const workspace = resolve(import.meta.dirname, "../..");
assert.equal(resolve(process.cwd()), workspace);
const root = resolve(workspace, "scripts/browser-fixtures/property-maintenance");
const output = resolve(workspace, ".audit/property-maintenance-browser");
assert.equal(dirname(output), resolve(workspace, ".audit"));
const api = resolve(root, "synthetic-api.ts");
await build({
  configFile: false,
  root,
  envDir: root,
  envPrefix: "OWNED_PROPERTY_BROWSER_",
  resolve: {
    alias: [
      {
        find: /^@\/lib\/neon\/staff-checklist$/,
        replacement: resolve(
          workspace,
          "scripts/browser-fixtures/no-link/synthetic-staff-checklist.ts",
        ),
      },
      {
        find: /^@\/lib\/analytics\/share-events-client$/,
        replacement: resolve(workspace, "scripts/browser-fixtures/share-events.ts"),
      },
      { find: /^@\/lib\/ai\/content-copilot-admin$/, replacement: api },
      {
        find: /^@\/lib\/(neon\/(admin-data|whatsapp-assignment|inbox-directory|whatsapp-readiness|staff-endpoints|staff-reference-admin|whatsapp-service-policy|whatsapp-test-notification|whatsapp-channels|enquiry-forwarding|historical-resend))$/,
        replacement: resolve(root, "synthetic-staff.ts"),
      },
      {
        find: /^@\/lib\/(admin\/operations\/operations-client|neon\/whatsapp-service-health)$/,
        replacement: resolve(root, "synthetic-operations.ts"),
      },
      {
        find: /^@\/(auth|hooks\/use-neon-auth|lib\/admin\/media-upload|lib\/neon\/(admin-data|admin-properties|admin-property-bulk|whatsapp-link-selection))$/,
        replacement: api,
      },
      {
        find: /^@\/lib\/public-referral$/,
        replacement: resolve(workspace, "scripts/browser-fixtures/public-referral.ts"),
      },
      { find: "@", replacement: resolve(workspace, "src") },
    ],
  },
  plugins: [
    react(),
    tailwind(),
    {
      name: "forbid-server-imports",
      resolveId(id) {
        if (/\.server(?:\.|$)|server-only/.test(id)) throw Error(`Server module forbidden: ${id}`);
      },
    },
  ],
  build: { outDir: output, emptyOutDir: true, minify: false },
});
