/**
 * Adds [mcp_servers.nomad] by appending a new table, never rewriting what is already there.
 * Both the original and the result must parse as TOML, and no existing key may change.
 */
export function addCodexServer(current: string, url: string, parse: (s: string) => Record<string, any>) {
  const u = new URL(url);
  if (u.protocol !== "https:" && !["localhost", "127.0.0.1"].includes(u.hostname)) throw new Error("A URL precisa ser https (ou localhost).");
  let before: Record<string, any>;
  try { before = parse(current); }
  catch (e) { throw new Error(`Seu config.toml atual já está inválido; corrija antes. Nada foi alterado. ${(e as Error).message}`); }
  if (before.mcp_servers?.nomad) return current;
  const block = `[mcp_servers.nomad]\nurl = ${JSON.stringify(u.toString())}\nbearer_token_env_var = "NOMAD_CODEX_TOKEN"\n`;
  const next = current.trim() ? `${current.replace(/\n*$/, "\n\n")}${block}` : block;
  const after = parse(next);
  const strip = (o: Record<string, any>) => { const c = structuredClone(o); if (c.mcp_servers) { delete c.mcp_servers.nomad; if (!Object.keys(c.mcp_servers).length) delete c.mcp_servers; } return JSON.stringify(c); };
  if (strip(after) !== strip(before)) throw new Error("A alteração modificaria configurações existentes. Abortado.");
  return next;
}
