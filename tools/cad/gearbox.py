"""
Câmbio manual de 5 marchas TREMEC (BorgWarner) T-5 World Class — engineering reconstruction.

Documented (sources in the NOMAD catalog): five forward speeds with overdrive and reverse, ratios of TREMEC part
1352-000-208: 3.35 / 1.99 / 1.33 / 1.00 / 0.68, reverse 3.15; input shaft, countershaft (cluster) and mainshaft;
synchronized forward gears with bronze/brass blocker rings; World Class: tapered roller bearings on input and
output shafts; ribbed aluminum case; about 75 lb.
Reconstructed: tooth counts, modules and helix angles are CALCULATED to reproduce the documented ratios on one
center distance (21/31 drive; 34/15, 31/23, 27/30, 17/37, reverse 32/15 via a 22-tooth idler); case shape, forks.

Frame: X = mainshaft axis (engine side at -X, output at +X), countershaft below (Z = -68), Z up.
"""
import math
import sys

sys.path.insert(0, __file__.rsplit("/", 1)[0])
from lib import *  # noqa: E402,F403

A = 68.0  # center distance mainshaft ↔ countershaft (reconstructed)
NI, NC = 21, 31
PAIRS = {  # name: (mainshaft teeth, countershaft teeth, normal module, x start, width)
    "entrada": (NI, NC, 2.25, -130, 22),
    "3": (27, 30, 2.0, -70, 20),
    "2": (31, 23, 2.25, -40, 22),
    "1": (34, 15, 2.5, 15, 22),
    "5": (17, 37, 2.25, 88, 18),
}
RATIO = {g: (NC / NI) * (PAIRS[g][0] / PAIRS[g][1]) for g in ("1", "2", "3", "5")}
RATIO["4"] = 1.0
G_R, C_R, I_R, M_R = 32, 15, 22, 2.5
RATIO["R"] = -(NC / NI) * (G_R / C_R)
IDLER = (0.0, 0.0)


def helix_of(z1, z2, mn):
    mt = 2 * A / (z1 + z2)
    return mt, math.degrees(math.acos(mn / mt))


def idler_pos():
    rc, rg, ri = M_R * C_R / 2, M_R * G_R / 2, M_R * I_R / 2
    d1, d2 = rc + ri, rg + ri
    z = ((d1 ** 2 - d2 ** 2) - A ** 2) / (2 * A)  # from (z+A)^2 - z^2 = d1^2 - d2^2
    y = math.sqrt(max(d2 ** 2 - z ** 2, 0))
    return y, z


def on_main(x):
    """Frame of a gear on the mainshaft: its local Z along +X, local +X towards the countershaft (-Z)."""
    return frame((x, 0, 0), (1, 0, 0), (0, 0, -1))


def on_counter(x, z_teeth):
    """Countershaft gear frame, turned half a tooth so a gap faces the mainshaft tooth."""
    return frame((x, 0, -A), (1, 0, 0), (0, 0, 1)) * loc((0, 0, 0), (0, 0, 1), 180.0 / z_teeth)


def dog_ring(r_out, r_in, width, teeth=24):
    """The clutch teeth beside a gear that the synchronizer sleeve slides onto."""
    ring_ = cq.Workplane("XY").circle(r_in + 4).circle(r_in).extrude(width)
    for k in range(teeth):
        ring_ = ring_.union(cq.Workplane("XY").rect(2.4, 4).extrude(width).translate((0, r_in + 5.5, 0)).rotate((0, 0, 0), (0, 0, 1), 360 / teeth * k))
    cone = cq.Workplane("XZ").polyline([(r_in - 1, 0), (r_in + 1.5, 0), (r_in - 1.5, -6), (r_in - 3, -6)]).close().revolve(360, (0, 0, 0), (0, 1, 0))
    return ring_, cone


