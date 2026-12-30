"""
NOMAD CAD library: shared helpers for the realistic demonstration models.

Every model is built in millimetres, Z up, from documented dimensions, and exported in two passes:
  1. CadQuery/OpenCascade tessellates each item into a raw GLB (one node per item, named "part|motion|k").
  2. tools/cad/pack.mjs regroups the nodes into parts and motion nodes, assigns PBR materials,
     smooths faceted gear/blade flanks, deduplicates identical meshes and compresses (meshopt).

An item is one rigid solid. A part is what the presentation explodes, selects and names.
A motion node is what a mechanism moves (a piston inside its part, one rocker in the valvetrain).
"""
from __future__ import annotations

import json
import math
import sys
from dataclasses import dataclass, field
from typing import Iterable

import cadquery as cq

V = cq.Vector


def loc(t=(0, 0, 0), axis=(0, 0, 1), deg=0.0) -> cq.Location:
    return cq.Location(V(*t), V(*axis), deg)


def chain(*ls: cq.Location) -> cq.Location:
    out = cq.Location()
    for l in ls:
        out = out * l
    return out


def frame(origin, z_dir, x_dir=None) -> cq.Location:
    """A location whose local Z points along z_dir (and X along x_dir, made orthogonal)."""
    z = V(*z_dir).normalized()
    x = V(*(x_dir or (1, 0, 0)))
    x = (x - z * x.dot(z))
    if x.Length < 1e-9:
        x = V(0, 1, 0) - z * z.y
    x = x.normalized()
    pl = cq.Plane(origin=V(*origin), xDir=x, normal=z)
    return cq.Location(pl)


def safe(fn, wp, *a, **k):
    """Fillets and chamfers that cannot be made are skipped (the solid stays valid), never a crash."""
    try:
        r = fn(wp, *a, **k)
        if r.val().isValid():
            return r
    except Exception:
        pass
    return wp


def fillet(wp, sel, r):
    return safe(lambda w: w.edges(sel).fillet(r), wp)


def chamfer(wp, sel, d):
    return safe(lambda w: w.edges(sel).chamfer(d), wp)


def hex_bolt(d: float, head_h: float | None = None, shank: float = 0.0, flange: bool = False) -> cq.Workplane:
    """A hex-head bolt along +Z from z=0 (head) with chamfered head, optional flange and shank (-Z)."""
    s = d * 1.5  # across flats (ISO-like)
    hh = head_h or d * 0.65
    head = cq.Workplane("XY").polygon(6, s / math.cos(math.pi / 6)).extrude(hh)
    head = head.edges(">Z").chamfer(min(hh * 0.25, s * 0.08))
    if flange:
        head = head.union(cq.Workplane("XY").circle(s * 0.62).extrude(hh * 0.22))
    if shank > 0:
        head = head.union(cq.Workplane("XY").circle(d / 2).extrude(-shank))
    return head


def socket_bolt(d: float, h: float | None = None) -> cq.Workplane:
    """Socket head cap screw head, Z up, z=0 under the head."""
    hh = h or d
    b = cq.Workplane("XY").circle(d * 0.75).extrude(hh)
    b = safe(lambda w: w.faces(">Z").edges().fillet(d * 0.12), b)
    return b.faces(">Z").workplane().polygon(6, d * 0.55).cutBlind(-hh * 0.55)


def ring(r_out: float, r_in: float, h: float) -> cq.Workplane:
    return cq.Workplane("XY").circle(r_out).circle(r_in).extrude(h)


def tube_along(p0, p1, r, r_in=0.0) -> cq.Workplane:
    """A round bar or tube from p0 to p1."""
    p0, p1 = V(*p0), V(*p1)
    L = (p1 - p0).Length
    w = cq.Workplane(cq.Plane(origin=p0, xDir=_perp(p1 - p0), normal=(p1 - p0)))
    w = w.circle(r)
    if r_in > 0:
        w = w.circle(r_in)
    return w.extrude(L)


def _perp(v: cq.Vector) -> cq.Vector:
    a = V(1, 0, 0) if abs(v.normalized().x) < 0.9 else V(0, 1, 0)
    return v.cross(a).normalized()


# ---------- gears ----------
def involute_outline(z: int, m: float, alpha: float = 20.0, n_flank: int = 6, n_tip: int = 2, n_root: int = 2,
                     shift: float = 0.0, internal: bool = False) -> list[tuple[float, float]]:
    """Points of a full involute gear outline (transverse plane), counter-clockwise."""
    a = math.radians(alpha)
    rp = m * z / 2
    rb = rp * math.cos(a)
    ra = rp + m * (1 + shift)
    rf = rp - m * (1.25 - shift)

    def inv(t):
        return (rb * (math.cos(t) + t * math.sin(t)), rb * (math.sin(t) - t * math.cos(t)))

    tmax = math.sqrt((ra / rb) ** 2 - 1)
    tmin = math.sqrt(max((max(rf, rb) / rb) ** 2 - 1, 0))
    tp = math.sqrt((rp / rb) ** 2 - 1)
    phip = math.atan2(inv(tp)[1], inv(tp)[0])
    half = math.pi / (2 * z) + phip
    pts = []
    for k in range(z):
        c = 2 * math.pi * k / z
        flank = []
        for i in range(n_flank):
            t = tmin + (tmax - tmin) * i / (n_flank - 1)
            x, y = inv(t)
            flank.append((math.hypot(x, y), math.atan2(y, x)))
        right = [(r, c - half + th) for r, th in flank]
        left = [(r, c + half - th) for r, th in reversed(flank)]
        seq = []
        r0 = c - math.pi / z
        if rf < rb:
            seq += [(rf, r0 + (c - half - r0) * j / n_root) for j in range(n_root)]
            seq.append((rf, c - half))
        seq += right
        ta, tb = right[-1][1], left[0][1]
        seq += [(ra, ta + (tb - ta) * j / (n_tip + 1)) for j in range(1, n_tip + 1)]
        seq += left
        if rf < rb:
            seq.append((rf, c + half))
        pts += seq
    return [(r * math.cos(t), r * math.sin(t)) for r, t in pts]


