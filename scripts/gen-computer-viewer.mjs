// Copies screen-relay's own viewer (Apache-2.0, Vercel Labs) into the NOMAD so the live view opens inside the chat.
// The only change: it connects to the computer named in the page's fragment (#host=…) instead of the page's own
// address, and only to a Vercel Sandbox (or this machine, in development). Run after updating screen-relay.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

import { join } from "node:path";

const dir = new URL("../packages/orchestrator/node_modules/screen-relay", import.meta.url).pathname;
const out = new URL("../apps/web/public/computer-viewer/", import.meta.url); mkdirSync(out, { recursive: true });
let js = readFileSync(join(dir, "dist/viewer/viewer.js"), "utf8"), html = readFileSync(join(dir, "dist/viewer/index.html"), "utf8");
const rep = (s, a, b) => { if (s.split(a).length !== 2) throw new Error(`o visualizador mudou: ${a.slice(0, 60)}`); return s.replace(a, () => b); };
js = rep(js, 'socketTarget(new URL(`${location.protocol}//${location.host}`), path, accessToken)', "socketTarget(NOMAD_COMPUTER, path, accessToken)");
js = rep(js, '  var transportParam = new URLSearchParams(', `  // NOMAD: which computer to watch; read once and never kept in the address bar
  var NOMAD_COMPUTER = (() => {
    const u = new URL(new URLSearchParams(location.hash.slice(1)).get("host") || "https://invalid.invalid");
    const sandbox = u.protocol === "https:" && /^[a-z0-9-]+\\.vercel\\.run$/.test(u.host);
    const here = isLoopback(location.hostname) && isLoopback(u.hostname);
    if (!sandbox && !here) throw new Error("Computador desconhecido");
    return u;
  })();
  var transportParam = new URLSearchParams(`);
html = rep(html, "<title>screen-relay</title>", "<title>Computador na nuvem</title>");
// inside the card the NOMAD's own buttons are used; the bar only shows when he is in control
html = rep(html, "</head>", "<style>body.watching #toolbar{display:none}</style></head>");
html = rep(html, "<body>", `<body><script src="scope.js"></script>`);
writeFileSync(new URL("scope.js", out), `if (/(^|[#&])scope=watch(&|$)/.test(location.hash)) document.body.classList.add("watching");\n`);
writeFileSync(new URL("viewer.js", out), `/* screen-relay 0.2.0 viewer, Apache-2.0, Copyright Vercel Labs. Modified by the NOMAD: see scripts/gen-computer-viewer.mjs */\n${js}`);
writeFileSync(new URL("index.html", out), html);
