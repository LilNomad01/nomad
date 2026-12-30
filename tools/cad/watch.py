"""
Relógio mecânico com movimento ETA 6497-1 (Unitas, corda manual, Lépine) — engineering reconstruction.

Documented (sources in the NOMAD catalog): 16½ lignes = Ø 36.60 mm, movement height 4.50 mm, 17 jewels,
18,000 A/h (2.5 Hz), 46 h power reserve, lift angle 44°, hand-wound, small seconds at 9 o'clock (Lépine),
Etachron regulator; parts: barrel, ratchet wheel, crown wheel, winding stem, center, third, fourth and escape
wheels, pallet fork, balance with hairspring.
Reconstructed: the layout of the wheels and bridges, and the tooth counts (CALCULATED for 18,000 A/h: escape 15
teeth ×7-leaf pinion, fourth 70, third 75, center 80 with 10-leaf pinions, barrel 84 → center 12; the fourth wheel
turns once a minute and the center wheel once an hour); case, dial and hands design.

Frame: dial up (+Z), 12 o'clock towards +Y, crown at 3 o'clock (+X). Movement from z = 0 (dial side) to -4.5.
"""
import math
import sys

sys.path.insert(0, __file__.rsplit("/", 1)[0])
from lib import *  # noqa: E402,F403

R_MOV = 36.6 / 2
# wheel train (calculated for 18,000 A/h); positions in the movement plane (mm)
C = (0.0, 0.0)
F = (-11.5, 0.0)                      # fourth wheel: small seconds at 9 o'clock
m_c, m_t, m_f, m_e, m_b = 0.16, 0.13, 0.12, 0.12, 0.2
Z_C, Z_TP, Z_T, Z_FP, Z_F, Z_EP, Z_E, Z_B, Z_CP = 80, 10, 75, 10, 70, 7, 15, 84, 12


def third_pos():
    d1 = m_c * Z_C / 2 + m_c * Z_TP / 2
    d2 = m_t * Z_T / 2 + m_t * Z_FP / 2
    L = abs(F[0])
    x = (d1 ** 2 - d2 ** 2 + L ** 2) / (2 * L)
    return (-x, -math.sqrt(d1 ** 2 - x ** 2))


T = third_pos()
BAL = (-5.5, -11.5)
_u = ((BAL[0] - F[0]) / math.hypot(BAL[0] - F[0], BAL[1] - F[1]), (BAL[1] - F[1]) / math.hypot(BAL[0] - F[0], BAL[1] - F[1]))
E = (F[0] + 4.62 * _u[0], F[1] + 4.62 * _u[1])          # escapement in line: fourth → escape → pallet → balance
PAL = (E[0] + 3.3 * _u[0], E[1] + 3.3 * _u[1])
BR = (9.6 * 0.5, 9.6 * 0.866)


def wheel(z, m, t, spokes=4, hub_r=None, rim=0.55):
    """A watch wheel: thin toothed disc with spoked crossings (windows between rim and hub)."""
    w = gear(z, m, t, chamfer_teeth=False)
    r_root = m * z / 2 - 1.25 * m
    hub = hub_r or max(0.6, r_root * 0.22)
    if r_root - rim > hub + 0.4:
        for k in range(spokes):
            a0 = 360 / spokes * k
            win = (cq.Workplane("XY").circle(r_root - rim).circle(hub + 0.25).extrude(t + 1).translate((0, 0, -0.5))
                   .intersect(cq.Workplane("XY").polyline([(0, 0), (30 * math.cos(math.radians(a0 + 9)), 30 * math.sin(math.radians(a0 + 9))),
                                                            (30 * math.cos(math.radians(a0 + 360 / spokes - 9)), 30 * math.sin(math.radians(a0 + 360 / spokes - 9)))]).close().extrude(t + 1).translate((0, 0, -0.5))))
            w = w.cut(win)
    return w


def pinion(z, m, h):
    return gear(z, m, h, chamfer_teeth=False)


def arbor(z0, z1, r=0.25):
    return cq.Workplane("XY").circle(r).extrude(z1 - z0).translate((0, 0, z0))


