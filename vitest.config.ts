import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";
// three.js lives in the web app; the 3D library tests use its math (the same copy the viewer uses)
const three = fileURLToPath(new URL("./apps/web/node_modules/three/build/three.module.js", import.meta.url));
// server files of the web app can be tested outside Next
const serverOnly = fileURLToPath(new URL("./apps/web/node_modules/server-only/empty.js", import.meta.url));
export default defineConfig({ resolve: { alias: { three, "server-only": serverOnly } }, test: { include: ["tests/**/*.test.ts"], fileParallelism: false, testTimeout: 30_000, hookTimeout: 60_000 } });