def synchro(r_hub, width=20):
    hub = cq.Workplane("XY").circle(r_hub).circle(14).extrude(width)
    for k in range(3):  # slots for the struts
        hub = hub.cut(cq.Workplane("XY").rect(8, 10).extrude(width).translate((0, r_hub - 4, 0)).rotate((0, 0, 0), (0, 0, 1), 120 * k))
    sleeve = cq.Workplane("XY").circle(r_hub + 11).circle(r_hub + 0.3).extrude(width)
    sleeve = sleeve.cut(cq.Workplane("XY").circle(r_hub + 12).circle(r_hub + 7).extrude(7).translate((0, 0, width / 2 - 3.5)))  # fork groove
    sleeve = chamfer(sleeve, "%CIRCLE", 0.8)
    blocker = cq.Workplane("XY").circle(r_hub + 3).circle(r_hub - 4).extrude(5)
    for k in range(24):
        blocker = blocker.union(cq.Workplane("XY").rect(2.2, 3).extrude(5).translate((0, r_hub + 4, 0)).rotate((0, 0, 0), (0, 0, 1), 15 * k))
    return hub, sleeve, blocker


def tapered_bearing(r_in, r_out, width):
    cone_ = cq.Workplane("XZ").polyline([(r_in, 0), (r_in + 4, 0), (r_in + 6, width), (r_in, width)]).close().revolve(360, (0, 0, 0), (0, 1, 0))
    cup = cq.Workplane("XZ").polyline([(r_out - 5, 0), (r_out, 0), (r_out, width), (r_out - 3, width)]).close().revolve(360, (0, 0, 0), (0, 1, 0))
    rollers = None
    rm = (r_in + r_out) / 2 + 0.5
    for k in range(16):
        rl = cq.Solid.makeCone(3.0, 2.4, width * 0.8, cq.Vector(0, rm, width * 0.1), cq.Vector(0, -0.12, 1))
        rl = rl.moved(loc((0, 0, 0), (0, 0, 1), 360 / 16 * k))
        rollers = rl if rollers is None else rollers.fuse(rl)
    return cone_, cup, rollers