def escape_wheel():
    """Swiss lever escape wheel: 15 club teeth, crossed with 5 spokes."""
    ra, rr = 2.45, 1.85
    pts = []
    for k in range(Z_E):
        a = 2 * math.pi * k / Z_E
        for (r, da) in ((rr, 0), (ra, 0.20), (ra, 0.26), (rr + 0.12, 0.33)):
            pts.append((r * math.cos(a + da), r * math.sin(a + da)))
    w = cq.Workplane("XY").polyline(pts).close().extrude(0.18)
    for k in range(5):
        a0 = 72 * k
        win = (cq.Workplane("XY").circle(1.5).circle(0.45).extrude(1).translate((0, 0, -0.4))
               .intersect(cq.Workplane("XY").polyline([(0, 0), (5 * math.cos(math.radians(a0 + 10)), 5 * math.sin(math.radians(a0 + 10))), (5 * math.cos(math.radians(a0 + 62)), 5 * math.sin(math.radians(a0 + 62)))]).close().extrude(1).translate((0, 0, -0.4))))
        w = w.cut(win)
    return w


def pallet_fork():
    """Lever with two pallet stones (rubies), a fork with horns towards the balance and a guard pin."""
    body = cq.Workplane("XY").polyline([(-2.6, 0.9), (2.6, 0.9), (2.6, 0.5), (0.4, 0.3), (0.35, -4.2), (0.7, -4.6), (0.25, -5.1), (-0.25, -5.1), (-0.7, -4.6), (-0.35, -4.2), (-0.4, 0.3), (-2.6, 0.5)]).close().extrude(0.2)
    body = body.union(cq.Workplane("XY").circle(0.45).extrude(0.2))
    stones = cq.Workplane("XY").rect(0.35, 0.9).extrude(0.25).translate((-2.35, 1.2, -0.02)).union(cq.Workplane("XY").rect(0.35, 0.9).extrude(0.25).translate((2.35, 1.2, -0.02)))
    return body, stones


def balance():
    """Balance wheel with screws on the rim, two arms, the hairspring and the impulse roller."""
    r = 5.0
    rim = cq.Workplane("XY").circle(r).circle(r - 0.55).extrude(0.6)
    rim = rim.union(cq.Workplane("XY").rect(2 * r - 0.4, 0.5).extrude(0.35))
    screws = None
    for k in range(16):
        a = 2 * math.pi * k / 16
        sc = cq.Workplane("YZ").circle(0.28).extrude(0.6).translate((r - 0.1, 0, 0.3)).rotate((0, 0, 0), (0, 0, 1), math.degrees(a))
        screws = sc if screws is None else screws.union(sc)
    # hairspring: an Archimedean spiral of flat ribbon (polyline smoothed by the packer)
    turns, r0, r1 = 11, 0.9, 3.9
    n = turns * 36
    pts_out, pts_in = [], []
    for i in range(n + 1):
        th = 2 * math.pi * turns * i / n
        rr = r0 + (r1 - r0) * i / n
        pts_out.append(((rr + 0.03) * math.cos(th), (rr + 0.03) * math.sin(th)))
        pts_in.append(((rr - 0.03) * math.cos(th), (rr - 0.03) * math.sin(th)))
    spring = cq.Workplane("XY").polyline(pts_out + list(reversed(pts_in))).close().extrude(0.12).translate((0, 0, 0.75))
    roller = cq.Workplane("XY").circle(0.9).extrude(0.25).translate((0, 0, -0.35))
    impulse = cq.Workplane("XY").rect(0.2, 0.3).extrude(0.45).translate((0, 0.75, -0.75))
    staff = arbor(-1.0, 1.6, 0.18)
    return rim, screws, spring, roller.union(staff), impulse


