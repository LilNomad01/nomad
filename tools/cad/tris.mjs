import { NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import { MeshoptDecoder } from "meshoptimizer";
await MeshoptDecoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ "meshopt.decoder": MeshoptDecoder });
const doc = await io.read(process.argv[2]);
const users = new Map();
for (const n of doc.getRoot().listNodes()) if (n.getMesh()) { const k = n.getMesh(); users.set(k, [...(users.get(k) ?? []), n.getName()]); }
const rows = doc.getRoot().listMeshes().map((m) => ({ t: m.listPrimitives().reduce((k, p) => k + (p.getIndices()?.getCount() ?? 0) / 3, 0), n: users.get(m)?.length ?? 0, name: users.get(m)?.[0] }));
rows.sort((a, b) => b.t - a.t);
let total = 0; for (const r of rows) total += r.t * r.n;
console.log("drawn triangles", total);
for (const r of rows.slice(0, 22)) console.log(String(r.t).padStart(8), "x" + r.n, r.name);
