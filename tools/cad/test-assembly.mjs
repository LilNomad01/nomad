// Test fixture only (not a product model): an assembly with 336 separately named parts, to check that the lab
// opens, explodes, isolates and stays responsive with hundreds of components. Writes a plain GLB.
import { Document, NodeIO } from "@gltf-transform/core";
const doc = new Document(); const buf = doc.createBuffer();
function box(name, sx, sy, sz, color) {
  const p = [], idx = [], n = [];
  const f = [[1,0,0],[-1,0,0],[0,1,0],[0,-1,0],[0,0,1],[0,0,-1]];
  for (const [nx, ny, nz] of f) {
    const u = [ny, nz, nx], v = [nz, nx, ny], b = p.length / 3;
    for (const [a, c] of [[-1,-1],[1,-1],[1,1],[-1,1]]) { p.push((nx + u[0]*a + v[0]*c) * sx/2, (ny + u[1]*a + v[1]*c) * sy/2, (nz + u[2]*a + v[2]*c) * sz/2); n.push(nx, ny, nz); }
    idx.push(b, b+1, b+2, b, b+2, b+3);
  }
  const prim = doc.createPrimitive()
    .setAttribute("POSITION", doc.createAccessor().setType("VEC3").setArray(new Float32Array(p)).setBuffer(buf))
    .setAttribute("NORMAL", doc.createAccessor().setType("VEC3").setArray(new Float32Array(n)).setBuffer(buf))
    .setIndices(doc.createAccessor().setType("SCALAR").setArray(new Uint16Array(idx)).setBuffer(buf))
    .setMaterial(doc.createMaterial(name).setBaseColorFactor([...color, 1]).setMetallicFactor(0.6).setRoughnessFactor(0.45));
  return doc.createMesh(name).addPrimitive(prim);
}
const scene = doc.createScene("Teste 336 peças"), root = doc.createNode("Conjunto de teste").setScale([0.001, 0.001, 0.001]);
scene.addChild(root);
const plate = box("Base", 420, 12, 300, [0.35, 0.37, 0.4]); root.addChild(doc.createNode("Base").setMesh(plate));
const cover = box("Tampa", 420, 8, 300, [0.55, 0.57, 0.6]); root.addChild(doc.createNode("Tampa").setMesh(cover).setTranslation([0, 120, 0]));
const bolt = box("Parafuso", 8, 30, 8, [0.75, 0.75, 0.72]), block = box("Bloco", 18, 40, 18, [0.2, 0.45, 0.7]), gear = box("Engrenagem", 30, 10, 30, [0.8, 0.6, 0.2]);
let k = 0;
for (let i = 0; i < 16; i++) for (let j = 0; j < 10; j++) { k++; root.addChild(doc.createNode(`Parafuso ${String(k).padStart(3, "0")}`).setMesh(bolt).setTranslation([-187 + i * 25, 24, -112 + j * 25])); }
for (let i = 0; i < 12; i++) for (let j = 0; j < 12; j++) root.addChild(doc.createNode(`Bloco ${String(i * 12 + j + 1).padStart(3, "0")}`).setMesh(block).setTranslation([-165 + i * 30, 66, -112 + j * 20]));
for (let i = 0; i < 30; i++) root.addChild(doc.createNode(`Engrenagem ${String(i + 1).padStart(2, "0")}`).setMesh(gear).setTranslation([-180 + (i % 15) * 26, 100, i < 15 ? -60 : 60]));
const out = process.argv[2] ?? "/tmp/pt/voice/conjunto-teste-336.glb";
await new NodeIO().write(out, doc);
console.log(out, 2 + 160 + 144 + 30, "peças");
