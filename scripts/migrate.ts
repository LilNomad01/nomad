import { migrate } from "drizzle-orm/node-postgres/migrator";
import { connect } from "@nomad/database";
import { seedAgents } from "@nomad/orchestrator";
import { fileURLToPath } from "node:url";

const c = connect();
await c.pool.query("CREATE EXTENSION IF NOT EXISTS vector");
await migrate(c.db, { migrationsFolder: fileURLToPath(new URL("../packages/database/migrations", import.meta.url)) });
// catalogue text and the ability matrix follow the version, even when only the cloud is deployed (never overwrites proofs)
await seedAgents(c.db);
await c.close();
console.log("Migrations aplicadas.");