def build():
    m = Model("gearbox", "Câmbio manual TREMEC T-5 (5 marchas)")
    P = m.part
    P("carcaca", "Carcaça de alumínio", (0, 0, 230), 0, "exterior")
    P("tampa_superior", "Tampa superior e alavanca", (0, 0, 420), 0, "exterior")
    P("extensao", "Extensão traseira", (260, 0, 60), 0, "exterior")
    P("garfos", "Garfos e trilhos de engate", (0, 0, 300), 1)
    P("arvore_entrada", "Árvore de entrada (piloto)", (-200, 0, 0), 2)
    P("sincronizador_34", "Sincronizador 3ª-4ª", (-90, 0, 120), 2)
    P("engrenagem_3", "Engrenagem da 3ª", (-60, 0, 170), 3, minor=False)
    P("engrenagem_2", "Engrenagem da 2ª", (-20, 0, 170), 3)
    P("sincronizador_12", "Sincronizador 1ª-2ª", (0, 0, 120), 3)
    P("engrenagem_1", "Engrenagem da 1ª", (30, 0, 170), 3)
    P("engrenagem_re", "Engrenagem e polia de ré", (60, 160, 0), 3)
    P("quinta", "5ª marcha e sincronizador", (180, 0, 120), 2)
    P("arvore_saida", "Árvore secundária (saída)", (160, 0, 0), 4)
    P("arvore_intermediaria", "Árvore intermediária (cluster)", (0, 0, -200), 4)
    P("rolamentos", "Rolamentos de rolos cônicos", (0, -200, 0), 4, minor=True)

    # ---------- the gear pairs (exact ratios by tooth count) ----------
    for g, (zm, zc, mn, x0, w) in PAIRS.items():
        mt, beta = helix_of(zm, zc, mn)
        main_gear = gear(zm, mt, w, bore=30 if g != "entrada" else 0, helix=beta, web=(48, mt * zm - 10, w * 0.55) if zm > 24 else None)
        counter_gear = gear(zc, mt, w, bore=0, helix=-beta)
        if g == "entrada":
            m.add("arvore_entrada", main_gear, "steel_machined", on_main(x0), smooth=True)
        elif g == "5":
            m.add("quinta", main_gear, "steel_machined", on_main(x0), motion="g5", smooth=True)
        else:
            m.add(f"engrenagem_{g}", main_gear, "steel_machined", on_main(x0), smooth=True)
        m.add("arvore_intermediaria", counter_gear, "steel_machined", on_counter(x0, zc), smooth=True)
    # free gears turn with the countershaft (always in mesh); the shaft only turns them into the output via a sleeve
    for g in ("1", "2", "3"):
        m.motion(f"engrenagem_{g}", "m", kind="rotate", drive="entrada", axis=[1, 0, 0], point=[0, 0, 0], ratio=1 / RATIO[g])
    m.motion("quinta", "g5", kind="rotate", drive="entrada", axis=[1, 0, 0], point=[0, 0, 0], ratio=1 / RATIO["5"])
    m.motion("arvore_intermediaria", "m", kind="rotate", drive="entrada", axis=[1, 0, 0], point=[0, 0, -A], ratio=-NI / NC)
    m.motion("arvore_entrada", "m", kind="rotate", drive="entrada", axis=[1, 0, 0], point=[0, 0, 0], ratio=1)

    # dog rings and synchro cones on the gears' sides
    dr, cone = dog_ring(40, 24, 6)
    m.add("arvore_entrada", dr, "steel_machined", on_main(-108))
    m.add("engrenagem_3", dr, "steel_machined", on_main(-76))
    m.add("engrenagem_2", dr, "steel_machined", on_main(-18))
    m.add("engrenagem_1", dr, "steel_machined", on_main(9))
    m.add("quinta", dr, "steel_machined", on_main(106), motion="g5")

    # input shaft (splined front end for the clutch disc) and the pilot
    shaft_in = cq.Workplane("YZ").circle(14).extrude(120).translate((-250, 0, 0))
    for k in range(20):
        shaft_in = shaft_in.union(cq.Workplane("YZ").rect(2.2, 3).extrude(60).translate((-250, 0, 0)).translate((0, 0, 14.5)).rotate((0, 0, 0), (1, 0, 0), 18 * k))
    shaft_in = shaft_in.union(cq.Workplane("YZ").circle(17).extrude(40).translate((-150, 0, 0)))
    m.add("arvore_entrada", shaft_in, "steel_machined")

    # mainshaft (output): from the pilot bearing to the yoke spline
    shaft_out = cq.Workplane("YZ").circle(14.6).extrude(220).translate((-100, 0, 0))
    shaft_out = shaft_out.union(cq.Workplane("YZ").circle(12).extrude(150).translate((120, 0, 0)))
    for k in range(16):
        shaft_out = shaft_out.union(cq.Workplane("YZ").rect(2, 2.6).extrude(70).translate((200, 0, 0)).translate((0, 0, 12.4)).rotate((0, 0, 0), (1, 0, 0), 22.5 * k))
    ratio_out = {"1": 1 / RATIO["1"], "2": 1 / RATIO["2"], "3": 1 / RATIO["3"], "4": 1.0, "5": 1 / RATIO["5"], "R": 1 / RATIO["R"], "neutral": 0.0}
    m.add("arvore_saida", shaft_out, "steel_machined")
    m.motion("arvore_saida", "m", kind="rotate", drive="entrada", axis=[1, 0, 0], point=[0, 0, 0], ratio_by_gear=ratio_out)
    # countershaft body
    m.add("arvore_intermediaria", cq.Workplane("YZ").circle(15).extrude(280).translate((-150, 0, -A)), "steel_machined")

    # ---------- synchronizers: hubs turn with the mainshaft, sleeves slide to the gear ----------
    hub, sleeve, blocker = synchro(30)
    for pid, x0, pos in (("sincronizador_34", -100, {"3": 9.0, "4": -9.0}), ("sincronizador_12", -8, {"2": -9.0, "1": 9.0}), ("quinta", 112, {"5": -9.0})):
        mo = "m" if pid != "quinta" else "sync"
        m.add(pid, hub, "steel_machined", on_main(x0), motion=mo)
        m.add(pid, blocker, "brass", on_main(x0 - 6), motion=mo)
        m.add(pid, blocker, "brass", on_main(x0 + 21), motion=mo)
        m.add(pid, sleeve, "steel_polished", on_main(x0), motion=f"{mo}_luva")
        m.motion(pid, mo, kind="rotate", drive="entrada", axis=[1, 0, 0], point=[0, 0, 0], ratio_by_gear=ratio_out)
        m.motion(pid, f"{mo}_luva", kind="rotate", drive="entrada", axis=[1, 0, 0], point=[0, 0, 0], ratio_by_gear=ratio_out,
                 shift_axis=[1, 0, 0], shift_positions=pos)

    # ---------- reverse: gear on the mainshaft, cluster gear, sliding idler ----------
    rg = gear(G_R, M_R, 15, bore=30)
    m.add("engrenagem_re", rg, "steel_machined", on_main(40), motion="re_principal")
    m.motion("engrenagem_re", "re_principal", kind="rotate", drive="entrada", axis=[1, 0, 0], point=[0, 0, 0], ratio_by_gear=ratio_out)
    m.add("arvore_intermediaria", gear(C_R, M_R, 30, bore=0), "steel_machined", on_counter(35, C_R))
    iy, iz = idler_pos()
    idl = gear(I_R, M_R, 15, bore=16)
    m.add("engrenagem_re", idl, "steel_machined", frame((40, iy, iz), (1, 0, 0), (0, -iy, -iz - A)), motion="intermediaria")
    m.add("engrenagem_re", cq.Workplane("YZ").circle(7.8).extrude(90).translate((20, iy, iz)), "steel_dark", motion="eixo_re")
    m.motion("engrenagem_re", "intermediaria", kind="rotate", drive="entrada", axis=[1, 0, 0], point=[0, iy, iz], ratio=(NI / NC) * C_R / I_R,
             shift_axis=[1, 0, 0], shift_positions={"R": 0.0, "neutral": 17.0, "1": 17.0, "2": 17.0, "3": 17.0, "4": 17.0, "5": 17.0})

    # ---------- shift forks and rails (slide with the sleeves) ----------
    for name, x0, pos in (("34", -90, {"3": 9.0, "4": -9.0}), ("12", 2, {"2": -9.0, "1": 9.0}), ("5", 122, {"5": -9.0})):
        rail_y = {"34": -26, "12": 0, "5": 26}[name]
        fork = cq.Workplane("YZ").circle(43).circle(38.5).extrude(6).translate((-3, 0, 0))
        fork = fork.intersect(cq.Workplane("XY").box(20, 120, 70).translate((0, 0, 25)))
        fork = fork.union(cq.Workplane("XY").box(16, 14, 40).translate((0, rail_y, 58)))
        fork = fork.union(cq.Workplane("YZ").center(rail_y, 78).circle(9).extrude(24).translate((-12, 0, 0)))
        fork = fork.translate((x0, 0, 0))
        m.add("garfos", fork, "steel_dark", motion=f"garfo_{name}")
        m.motion("garfos", f"garfo_{name}", kind="shift", drive="entrada", axis=[1, 0, 0], positions=pos)
        m.add("garfos", cq.Workplane("YZ").center(rail_y, 78).circle(6.4).extrude(300).translate((-150, 0, 0)), "steel_polished")

    # ---------- bearings ----------
    cone_, cup, rollers = tapered_bearing(15, 34, 18)
    for x0, zc in ((-152, 0), (62, 0), (-160, -A), (110, -A)):
        L = frame((x0, 0, zc), (1, 0, 0), (0, 1, 0))
        m.add("rolamentos", cone_, "steel_polished", L)
        m.add("rolamentos", cup, "steel_machined", L)
        m.add("rolamentos", rollers, "steel_polished", L, coarse=True)

    # ---------- case, top cover with the shifter, tail housing ----------
    m.add("carcaca", case(), "aluminum_cast")
    m.add("tampa_superior", top_cover(), "aluminum_cast")
    lever = cq.Workplane("XY").circle(8).extrude(160).translate((0, 0, 0)).union(cq.Workplane("XY").sphere(14).translate((0, 0, 0)))
    m.add("tampa_superior", lever.val().moved(loc((-10, 0, 135))), "steel_dark")
    boot = cq.Workplane("XZ").polyline([(0, 0), (34, 0), (30, 8), (22, 22), (12, 40), (10, 46), (0, 46)]).close().revolve(360, (0, 0, 0), (0, 1, 0))
    m.add("tampa_superior", boot.val().moved(loc((-10, 0, 118))), "rubber")
    m.add("extensao", tail_housing(), "aluminum_cast")

    m.extra = {"drivers": {"entrada": {"label": "árvore de entrada", "rpm": 30}}, "gears": ["1", "2", "3", "4", "5", "R"],
               "ratios": {k: round(v, 4) for k, v in RATIO.items()},
               "teeth": {g: {"principal": v[0], "intermediaria": v[1]} for g, v in PAIRS.items()} | {"R": {"principal": G_R, "intermediaria": C_R, "intermediaria_re": I_R}}}
    return m


