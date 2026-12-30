"""
Turbofan CFM International CFM56-7B — engineering reconstruction from documented architecture.

Documented (sources in the NOMAD catalog): two shafts (N1 low pressure, N2 high pressure), 61 in (1549 mm) fan,
wide-chord solid titanium fan blades (24 in the CFM56-7B training manual, about 0.52 m long), 3-stage booster (LPC),
9-stage HPC, annular combustor, 1-stage HPT, 4-stage LPT, bypass ratio 5.1-5.5, length 98.7 in (2507 mm).
Reconstructed: blade and vane counts of the core stages (representative), aerofoil shapes, casings, nacelle lines
(the nacelle belongs to the aircraft installation), the exact radii of the core flow path.

Frame: X = engine axis, air enters at +X (fan face near x = 0) and leaves towards -X; Z up.
"""
import math
import sys

sys.path.insert(0, __file__.rsplit("/", 1)[0])
from lib import *  # noqa: E402,F403

R_FAN = 1549.0 / 2
HUB_FAN = 245.0


def cyl(x, r, th):
    t = math.radians(th)
    return cq.Vector(x, r * math.cos(t), r * math.sin(t))


def section(r, x_mid, chord, stagger, thick, camber=0.06, n=8):
    """An aerofoil section (cambered, rounded nose, thin but blunt tail) wrapped on the cylinder of radius r."""
    g = math.radians(stagger)
    up, lo = [], []
    for i in range(n + 1):
        s_ = 0.5 - 0.5 * math.cos(math.pi * i / n)              # points packed at nose and tail
        yc = camber * chord * 4 * s_ * (1 - s_)
        t = thick * (1.3 * math.sqrt(s_) * (1 - s_) + 0.06)
        up.append((s_, yc + t / 2)); lo.append((s_, yc - t / 2))
    pts = []
    for s_, c in up + list(reversed(lo)):
        a_ = (s_ - 0.5) * chord
        ax = x_mid - (a_ * math.cos(g) - c * math.sin(g))
        ci = a_ * math.sin(g) + c * math.cos(g)
        pts.append(cq.Vector(ax, r, ci))  # planar section (a tangent plane): valid caps for the loft
    return cq.Wire.makePolygon(pts, close=True)


def aero_blade(r0, r1, x_mid, chord0, chord1, stag0, stag1, thick0, thick1, n=5, camber=0.06, lean=0.0):
    wires = []
    for i in range(n):
        f = i / (n - 1)
        r = r0 + (r1 - r0) * f
        wires.append(section(r, x_mid + lean * f, chord0 + (chord1 - chord0) * f, stag0 + (stag1 - stag0) * f, thick0 + (thick1 - thick0) * f, camber))
    return cq.Solid.makeLoft(wires, ruled=False)


def plate_section(r, x_mid, chord, stagger, thick):
    """A thin flat aerofoil plate (4 corners) wrapped on the cylinder of radius r: light enough for 2,000 core blades."""
    g = math.radians(stagger)
    pts = []
    for a, c in ((-chord / 2, -thick / 2), (chord / 2, -thick / 2 * 0.4), (chord / 2, thick / 2 * 0.4), (-chord / 2, thick / 2)):
        ax = x_mid - (a * math.cos(g) - c * math.sin(g))
        ci = a * math.sin(g) + c * math.cos(g)
        pts.append(cq.Vector(ax, r, ci))
    return cq.Wire.makePolygon(pts, close=True)


def plate_blade(r0, r1, x_mid, chord0, chord1, stag0, stag1, thick0, thick1, n=3, camber=0.0, lean=0.0):
    """Twisted core blade or vane: stagger changes from root to tip (the twist that matches the blade speed)."""
    wires = []
    for i in range(n):
        f = i / (n - 1)
        wires.append(plate_section(r0 + (r1 - r0) * f, x_mid + lean * f, chord0 + (chord1 - chord0) * f, stag0 + (stag1 - stag0) * f, thick0 + (thick1 - thick0) * f))
    return cq.Solid.makeLoft(wires, ruled=False)


def rot(th):
    return loc((0, 0, 0), (1, 0, 0), th)


def revolve(profile):
    return cq.Workplane("XY").polyline(profile).close().revolve(360, (0, 0, 0), (1, 0, 0))


# core flow path (x, hub radius, tip radius) of the stages, reconstructed so the 3+9+1+4 stages fit the documented length
BOOSTER = [(-300, 300, 420), (-360, 305, 410), (-420, 310, 400)]
HPC = [(-560 - 52 * i, 232 + 7 * i, 322 - 2.6 * i) for i in range(9)]
HPT = (-1290, 300, 368)
LPT = [(-1400 - 95 * i, 330 + 6 * i, 430 + 32 * i) for i in range(4)]


