// Serves the face library and models from our own address (no third-party download in the browser).
import { copyFileSync, mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(fileURLToPath(import.meta.url));
const library = dirname(dirname(createRequire(import.meta.url).resolve("@vladmandic/face-api")));
const out = join(root, "public", "face");
mkdirSync(out, { recursive: true });
copyFileSync(join(library, "dist", "face-api.esm.js"), join(out, "face-api.esm.js"));
for (const model of ["tiny_face_detector", "face_landmark_68_tiny", "face_recognition"]) {
  copyFileSync(join(library, "model", `${model}_model.bin`), join(out, `${model}_model.bin`));
  copyFileSync(join(library, "model", `${model}_model-weights_manifest.json`), join(out, `${model}_model-weights_manifest.json`));
}