def case():
    """Ribbed aluminum main case around the gear train (open top under the cover, front and rear bearing bores)."""
    outer = cq.Workplane("YZ").polyline([(-78, -130), (78, -130), (94, -40), (90, 60), (70, 104), (-70, 104), (-90, 60), (-94, -40)]).close().extrude(300).translate((-160, 0, 0))
    outer = fillet(outer, "|X", 14)
    inner = cq.Workplane("YZ").polyline([(-70, -122), (70, -122), (84, -40), (80, 60), (62, 98), (-62, 98), (-80, 60), (-84, -40)]).close().extrude(276).translate((-148, 0, 0))
    inner = fillet(inner, "|X", 10)
    body = outer.cut(inner)
    body = body.cut(cq.Workplane("XY").box(200, 110, 40).translate((-30, 0, 100)))  # top opening (cover)
    for zc, r in ((0, 36), (-A, 36)):
        body = body.cut(cq.Workplane("YZ").center(0, zc).circle(r).extrude(30).translate((-170, 0, 0)))
        body = body.cut(cq.Workplane("YZ").center(0, zc).circle(r).extrude(30).translate((124, 0, 0)))
    for k in range(9):  # outside ribs
        x = -150 + 35 * k
        for s in (-1, 1):
            body = body.union(cq.Workplane("XY").box(6, 8, 160).translate((x, s * 93, -25)))
    body = body.union(cq.Workplane("YZ").polyline([(-150, -150), (150, -150), (150, 150), (-150, 150)]).close().extrude(14).translate((-174, 0, -20)).intersect(cq.Workplane("YZ").circle(165).extrude(14).translate((-174, 0, -20))))
    body = body.cut(cq.Workplane("YZ").circle(50).extrude(30).translate((-180, 0, 0)))
    for k in range(8):
        a = 360 / 8 * k + 22.5
        body = body.union(hex_bolt(10, 7, flange=True).val().moved(frame((-174, 150 * math.cos(math.radians(a)), 150 * math.sin(math.radians(a)) - 20), (-1, 0, 0), (0, 1, 0))))
    # drain and fill plugs
    body = body.union(hex_bolt(16, 9).val().moved(frame((10, 0, -130), (0, 0, -1), (1, 0, 0))))
    body = body.union(hex_bolt(16, 9).val().moved(frame((-40, 93, -30), (0, 1, 0), (1, 0, 0))))
    return body