def build():
    m = Model("turbofan", "Turbofan CFM International CFM56-7B")
    P = m.part
    P("nacele", "Nacele e carcaça do fan", (0, 0, 1250), 0, "exterior")
    P("carenagem_nucleo", "Carenagem do núcleo", (0, -1100, 0), 1, "exterior")
    P("caixa_acessorios", "Caixa de acessórios", (0, 0, -700), 1, "exterior")
    P("spinner", "Spinner (cone de entrada)", (900, 0, 0), 2)
    P("fan", "Fan: disco e 24 pás", (620, 0, 0), 2)
    P("cone_escape", "Cone e bocal de escape", (-900, 0, 0), 2)
    P("ogv", "Palhetas-guia de saída (OGV)", (360, 0, 0), 3)
    P("compressor_baixa", "Compressor de baixa (booster, 3 estágios)", (220, 0, 0), 3)
    P("turbina_baixa", "Turbina de baixa (4 estágios)", (-560, 0, 0), 3)
    P("turbina_alta", "Turbina de alta (1 estágio)", (-300, 0, 0), 4)
    P("eixo_baixa", "Eixo de baixa (N1)", (0, 0, -820), 4)
    P("eixo_alta", "Eixo de alta (N2)", (0, 0, -560), 4)
    P("camara_combustao", "Câmara de combustão anular", (-120, 0, 0), 5)
    P("compressor_alta", "Compressor de alta (9 estágios)", (0, 0, 0), 6)

    # ---------- fan ----------
    fb = aero_blade(HUB_FAN - 16, R_FAN - 4, -20, 230, 300, 18, 62, 22, 5, n=7, camber=0.05, lean=40)
    for k in range(24):
        m.add("fan", fb, "titanium", rot(360 / 24 * k), motion="n1", smooth=True)
    disk = revolve([(140, 0), (140, 120), (60, HUB_FAN), (-170, HUB_FAN), (-200, 200), (-200, 0)])
    m.add("fan", disk, "titanium", motion="n1")
    m.motion("fan", "n1", kind="rotate", drive="n1", axis=[1, 0, 0], point=[0, 0, 0], ratio=1)
    prof = [(470, 0)] + [(470 - 330 * t, HUB_FAN * (math.sin(t * math.pi / 2) if t < 0.12 else 0.17 + 0.83 * (t - 0.12) / 0.88) * (1 if t >= 0.12 else 1.42)) for t in [i / 24 for i in range(1, 25)]] + [(140, 0)]
    m.add("spinner", revolve(prof), "paint_white", motion="n1", smooth=True)
    m.motion("spinner", "n1", kind="rotate", drive="n1", axis=[1, 0, 0], point=[0, 0, 0], ratio=1)

    # ---------- nacelle with the fan case (installation lines) ----------
    lip = [(700, 860), (690, 900), (640, 935), (500, 955), (100, 965), (-500, 955), (-900, 930), (-1150, 880), (-1180, 860),
           (-1150, 852), (-900, 840), (-500, 812), (-300, 800), (100, 798), (420, 815), (600, 830), (680, 840)]
    nac = revolve(lip)
    m.add("nacele", nac, "paint_white", smooth=True)
    case = revolve([(300, R_FAN + 6), (300, R_FAN + 30), (-420, R_FAN + 30), (-420, R_FAN + 6)])
    m.add("nacele", case, "aluminum_dark")
    for k in range(36):  # fan case flange bolts
        m.add("nacele", hex_bolt(16, 10).val().moved(chain(rot(10 * k), loc((-420, R_FAN + 18, 0)), loc((0, 0, 0), (0, 1, 0), 90))), "steel_dark")

    # ---------- outlet guide vanes (bypass) and the splitter ----------
    ogv = plate_blade(470, R_FAN + 8, -380, 120, 140, -8, -14, 10, 6, n=4, camber=0.08)
    for k in range(60):
        m.add("ogv", ogv, "aluminum_cast", rot(6 * k), smooth=True)
    split = revolve([(-210, 425), (-230, 445), (-470, 470), (-470, 452), (-240, 432)])
    m.add("ogv", split, "titanium")

    # ---------- booster (LPC) ----------
    for i, (x, rh, rt) in enumerate(BOOSTER):
        rb = plate_blade(rh - 2, rt, x, 46, 40, 35, 50, 6, 3, n=3)
        for k in range(48 + 8 * i):
            m.add("compressor_baixa", rb, "titanium", rot(360 / (48 + 8 * i) * k), motion="n1")
        sv = plate_blade(rh, rt + 2, x - 30, 36, 32, -30, -40, 5, 3, n=3)
        for k in range(56 + 8 * i):
            m.add("compressor_baixa", sv, "steel_machined", rot(360 / (56 + 8 * i) * k + 2), motion="fixo")
    drum = revolve([(-270, 0), (-270, 298), (-450, 308), (-450, 240), (-300, 230), (-300, 0)])
    m.add("compressor_baixa", drum, "titanium", motion="n1")
    m.motion("compressor_baixa", "n1", kind="rotate", drive="n1", axis=[1, 0, 0], point=[0, 0, 0], ratio=1)
    bcase = revolve([(-260, 425), (-470, 410), (-470, 418), (-260, 433)])
    m.add("compressor_baixa", bcase, "aluminum_cast", motion="fixo")

    # ---------- HPC (9 stages) ----------
    for i, (x, rh, rt) in enumerate(HPC):
        n_r, n_s = 38 + 5 * i, 44 + 5 * i
        rb = plate_blade(rh - 2, rt, x, 34 - 1.5 * i, 28 - 1.2 * i, 38, 52, 4.5, 2.2, n=3)
        for k in range(n_r):
            m.add("compressor_alta", rb, "titanium" if i < 3 else "inconel", rot(360 / n_r * k), motion="n2")
        sv = plate_blade(rh, rt + 2, x - 26, 26 - i, 22 - i, -32, -42, 3.5, 2, n=3)
        for k in range(n_s):
            m.add("compressor_alta", sv, "steel_machined", rot(360 / n_s * k + 1.5), motion="fixo")
    spool = revolve([(HPC[0][0] + 20, 0), (HPC[0][0] + 20, HPC[0][1]), (HPC[-1][0] - 20, HPC[-1][1]), (HPC[-1][0] - 20, 150), (HPC[0][0] + 20, 150)])
    m.add("compressor_alta", spool, "titanium", motion="n2")
    m.motion("compressor_alta", "n2", kind="rotate", drive="n1", axis=[1, 0, 0], point=[0, 0, 0], ratio=2.8)
    hcase = revolve([(HPC[0][0] + 30, HPC[0][2] + 4), (HPC[-1][0] - 30, HPC[-1][2] + 4), (HPC[-1][0] - 30, HPC[-1][2] + 14), (HPC[0][0] + 30, HPC[0][2] + 14)])
    m.add("compressor_alta", hcase, "steel_machined", motion="fixo")

    # ---------- combustor ----------
    x0, x1 = -1030, -1240
    outer = revolve([(x0, 352), (x0 - 30, 372), (x1, 372), (x1, 366), (x0 - 30, 366), (x0, 346)])
    inner = revolve([(x0, 288), (x0 - 30, 272), (x1, 284), (x1, 290), (x0 - 30, 278), (x0, 294)])
    dome = revolve([(x0 + 8, 288), (x0 + 8, 352), (x0, 352), (x0, 288)])
    comb = outer.union(inner).union(dome)
    for k in range(48):  # dilution holes in the outer liner
        th = 7.5 * k
        comb = comb.cut(cq.Workplane("XY").circle(7).extrude(40).val().moved(chain(rot(th), loc((-1130, 355, 0)), loc((0, 0, 0), (1, 0, 0), -90))))
    m.add("camara_combustao", comb, "inconel")
    nozzle = cq.Workplane("XY").circle(9).extrude(80).union(cq.Workplane("XY").circle(16).extrude(10).translate((0, 0, 80)))
    nozzle = nozzle.union(cq.Workplane("XY").box(40, 26, 14).translate((0, 0, 95)))
    for k in range(20):
        m.add("camara_combustao", nozzle, "steel_machined", chain(rot(18 * k), loc((x0 + 10, 320, 0)), loc((0, 0, 0), (0, 1, 0), -90)))
    ccase = revolve([(-1000, 400), (-1270, 405), (-1270, 418), (-1000, 413)])
    m.add("camara_combustao", ccase, "steel_machined")

    # ---------- HPT ----------
    x, rh, rt = HPT
    ngv = plate_blade(rh, rt + 4, x + 32, 40, 36, -50, -55, 8, 5, n=3, camber=0.12)
    for k in range(42):
        m.add("turbina_alta", ngv, "inconel", rot(360 / 42 * k), motion="fixo")
    hb = plate_blade(rh - 2, rt, x, 34, 30, 55, 62, 7, 3, n=3, camber=0.14)
    for k in range(80):
        m.add("turbina_alta", hb, "inconel", rot(4.5 * k), motion="n2")
    hdisk = revolve([(x + 20, rh), (x - 20, rh), (x - 30, 180), (x - 30, 120), (x + 30, 120), (x + 30, 180)])
    m.add("turbina_alta", hdisk, "inconel", motion="n2")
    m.motion("turbina_alta", "n2", kind="rotate", drive="n1", axis=[1, 0, 0], point=[0, 0, 0], ratio=2.8)

    # ---------- LPT ----------
    for i, (x, rh, rt) in enumerate(LPT):
        nv = plate_blade(rh, rt + 3, x + 40, 46, 52, -45, -50, 7, 4, n=3, camber=0.12)
        for k in range(56 + 6 * i):
            m.add("turbina_baixa", nv, "inconel", rot(360 / (56 + 6 * i) * k), motion="fixo")
        lb = plate_blade(rh - 2, rt, x, 40, 46, 50, 60, 6, 2.5, n=3, camber=0.12)
        for k in range(64 + 8 * i):
            m.add("turbina_baixa", lb, "inconel", rot(360 / (64 + 8 * i) * k), motion="n1")
    ldrum = revolve([(LPT[0][0] + 20, LPT[0][1]), (LPT[-1][0] - 20, LPT[-1][1]), (LPT[-1][0] - 20, 200), (LPT[0][0] + 20, 200)])
    m.add("turbina_baixa", ldrum, "inconel", motion="n1")
    m.motion("turbina_baixa", "n1", kind="rotate", drive="n1", axis=[1, 0, 0], point=[0, 0, 0], ratio=1)
    lcase = revolve([(LPT[0][0] + 70, LPT[0][2] + 6), (LPT[-1][0] - 50, LPT[-1][2] + 6), (LPT[-1][0] - 50, LPT[-1][2] + 18), (LPT[0][0] + 70, LPT[0][2] + 18)])
    m.add("turbina_baixa", lcase, "inconel", motion="fixo")

    # ---------- shafts ----------
    m.add("eixo_baixa", revolve([(150, 0), (150, 60), (-1820, 60), (-1820, 0)]), "steel_machined", motion="n1")
    m.add("eixo_baixa", revolve([(-1780, 0), (-1780, 205), (-1800, 205), (-1800, 0)]), "steel_machined", motion="n1")
    m.motion("eixo_baixa", "n1", kind="rotate", drive="n1", axis=[1, 0, 0], point=[0, 0, 0], ratio=1)
    m.add("eixo_alta", revolve([(-500, 80), (-500, 110), (-1320, 110), (-1320, 80)]), "steel_machined", motion="n2")
    m.motion("eixo_alta", "n2", kind="rotate", drive="n1", axis=[1, 0, 0], point=[0, 0, 0], ratio=2.8)

    # ---------- exhaust: nozzle and plug ----------
    plug = [(-1780, 0), (-1780, 315)] + [(-1780 - 620 * t, 315 * (1 - t) ** 1.25) for t in [i / 16 for i in range(1, 17)]]
    m.add("cone_escape", revolve(plug), "inconel", smooth=True)
    noz = revolve([(-1760, 560), (-2050, 470), (-2050, 482), (-1760, 574)])
    m.add("cone_escape", noz, "inconel", smooth=True)

    # ---------- core cowl (the inner wall of the bypass duct, around the core) ----------
    cowl = [(-470, 470), (-700, 520), (-1000, 560), (-1300, 585), (-1600, 590), (-1760, 574), (-1760, 586), (-1600, 602),
            (-1300, 597), (-1000, 572), (-700, 532), (-470, 482)]
    m.add("carenagem_nucleo", revolve(cowl), "paint_white", smooth=True)
    gb = cq.Workplane("XY").box(460, 170, 110).edges("|X").fillet(30)   # accessory gearbox under the fan case
    for k, dx in enumerate((-160, -60, 50, 150)):  # accessory pads (starter, generator, pumps)
        gb = gb.union(cq.Workplane("XZ").circle(34 - 4 * k).extrude(40).translate((dx, -85, -10)))
    m.add("caixa_acessorios", gb.val().moved(loc((-140, 0, -(R_FAN + 30 + 70)))), "aluminum_dark")

    m.extra = {"drivers": {"n1": {"label": "rotor de baixa (N1)", "rpm": 18}},
               "dimensions": {"fan_diameter": 1549, "length": 2507, "stages": "1 fan + 3 LPC + 9 HPC + 1 HPT + 4 LPT"}}
    return m


if __name__ == "__main__":
    main(build, "turbofan")
