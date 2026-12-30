// Bundles the MCP server into one self-contained file, so the cloud needs no monorepo build.
import { build } from "esbuild";
await build({
  entryPoints: ["apps/mcp-server/src/vercel.ts"], outfile: "deploy/nomad-mcp/api/index.mjs",
  bundle: true, platform: "node", target: "node22", format: "esm", external: ["pg-native"],
  banner: { js: 'import { createRequire as __cr } from "node:module"; const require = __cr(import.meta.url);' },
});
console.log("Pacote da nuvem gerado.");