def top_cover():
    cov = cq.Workplane("XY").box(214, 124, 12).translate((-30, 0, 110))
    cov = fillet(cov, "|Z", 12)
    tower = cq.Workplane("XY").circle(30).extrude(30).translate((-10, 0, 116))
    cov = cov.union(tower)
    for x in (-125, -75, -25, 25, 65):
        for y in (-54, 54):
            cov = cov.union(hex_bolt(8, 5, flange=True).translate((x, y, 116)))
    return cov


def tail_housing():
    th = cq.Workplane("YZ").circle(60).extrude(30).translate((140, 0, -10))
    th = th.union(cq.Workplane("YZ").circle(46).extrude(70).translate((168, 0, 0)))
    th = th.union(fillet(cq.Workplane("XY").box(16, 160, 130).translate((148, 0, -30)), "|X", 18))
    th = th.union(cq.Workplane("YZ").circle(32).extrude(80).translate((236, 0, 0)))
    th = th.cut(cq.Workplane("YZ").circle(40).extrude(100).translate((138, 0, 0))).cut(cq.Workplane("YZ").circle(22).extrude(120).translate((200, 0, 0)))
    th = th.union(fillet(cq.Workplane("XY").box(30, 34, 30).translate((270, 0, -38)), "|Y", 6))  # mount pad
    for k in range(6):
        a = 60 * k + 30
        th = th.union(hex_bolt(10, 7, flange=True).val().moved(frame((156, 50 * math.cos(math.radians(a)), 50 * math.sin(math.radians(a)) - 10), (1, 0, 0), (0, 1, 0))))
    return th

if __name__ == "__main__":
    main(build, "gearbox")
