"use client";
/**
 * Builds an illustrative 3D object from a Spatial Director scene (parts in mm). Only primitive shapes and an extruded
 * outline: no code from the scene runs. Every part becomes a group the engine treats as one component, with its id,
 * its explode offset and its pivot. The screen always marks this kind of model as illustrative.
 */
import * as THREE from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import type { ScenePart, SpatialScene } from "@nomad/shared";

const MATERIAL: Record<ScenePart["material"], () => THREE.MeshPhysicalMaterial> = {
  plastic_matte: () => new THREE.MeshPhysicalMaterial({ color: 0xe9ecef, roughness: 0.62, metalness: 0, clearcoat: 0.08 }),
  plastic_gloss: () => new THREE.MeshPhysicalMaterial({ color: 0x15171b, roughness: 0.22, metalness: 0, clearcoat: 0.85, clearcoatRoughness: 0.12 }),
  rubber: () => new THREE.MeshPhysicalMaterial({ color: 0x1b1d21, roughness: 0.92, metalness: 0 }),
  metal: () => new THREE.MeshPhysicalMaterial({ color: 0xa9b0b7, roughness: 0.32, metalness: 1 }),
  aluminum: () => new THREE.MeshPhysicalMaterial({ color: 0xc9ced3, roughness: 0.42, metalness: 1 }),
  copper: () => new THREE.MeshPhysicalMaterial({ color: 0xb87333, roughness: 0.34, metalness: 1 }),
  pcb: () => new THREE.MeshPhysicalMaterial({ color: 0x0d3a2b, roughness: 0.5, metalness: 0.15, clearcoat: 0.35 }),
  battery: () => new THREE.MeshPhysicalMaterial({ color: 0x8e979f, roughness: 0.36, metalness: 0.65 }),
  glass: () => new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.05, metalness: 0, transmission: 0.9, thickness: 2, transparent: true, opacity: 0.4 }),
  emissive: () => new THREE.MeshPhysicalMaterial({ color: 0x0a2530, roughness: 0.4, emissive: new THREE.Color(0x6fe3ff), emissiveIntensity: 0.8 }),
};

function geometry(p: ScenePart): THREE.BufferGeometry {
  const [w, h, d] = p.size;
  switch (p.shape) {
    case "box": return new THREE.BoxGeometry(w, h, d);
    case "rounded_box": case "plate": {
      const r = Math.min(p.radius ?? Math.min(w, h, d) * (p.shape === "plate" ? 0.3 : 0.18), Math.min(w, h, d) / 2 - 0.01);
      return new RoundedBoxGeometry(w, h, d, 4, Math.max(r, 0.01));
    }
    case "cylinder": { const g = new THREE.CylinderGeometry(w / 2, w / 2, h, 40); g.scale(1, 1, d / w); return g; }
    case "capsule": { const r = w / 2; const g = new THREE.CapsuleGeometry(r, Math.max(h - w, 0.01), 8, 24); g.scale(1, 1, d / w); return g; }
    case "sphere": { const g = new THREE.SphereGeometry(0.5, 40, 24); g.scale(w, h, d); return g; }
    case "torus": { const tube = p.radius ?? h / 2; const g = new THREE.TorusGeometry(Math.max(w / 2 - tube, 0.01), tube, 16, 48); g.rotateX(Math.PI / 2); g.scale(1, 1, d / w); return g; }
    case "cone": { const g = new THREE.ConeGeometry(w / 2, h, 40); g.scale(1, 1, d / w); return g; }
    case "extrude": {
      // outline seen from above ([x, z]); extruded upwards by the part's height, then centred on its own middle
      const s = new THREE.Shape(p.outline!.map(([x, z]) => new THREE.Vector2(x, -z)));
      const bevel = Math.min(h * 0.25, 3);
      const g = new THREE.ExtrudeGeometry(s, { depth: Math.max(h - bevel * 2, 0.1), bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 4, curveSegments: 16 });
      g.rotateX(-Math.PI / 2); g.computeBoundingBox();
      const c = g.boundingBox!.getCenter(new THREE.Vector3()); g.translate(-c.x, -c.y, -c.z);
      return g;
    }
  }
}

/** One group per part (named by its display name, tagged with its id), all inside one object centred at the origin. */
export function buildIllustrative(scene: SpatialScene) {
  const root = new THREE.Group(); root.name = scene.object.name;
  for (const p of scene.parts ?? []) {
    const part = new THREE.Group();
    part.name = p.name;
    part.userData.nomadPart = true; part.userData.nomadId = p.id;
    if (p.explode) part.userData.nomadExplode = new THREE.Vector3(...p.explode);
    if (p.pivot) part.userData.nomadPivot = new THREE.Vector3(...p.pivot);
    part.position.set(...p.at);
    if (p.rot) part.rotation.set(...(p.rot.map((v) => THREE.MathUtils.degToRad(v)) as [number, number, number]));
    const geo = geometry(p);
    const mat = MATERIAL[p.material]();
    if (p.color && p.material !== "emissive") mat.color.set(p.color);
    for (const off of [[0, 0, 0] as [number, number, number], ...(p.copies ?? [])]) {
      const m = new THREE.Mesh(geo, mat); m.position.set(...off); m.name = p.name; part.add(m);
      // discreet technical lines on the edges
      const edges = new THREE.LineSegments(new THREE.EdgesGeometry(geo, 28), new THREE.LineBasicMaterial({ color: 0x6fe3ff, transparent: true, opacity: 0.1 }));
      edges.raycast = () => {}; edges.userData.nomadTech = true; m.add(edges);
    }
    root.add(part);
  }
  return root;
}