def gear(z: int, m: float, width: float, bore: float = 0.0, helix: float = 0.0, hub: tuple[float, float] | None = None,
         web: tuple[float, float, float] | None = None, chamfer_teeth: bool = True) -> cq.Workplane:
    """Spur or helical (helix degrees, transverse module m) gear along +Z from z=0.
    hub=(diameter, length each side) adds a hub; web=(inner_d, outer_d, thickness) thins the disc between."""
    pts = involute_outline(z, m)
    w = cq.Workplane("XY").polyline(pts).close()
    if helix:
        rp = m * z / 2
        twist = math.degrees(width * math.tan(math.radians(helix)) / rp)
        g = w.twistExtrude(width, twist)
    else:
        g = w.extrude(width)
    if chamfer_teeth:
        # the tooth tips are broken on both faces, like a hobbed and deburred gear
        g = safe(lambda w: w.intersect(chamfer_body(m * z / 2 + m, width, m * 0.55)), g)
    if web:
        di, do, t = web
        cut = cq.Workplane("XY").circle(do / 2).circle(di / 2).extrude((width - t) / 2)
        g = g.cut(cut).cut(cut.translate((0, 0, width - (width - t) / 2)))
    if hub:
        hd, hl = hub
        g = g.union(cq.Workplane("XY").circle(hd / 2).extrude(width + 2 * hl).translate((0, 0, -hl)))
    if bore:
        g = g.cut(cq.Workplane("XY").circle(bore / 2).extrude(width + 400).translate((0, 0, -200)))
    return g


def chamfer_body(r: float, h: float, c: float) -> cq.Workplane:
    """A disc of radius r and height h whose rim is chamfered by c on both faces (intersect to break edges)."""
    pts = [(0, 0), (r - c, 0), (r + 0.01, c), (r + 0.01, h - c), (r - c, h), (0, h)]
    return cq.Workplane("XZ").polyline(pts).close().revolve(360, (0, 0, 0), (0, 1, 0))


# ---------- the model being built ----------
@dataclass
class Item:
    part: str
    motion: str
    shape: cq.Workplane | cq.Shape
    material: str
    loc: cq.Location | None
    smooth: bool = False
    coarse: bool = False


@dataclass
class Part:
    id: str
    name: str
    explode: tuple[float, float, float] = (0, 0, 0)
    stage: int = 0
    layer: str = "internal"
    minor: bool = False  # repeated part (piston 2..8): selectable, but no label in the overview


@dataclass
class Model:
    id: str
    title: str
    parts: list[Part] = field(default_factory=list)
    items: list[Item] = field(default_factory=list)
    motions: dict[str, dict] = field(default_factory=dict)
    extra: dict = field(default_factory=dict)
    tol_scale: float = 1.0  # small objects (a watch) need a finer tessellation

    def part(self, id: str, name: str, explode=(0, 0, 0), stage=0, layer="internal", minor=False) -> str:
        assert not any(p.id == id for p in self.parts), id
        self.parts.append(Part(id, name, tuple(float(v) for v in explode), stage, layer, minor))
        return id

    def add(self, part: str, shape, material: str, loc_: cq.Location | None = None, motion: str = "m", smooth=False, coarse=False):
        """coarse: tessellated with a looser tolerance (swept springs, cables: smooth enough, far fewer triangles)."""
        assert any(p.id == part for p in self.parts), part
        self.items.append(Item(part, motion, shape, material, loc_, smooth, coarse))

    def motion(self, part: str, motion: str, **info):
        """Describes a motion node (pivot, axis...) so the viewer's mechanism can drive it."""
        self.motions[f"{part}~{motion}"] = info

    def export(self, out_glb: str, out_json: str, tol: float, ang: float):
        fine, coarse = cq.Assembly(name=self.id), cq.Assembly(name=self.id)
        names = {}
        for k, it in enumerate(self.items):
            nm = f"{it.part}|{it.motion}|{k}"
            names[nm] = {"material": it.material, "smooth": it.smooth}
            (coarse if it.coarse else fine).add(it.shape, name=nm, loc=it.loc or cq.Location())
        fine.export(out_glb, tolerance=tol, angularTolerance=ang)
        if coarse.children:
            coarse.export(out_glb.replace(".raw.glb", ".raw2.glb"), tolerance=tol * 6, angularTolerance=min(ang * 2.5, 0.6))
        meta = {
            "id": self.id, "title": self.title,
            "parts": [p.__dict__ for p in self.parts],
            "items": names, "motions": self.motions, "extra": self.extra,
        }
        with open(out_json, "w") as f:
            json.dump(meta, f, indent=1)


def main(build, model_id: str):
    """python3 tools/cad/<model>.py <out_dir> [lite]"""
    out = sys.argv[1] if len(sys.argv) > 1 else "/tmp/cad/out"
    lite = len(sys.argv) > 2 and sys.argv[2] == "lite"
    import os
    import time
    os.makedirs(out, exist_ok=True)
    t = time.time()
    m = build()
    suffix = ".lite" if lite else ""
    tol, ang = (0.4, 0.45) if lite else (0.1, 0.2)
    tol *= m.tol_scale
    m.export(f"{out}/{model_id}{suffix}.raw.glb", f"{out}/{model_id}.parts.json", tol, ang)
    print(f"{model_id}{suffix}: {len(m.parts)} parts, {len(m.items)} items, {time.time() - t:.1f}s")
