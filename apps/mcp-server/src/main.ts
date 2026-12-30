import { connect } from "@nomad/database";
import { env, envNum } from "@nomad/shared";
import { createMcpApp, listen } from "./server";

const { db } = connect();
const port = envNum("PORT", 8787);
const publicUrl = env("NOMAD_PUBLIC_URL", `http://localhost:${port}`);
const trustProxy = process.env.NOMAD_TRUST_PROXY === "1";
const app = createMcpApp({ db, publicUrl, trustProxy, allowedOrigins: process.env.NOMAD_ALLOWED_ORIGINS?.split(",") });
await listen(app, port, process.env.HOST ?? "127.0.0.1", trustProxy);
console.log(`NOMAD MCP em ${publicUrl}/mcp (porta ${port})`);
if (!publicUrl.startsWith("https://") && !publicUrl.includes("localhost")) console.warn("AVISO: exponha o servidor somente atrás de HTTPS.");