def build():
    m = Model("watch", "Relógio mecânico ETA 6497-1")
    m.tol_scale = 0.12
    P = m.part
    # vertical watchmaker's exploded view: the front parts rise, the movement opens downwards layer by layer
    P("cristal", "Cristal de safira", (0, 0, 40), 0, "exterior")
    P("luneta", "Luneta", (0, 0, 31), 0, "exterior")
    P("ponteiros", "Ponteiros", (0, 0, 21), 1)
    P("mostrador", "Mostrador", (0, 0, 12), 2, "exterior")
    P("caixa", "Caixa de aço e coroa", (0, 0, 0), 9, "exterior")
    P("fundo", "Fundo de safira", (0, 0, -62), 0, "exterior")
    P("ponte_balanco", "Ponte do balanço (Etachron)", (-10, -16, -50), 2)
    P("ponte_tambor", "Ponte do tambor, catraca e roda de coroa", (8, 12, -48), 2)
    P("ponte_rodagem", "Ponte da rodagem", (-4, 2, -42), 2)
    P("balanco", "Balanço e espiral", (-10, -16, -36), 3)
    P("tambor", "Tambor (mola real)", (8, 12, -32), 4)
    P("ancora", "Âncora", (-8, -10, -27), 4)
    P("roda_escape", "Roda de escape", (-8, -4, -22), 5)
    P("rodagem", "Rodas de centro, terceira e quarta", (0, 0, -16), 5)
    P("platina", "Platina", (0, 0, -8), 6)
    P("corda", "Haste e pinhão de corda", (26, 0, -4), 1)

    zl1, zl2, zl3 = -2.1, -2.7, -3.3  # wheel levels under the plate
    # ---------- the wheel train (calculated counts) ----------
    cw = wheel(Z_C, m_c, 0.2, 4).union(pinion(Z_CP, m_b, 0.7).translate((0, 0, 0.2))).union(arbor(-4.3, 0.9, 0.3))
    m.add("rodagem", cw.translate((*C, zl1)), "gold", motion="centro")
    tw = wheel(Z_T, m_t, 0.18, 4).union(pinion(Z_TP, m_c, 0.6).translate((0, 0, 0.18))).union(arbor(-1.6, 1.6, 0.18))
    m.add("rodagem", tw.translate((*T, zl2)), "gold", motion="terceira")
    fw = wheel(Z_F, m_f, 0.18, 4).union(pinion(Z_FP, m_t, 0.6).translate((0, 0, -0.6))).union(arbor(-2.0, 2.9, 0.18))
    m.add("rodagem", fw.translate((*F, zl1)), "gold", motion="quarta")
    m.motion("rodagem", "centro", kind="rotate", drive="tempo", axis=[0, 0, 1], point=[*C, 0], ratio=-1 / 3600)
    m.motion("rodagem", "terceira", kind="rotate", drive="tempo", axis=[0, 0, 1], point=[*T, 0], ratio=(1 / 60) * Z_FP / Z_T)
    m.motion("rodagem", "quarta", kind="rotate", drive="tempo", axis=[0, 0, 1], point=[*F, 0], ratio=-1 / 60)
    ew = escape_wheel().union(pinion(Z_EP, m_f, 0.5).translate((0, 0, 0.18))).union(arbor(-1.4, 1.4, 0.15))
    m.add("roda_escape", ew.translate((*E, zl3)), "steel_polished", motion="m")
    m.motion("roda_escape", "m", kind="step", drive="tempo", axis=[0, 0, 1], point=[*E, 0], teeth=Z_E, hz=2.5, base_rps=1, dir=1)
    fork, stones = pallet_fork()
    ang = math.degrees(math.atan2(BAL[1] - PAL[1], BAL[0] - PAL[0])) + 90
    Lp = loc((*PAL, zl3 + 0.02), (0, 0, 1), ang)
    m.add("ancora", fork.union(arbor(-0.9, 1.1, 0.12)), "steel_polished", Lp)
    m.add("ancora", stones, "ruby", Lp)
    m.motion("ancora", "m", kind="oscillate", drive="tempo", axis=[0, 0, 1], point=[*PAL, 0], amplitude=270, hz=2.5, base_rps=1, snap=8)
    rim, screws, spring, roller, impulse = balance()
    Lb = loc((*BAL, -3.3))
    m.add("balanco", rim, "gold", Lb)
    m.add("balanco", screws, "gold", Lb)
    m.add("balanco", spring, "blued_steel", Lb, smooth=True)
    m.add("balanco", roller, "steel_polished", Lb)
    m.add("balanco", impulse, "ruby", Lb)
    m.motion("balanco", "m", kind="oscillate", drive="tempo", axis=[0, 0, 1], point=[*BAL, 0], amplitude=270, hz=2.5, base_rps=1)
    # barrel with the mainspring inside, and the ratchet wheel on its arbor
    bw = wheel(Z_B, m_b, 0.25, spokes=1, hub_r=6.5).union(cq.Workplane("XY").circle(7.6).circle(7.1).extrude(1.8).translate((0, 0, -1.8)))
    bw = bw.union(cq.Workplane("XY").circle(7.6).extrude(0.2).translate((0, 0, -2.0)))
    turns = 7
    sp = []
    for i in range(turns * 30 + 1):
        th = 2 * math.pi * turns * i / (turns * 30)
        rr = 1.6 + (6.9 - 1.6) * i / (turns * 30)
        sp.append((rr * math.cos(th), rr * math.sin(th)))
    mainspring = cq.Workplane("XY").polyline(sp + [(((math.hypot(x, y) - 0.12) / math.hypot(x, y)) * x, ((math.hypot(x, y) - 0.12) / math.hypot(x, y)) * y) for x, y in reversed(sp)]).close().extrude(1.6).translate((0, 0, -1.85))
    m.add("tambor", bw.translate((*BR, -1.65)), "brass", motion="m")
    m.add("tambor", mainspring.translate((*BR, -1.65)), "blued_steel", motion="mola", smooth=True)
    m.add("tambor", arbor(-5.2, 0.3, 0.5).translate((*BR, 0)), "steel_polished")
    m.motion("tambor", "m", kind="rotate", drive="tempo", axis=[0, 0, 1], point=[*BR, 0], ratio=(1 / 3600) * Z_CP / Z_B)

    # ---------- plate and bridges (rhodium plated) with jewels and blued screws ----------
    plate = cq.Workplane("XY").circle(R_MOV).extrude(1.4).translate((0, 0, -1.4))
    plate = plate.cut(cq.Workplane("XY").circle(6.6).extrude(2).translate((*BAL, -1.6)))   # balance recess
    plate = plate.cut(cq.Workplane("XY").circle(8.0).extrude(1.0).translate((*BR, -1.5)))  # barrel recess
    plate = plate.cut(cq.Workplane("XY").circle(0.5).extrude(3).translate((*C, -2)))
    plate = chamfer(plate, ">Z", 0.15)
    m.add("platina", plate, "rhodium")
    jewel = cq.Workplane("XY").circle(0.55).extrude(0.25).faces(">Z").workplane().circle(0.15).cutBlind(-0.1)
    for p in (C, T, F, E, PAL):
        m.add("platina", jewel.translate((*p, -1.45)), "ruby")
    train_bridge = cq.Workplane("XY").polyline([(2.5, 2.5), (-7, 4.5), (-15.5, 3), (-16, -3), (-12, -8.5), (-6, -6), (2.5, -2.5)]).close().extrude(0.8)
    train_bridge = fillet(train_bridge, "|Z", 1.2)
    train_bridge = chamfer(train_bridge, ">Z", 0.12)
    m.add("ponte_rodagem", train_bridge.translate((0, 0, -4.4)), "rhodium")
    for p in (T, F, E):
        m.add("ponte_rodagem", jewel.translate((*p, -4.65)), "ruby")
    pal_bridge = cq.Workplane("XY").polyline([(PAL[0] - 1.6, PAL[1] + 1.2), (PAL[0] + 1.8, PAL[1] + 0.6), (PAL[0] + 1.2, PAL[1] - 1.6), (PAL[0] - 2.0, PAL[1] - 1.0)]).close().extrude(0.7)
    m.add("ponte_rodagem", fillet(pal_bridge, "|Z", 0.6).translate((0, 0, -4.3)), "rhodium")
    m.add("ponte_rodagem", jewel.translate((*PAL, -4.55)), "ruby")
    barrel_bridge = cq.Workplane("XY").polyline([(-2, 6), (3, 18), (13, 13.5), (16.5, 5), (10, -1), (2, 1.5)]).close().extrude(0.9)
    barrel_bridge = fillet(barrel_bridge, "|Z", 2)
    barrel_bridge = chamfer(barrel_bridge, ">Z", 0.12)
    m.add("ponte_tambor", barrel_bridge.translate((0, 0, -4.4)), "rhodium")
    ratchet = cq.Workplane("XY").polyline([((5.6 if k % 2 == 0 else 5.1) * math.cos(2 * math.pi * k / 120), (5.6 if k % 2 == 0 else 5.1) * math.sin(2 * math.pi * k / 120)) for k in range(120)]).close().extrude(0.6)
    ratchet = ratchet.cut(cq.Workplane("XY").polygon(4, 1.6).extrude(1))
    m.add("ponte_tambor", ratchet.translate((*BR, -5.0)), "steel_polished", motion="catraca")
    crown_wheel = gear(30, 0.22, 0.5, chamfer_teeth=False).cut(cq.Workplane("XY").circle(1.0).extrude(1))
    cw_pos = (BR[0] + 5.6 + 3.3 + 0.3, BR[1] - 3.0)
    m.add("ponte_tambor", crown_wheel.translate((*cw_pos, -4.9)), "steel_polished", motion="roda_coroa")
    click = cq.Workplane("XY").polyline([(0, 0), (2.6, 0.5), (3.0, 1.0), (0.4, 1.0)]).close().extrude(0.4)
    m.add("ponte_tambor", click.translate((BR[0] - 5.0, BR[1] + 4.2, -4.9)), "steel_polished")
    cock = cq.Workplane("XY").polyline([(BAL[0] - 1.6, BAL[1] + 1.6), (BAL[0] + 1.6, BAL[1] + 1.6), (BAL[0] + 3.5, BAL[1] + 7.0), (BAL[0] - 3.5, BAL[1] + 7.0)]).close().extrude(0.8)
    cock = cock.union(cq.Workplane("XY").circle(2.0).extrude(0.8).translate((*BAL, 0)))
    cock = fillet(cock, "|Z", 0.8)
    m.add("ponte_balanco", cock.translate((0, 0, -4.5)), "rhodium")
    m.add("ponte_balanco", jewel.translate((*BAL, -4.75)), "ruby")
    etachron = cq.Workplane("XY").polyline([(0, 0), (6.5, -0.3), (6.5, 0.3)]).close().extrude(0.2).union(cq.Workplane("XY").circle(1.3).circle(0.6).extrude(0.2))
    m.add("ponte_balanco", etachron.rotate((0, 0, 0), (0, 0, 1), 120).translate((*BAL, -4.75)), "steel_polished")
    screw = cq.Workplane("XY").circle(0.75).extrude(0.35)
    screw = fillet(screw, ">Z", 0.25).cut(cq.Workplane("XY").rect(1.8, 0.22).extrude(0.2).translate((0, 0, 0.2)))
    screw_pos = {"ponte_rodagem": [(-14.5, -1.5), (-3, 3.4), (1.6, -1.8)], "ponte_tambor": [(0.5, 3.5), (12.5, 11.5), (14.8, 4.5)], "ponte_balanco": [(BAL[0], BAL[1] + 5.4)]}
    for pid, pts in screw_pos.items():
        for p in pts:
            m.add(pid, screw.rotate((0, 0, 0), (1, 0, 0), 180).translate((*p, -4.4 if pid != "ponte_balanco" else -4.5)), "blued_steel")

    # ---------- winding stem and crown ----------
    stem = cq.Workplane("YZ").circle(0.45).extrude(10).translate((12.5, 0, -2.6))
    pin_w = gear(16, 0.2, 0.9, chamfer_teeth=False).val().moved(frame((14.0, 0, -2.6), (1, 0, 0), (0, 1, 0)))
    m.add("corda", stem.union(cq.Workplane().add(pin_w)), "steel_polished")

    # ---------- dial, hands, case ----------
    dial = cq.Workplane("XY").circle(18.0).extrude(0.4)
    dial = dial.cut(cq.Workplane("XY").circle(5.2).circle(4.7).extrude(0.1).translate((*F, 0.3)))
    dial = dial.cut(cq.Workplane("XY").circle(0.9).extrude(1)).cut(cq.Workplane("XY").circle(0.6).extrude(1).translate((*F, 0)))
    m.add("mostrador", dial.translate((0, 0, 0.3)), "dial_black")
    idx = None
    for k in range(12):
        if k == 9:
            continue  # the small seconds sit at 9 o'clock
        a = math.radians(90 - 30 * k)
        L = 3.2 if k % 3 == 0 else 2.2
        bar = cq.Workplane("XY").rect(0.9 if k % 3 == 0 else 0.7, L).extrude(0.3).edges("|Z").fillet(0.2).rotate((0, 0, 0), (0, 0, 1), -30 * k)
        bar = bar.translate((15.2 * math.cos(a) - 0 * L, 15.2 * math.sin(a), 0.7))
        idx = bar if idx is None else idx.union(bar)
    m.add("mostrador", idx, "rhodium")
    ticks = None
    for k in range(60):
        a = 2 * math.pi * k / 60
        t_ = cq.Workplane("XY").rect(0.08, 0.5 if k % 5 else 0.9).extrude(0.05).translate((0, 4.4 - (0.25 if k % 5 else 0.45), 0)).rotate((0, 0, 0), (0, 0, 1), math.degrees(a))
        ticks = t_ if ticks is None else ticks.union(t_)
    m.add("mostrador", ticks.translate((*F, 0.7)), "paint_white")
    hour = cq.Workplane("XY").polyline([(-0.5, -1.5), (0.5, -1.5), (0.45, 8.5), (0, 9.4), (-0.45, 8.5)]).close().extrude(0.15).union(cq.Workplane("XY").circle(0.9).extrude(0.3))
    minute = cq.Workplane("XY").polyline([(-0.4, -2.2), (0.4, -2.2), (0.3, 14.2), (0, 15.0), (-0.3, 14.2)]).close().extrude(0.15).union(cq.Workplane("XY").circle(0.75).extrude(0.4))
    sec = cq.Workplane("XY").polyline([(-0.12, -1.2), (0.12, -1.2), (0.06, 4.3), (-0.06, 4.3)]).close().extrude(0.1).union(cq.Workplane("XY").circle(0.4).extrude(0.25))
    m.add("ponteiros", hour.rotate((0, 0, 0), (0, 0, 1), -300).translate((0, 0, 1.0)), "rhodium", motion="hora")
    m.add("ponteiros", minute.rotate((0, 0, 0), (0, 0, 1), -60).translate((0, 0, 1.35)), "rhodium", motion="minuto")
    m.add("ponteiros", sec.translate((*F, 1.0)), "rhodium", motion="segundo")
    m.motion("ponteiros", "hora", kind="rotate", drive="tempo", axis=[0, 0, 1], point=[0, 0, 0], ratio=-1 / 43200)
    m.motion("ponteiros", "minuto", kind="rotate", drive="tempo", axis=[0, 0, 1], point=[0, 0, 0], ratio=-1 / 3600)
    m.motion("ponteiros", "segundo", kind="rotate", drive="tempo", axis=[0, 0, 1], point=[*F, 0], ratio=-1 / 60)

    case = cq.Workplane("XY").circle(22.0).circle(18.4).extrude(9.0).translate((0, 0, -6.6))
    case = fillet(case, "%CIRCLE", 0.6)
    for sx in (-1, 1):
        for sy in (-1, 1):
            lug = cq.Workplane("XY").box(4.0, 9.0, 4.6).translate((sx * 10.5, sy * 22.5, -2.6))
            lug = fillet(lug, "|X", 1.2)
            case = case.union(lug)
    case = case.cut(cq.Workplane("YZ").circle(0.8).extrude(6).translate((19, 0, -2.6)))
    crown = cq.Workplane("YZ").circle(3.4).extrude(3.4).translate((22.4, 0, -2.6))
    for k in range(24):
        crown = crown.cut(cq.Workplane("YZ").rect(0.5, 1.2).extrude(3.4).translate((22.4, 0, -2.6)).translate((0, 0, 3.3)).rotate((22.4, 0, -2.6), (23, 0, -2.6), 15 * k))
    crown = crown.union(cq.Workplane("YZ").circle(1.6).extrude(1.0).translate((21.4, 0, -2.6)))
    m.add("caixa", case, "steel_polished")
    m.add("caixa", crown, "steel_polished")
    m.add("caixa", cq.Workplane("XY").circle(18.4).circle(17.0).extrude(5.8).translate((0, 0, -5.5)), "plastic_gray")  # movement holder ring
    bezel = cq.Workplane("XZ").polyline([(18.2, 0), (22.0, 0), (21.6, 1.6), (19.0, 2.4), (18.2, 2.4)]).close().revolve(360, (0, 0, 0), (0, 1, 0))
    m.add("luneta", bezel.translate((0, 0, 2.4)), "steel_polished")
    crystal = cq.Workplane("XZ").polyline([(0, 0), (18.6, 0), (18.6, 1.1), (12, 1.5), (0, 1.7)]).close().revolve(360, (0, 0, 0), (0, 1, 0))
    m.add("cristal", crystal.translate((0, 0, 2.6)), "sapphire")
    back = cq.Workplane("XY").circle(20.5).circle(14.5).extrude(1.6).translate((0, 0, -8.2))
    for k in range(6):
        a = math.radians(60 * k)
        back = back.cut(cq.Workplane("XY").rect(2.2, 1.2).extrude(0.6).translate((19.3 * math.cos(a), 19.3 * math.sin(a), -8.2)).rotate((0, 0, 0), (0, 0, 1), 0))
    m.add("fundo", back, "steel_polished")
    m.add("fundo", cq.Workplane("XY").circle(14.6).extrude(1.2).translate((0, 0, -8.0)), "sapphire")

    m.extra = {"drivers": {"tempo": {"label": "tempo real (s)", "rpm": 60}},
               "train": {"center": Z_C, "third": Z_T, "fourth": Z_F, "escape": Z_E, "pinions": [Z_TP, Z_FP, Z_EP], "barrel": Z_B, "center_pinion": Z_CP},
               "positions": {"center": C, "third": T, "fourth": F, "escape": E, "pallet": PAL, "balance": BAL, "barrel": BR}}
    return m


if __name__ == "__main__":
    main(build, "watch")
