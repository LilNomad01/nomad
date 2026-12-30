"""
V8 small-block GM Vortec 5300 (LM7, 5.3 L) — engineering reconstruction from documented dimensions.

Documented (sources in the NOMAD catalog): 90° V8, bore 96 mm, stroke 92 mm, rod 154.89 mm, bore spacing 4.400 in
(111.76 mm), deck height 9.23 in (234.4 mm), main journal 65 mm, crankpin 53.3 mm, firing order 1-8-7-2-6-5-4-3,
OHV with 2 valves per cylinder, 1.7:1 cast steel rockers, 24x crank reluctor, cast iron block (LM7).
Everything else (castings, ports, rocker geometry, cam position, lobe profiles) is reconstructed to be coherent with
those numbers: it is not GM's CAD and is labelled so in the viewer.

Frame: X = crankshaft axis (front of the engine at -X), Z up, crank centre at the origin.
Left bank (cylinders 1-3-5-7) on -Y, right bank (2-4-6-8) on +Y; the left bank sits 22.5 mm forward.
Kinematics: crank angle a turns every crankpin from +Z towards -Y (clockwise seen from the front).
"""
import math
import sys

sys.path.insert(0, __file__.rsplit("/", 1)[0])
from lib import *  # noqa: E402,F403
from lib import _perp  # noqa: E402

BORE, STROKE, ROD, SPACING, DECK = 96.0, 92.0, 154.9, 111.76, 234.4
R = STROKE / 2
CH = DECK - ROD - R  # piston compression height = 33.5 mm
MAIN_D, PIN_D = 65.0, 53.3
OFFSET = 22.5  # bank stagger = rod big-end width + clearance
S45 = math.sqrt(0.5)
U = {"L": (0, -S45, S45), "R": (0, S45, S45)}  # cylinder axes
VAL = {"L": (0, S45, S45), "R": (0, -S45, S45)}  # in-plane, towards the valley
BANK_DEG = {"L": 45.0, "R": -45.0}
PIN_PHASE = [45.0, 135.0, 315.0, 225.0]  # crankpin angles at a = 0 → cylinder 1 at TDC
FIRING = [1, 8, 7, 2, 6, 5, 4, 3]
ZC = 135.0  # camshaft centre height (reconstructed)
CAM_R0, CAM_LIFT, CAM_DUR = 19.0, 7.6, 250.0  # base circle, lobe lift (mm at the lifter), duration (crank °)
ROCKER = 1.7  # documented 1.7:1 rockers
THROW_X = [(k - 1.5) * SPACING for k in range(4)]
MAIN_X = [(k - 2) * SPACING for k in range(5)]


def cyl_x(k, bank):
    return THROW_X[k] + (-OFFSET / 2 if bank == "L" else OFFSET / 2)


def pin_dir(theta):
    t = math.radians(theta)
    return (0.0, -math.sin(t), math.cos(t))


def add(a, b, k=1.0):
    return tuple(a[i] + k * b[i] for i in range(3))


def bank_loc(bank, x, h, w=0.0):
    """Frame on a bank: origin at (x on the crank axis) + h along the cylinder axis + w towards the valley;
    local Z = cylinder axis, local Y = towards the valley."""
    u, v = U[bank], VAL[bank]
    o = add(add((x, 0, 0), u, h), v, w)
    xd = (1, 0, 0) if bank == "L" else (-1, 0, 0)
    return frame(o, u, xd)


def s_of(phi):
    p = math.radians(phi)
    return R * math.cos(p) + math.sqrt(ROD ** 2 - (R * math.sin(p)) ** 2)


def cylinders():
    out = []
    for k in range(4):
        for bank in ("L", "R"):
            n = 2 * k + 1 if bank == "L" else 2 * k + 2
            out.append({"n": n, "k": k, "bank": bank, "x": cyl_x(k, bank), "phi0": PIN_PHASE[k] - BANK_DEG[bank]})
    return out


def tdc_angle(c):
    """Crank angle (0..360) at which this piston reaches TDC."""
    return (BANK_DEG[c["bank"]] - PIN_PHASE[c["k"]]) % 360


def firing_angle(n):
    """Crank angle (0..720) of compression TDC, from the documented firing order (90° apart)."""
    return FIRING.index(n) * 90.0


def lobe_lift(delta_crank):
    d = (delta_crank + 360) % 720 - 360
    if abs(d) >= CAM_DUR / 2:
        return 0.0
    return CAM_LIFT * (0.5 + 0.5 * math.cos(2 * math.pi * d / CAM_DUR))


def build():
    m = Model("v8", "Motor V8 GM Vortec 5300 (LM7)")
    cyls = cylinders()
    # sanity: the reconstruction reproduces the documented firing order
    for c in cyls:
        assert abs(tdc_angle(c) - firing_angle(c["n"]) % 360) < 1e-6, (c["n"], tdc_angle(c), firing_angle(c["n"]))

    # ---------------- parts (what explodes, in removal order) ----------------
    P = m.part
    P("coletor_admissao", "Coletor de admissão", (0, 0, 330), 0, "exterior")
    P("corpo_borboleta", "Corpo de borboleta", (-230, 0, 300), 0, "exterior")
    P("bobinas", "Bobinas de ignição e cabos", (0, 0, 470), 0, "exterior")
    P("tampa_valvulas_e", "Tampa de válvulas esquerda", add((0, 0, 0), U["L"], 540), 1, "exterior")
    P("tampa_valvulas_d", "Tampa de válvulas direita", add((0, 0, 0), U["R"], 540), 1, "exterior", minor=True)
    P("escape_e", "Coletor de escape esquerdo", (0, -230, -60), 1, "exterior")
    P("escape_d", "Coletor de escape direito", (0, 230, -60), 1, "exterior", minor=True)
    P("tampa_distribuicao", "Tampa da distribuição", (-260, 0, 0), 2, "exterior")
    P("bomba_agua", "Bomba d'água", (-330, 0, 120), 1, "exterior")
    P("balanceiro", "Polia e amortecedor de vibração", (-420, 0, -40), 1, "exterior")
    P("velas", "Velas de ignição", (0, 0, 0), 2, "internal")
    P("carter", "Cárter", (0, 0, -260), 2, "exterior")
    P("volante", "Placa flexível (volante)", (330, 0, 0), 2, "exterior")
    P("balancins_e", "Balancins esquerdos", add((0, 0, 0), U["L"], 450), 2)
    P("balancins_d", "Balancins direitos", add((0, 0, 0), U["R"], 450), 2, minor=True)
    P("varetas_e", "Varetas esquerdas", add((0, 0, 0), U["L"], 480), 3)
    P("varetas_d", "Varetas direitas", add((0, 0, 0), U["R"], 480), 3, minor=True)
    P("cabecote_e", "Cabeçote esquerdo", add((0, 0, 0), U["L"], 270), 3, "exterior")
    P("cabecote_d", "Cabeçote direito", add((0, 0, 0), U["R"], 270), 3, "exterior", minor=True)
    P("valvulas_e", "Válvulas e molas esquerdas", add((0, 0, 0), U["L"], 410), 4)
    P("valvulas_d", "Válvulas e molas direitas", add((0, 0, 0), U["R"], 410), 4, minor=True)
    P("tuchos", "Tuchos de rolete", (0, 0, 250), 4)
    P("corrente", "Engrenagens e corrente de comando", (-200, 0, 60), 4)
    P("comando", "Comando de válvulas", (-560, 0, 240), 5)
    P("capas_mancal", "Capas dos mancais", (0, 0, -170), 5)
    for c in cyls:
        P(f"pistao_{c['n']}", f"Pistão {c['n']}", add((0, 0, 0), U[c["bank"]], 260), 5, minor=c["n"] != 1)
        P(f"biela_{c['n']}", f"Biela {c['n']}", add((0, 0, 0), U[c["bank"]], 150), 5, minor=c["n"] != 1)
    P("virabrequim", "Virabrequim", (0, 0, -330), 6)
    P("bloco", "Bloco do motor", (0, 0, 0), 7, "exterior")

    # ---------------- block ----------------
    m.add("bloco", block(), "iron_cast")
    plug = cq.Workplane("XY").circle(19).extrude(3).faces(">Z").workplane().circle(15).cutBlind(-1.6)
    for bank in ("L", "R"):  # core plugs on the outer faces of the banks
        for k in range(3):
            x = (THROW_X[k] + THROW_X[k + 1]) / 2 + (-OFFSET / 2 if bank == "L" else OFFSET / 2)
            m.add("bloco", plug, "steel_machined", bank_loc(bank, x, 150, -72.5) * loc((0, 0, 0), (1, 0, 0), 90))

    # ---------------- crankshaft ----------------
    m.add("virabrequim", crankshaft(), "iron_cast")
    m.add("virabrequim", reluctor(), "steel_dark", loc((250.5, 0, 0), (0, 1, 0), 90))
    m.motion("virabrequim", "m", kind="rotate", drive="crank", axis=[1, 0, 0], point=[0, 0, 0], ratio=1)

    # ---------------- pistons and rods ----------------
    pis, skirt, pin_, rings = piston()
    rod_body, rod_bolts, rod_shells = conrod()
    for c in cyls:
        u = U[c["bank"]]
        s0 = s_of(c["phi0"])
        pc = add((c["x"], 0, 0), u, s0)
        L_p = frame(pc, u, (1, 0, 0))
        pid, rid = f"pistao_{c['n']}", f"biela_{c['n']}"
        m.add(pid, pis, "aluminum_machined", L_p)
        m.add(pid, skirt, "moly_coating", L_p)
        m.add(pid, pin_, "steel_polished", L_p)
        for r_ in rings:
            m.add(pid, r_, "steel_machined", L_p)
        m.motion(pid, "m", kind="slider_crank", drive="crank", axis=list(u), r=R, l=ROD, phi0=c["phi0"])
        big = add((c["x"], 0, 0), pin_dir(PIN_PHASE[c["k"]]), R)
        d = tuple((pc[i] - big[i]) / ROD for i in range(3))
        L_r = frame(big, d, (1, 0, 0))
        m.add(rid, rod_body, "steel_forged", L_r)
        m.add(rid, rod_bolts, "steel_dark", L_r)
        m.add(rid, rod_shells, "copper", L_r)
        m.motion(rid, "m", kind="conrod", drive="crank", axis=list(u), x=c["x"], r=R, l=ROD, pin0=PIN_PHASE[c["k"]], bank=BANK_DEG[c["bank"]])

    # ---------------- main caps ----------------
    cap, cap_bolt, cross_bolt = main_cap()
    for xm in MAIN_X:
        m.add("capas_mancal", cap, "steel_forged", loc((xm, 0, 0)))
        for y in (-38, -24, 24, 38):
            m.add("capas_mancal", cap_bolt, "steel_dark", loc((xm, y, -46)) * loc((0, 0, 0), (1, 0, 0), 180))
        for sgn in (-1, 1):
            m.add("capas_mancal", cross_bolt, "steel_dark", loc((xm, sgn * 117, -30)) * loc((0, 0, 0), (1, 0, 0), -90 * sgn))

    # ---------------- camshaft and timing drive ----------------
    cam, lobes = camshaft(cyls)
    m.add("comando", cam, "steel_machined", smooth=True)
    m.motion("comando", "m", kind="rotate", drive="crank", axis=[1, 0, 0], point=[0, 0, ZC], ratio=0.5)
    cs, ks, chain_links = timing_drive()
    m.add("corrente", cs, "steel_machined", loc((-262, 0, 0), (0, 1, 0), 90), motion="crank")
    m.motion("corrente", "crank", kind="rotate", drive="crank", axis=[1, 0, 0], point=[0, 0, 0], ratio=1)
    m.add("corrente", ks, "steel_machined", loc((-262, 0, ZC), (0, 1, 0), 90), motion="cam")
    m.motion("corrente", "cam", kind="rotate", drive="crank", axis=[1, 0, 0], point=[0, 0, ZC], ratio=0.5)
    for lk in chain_links:
        m.add("corrente", lk[0], "steel_dark", lk[1], motion="chain")

    # ---------------- valvetrain ----------------
    lifter, tray = lifter_shapes()
    pushrod = pushrod_shape()
    rocker_s, support = rocker_shapes()
    valve_i, valve_e, spring, retainer = valve_shapes()
    head = {b: cylinder_head(b) for b in ("L", "R")}
    for b, side in (("L", "e"), ("R", "d")):
        m.add(f"cabecote_{side}", head[b], "aluminum_cast")
    for c in cyls:
        b, side = c["bank"], ("e" if c["bank"] == "L" else "d")
        comp = firing_angle(c["n"])
        # valves in line along X: exhaust-intake | intake-exhaust (pairs of cylinders), 20 mm either side of the bore
        order = ("E", "I") if c["k"] % 2 == 0 else ("I", "E")
        for j, kind in enumerate(order):
            vx = c["x"] + (-20 if j == 0 else 20)
            peak = comp + (250.0 if kind == "E" else -250.0)  # lobe centre: 110° before/after TDC of the stroke
            mk = f"{c['n']}{kind}"
            # lifter on the cam (its axis passes through the cam axis, parallel to the bore)
            cam_pt = (vx, 0, ZC)
            u = U[b]
            lift_base = add(cam_pt, u, CAM_R0 + 9)
            m.add("tuchos", lifter, "steel_machined", frame(lift_base, u, (1, 0, 0)), motion=mk)
            m.motion("tuchos", mk, kind="follower", drive="crank", axis=list(u), peak=peak, lift=CAM_LIFT, dur=CAM_DUR)
            top = add(lift_base, u, 52)
            rock_push = head_point(b, vx, 135, 30)
            d = tuple(rock_push[i] - top[i] for i in range(3))
            Ln = math.sqrt(sum(t * t for t in d))
            m.add(f"varetas_{side}", pushrod_at(Ln), "steel_machined", frame(top, d, (1, 0, 0)), motion=mk)
            m.motion(f"varetas_{side}", mk, kind="follower", drive="crank", axis=list(u), peak=peak, lift=CAM_LIFT, dur=CAM_DUR)
            pivot = head_point(b, vx, 140, 15.19)
            m.add(f"balancins_{side}", rocker_s, "steel_forged", bank_loc(b, vx, DECK + 140, 15.19), motion=mk)
            m.motion(f"balancins_{side}", mk, kind="rocker", drive="crank", axis=[1, 0, 0] if b == "L" else [-1, 0, 0],
                     point=list(pivot), arm=14.81, peak=peak, lift=CAM_LIFT, dur=CAM_DUR)
            m.add(f"balancins_{side}", support, "aluminum_dark", bank_loc(b, vx, DECK + 100, 15.19), motion="fixo")
            vshape = valve_i if kind == "I" else valve_e
            seat = head_point(b, vx, 6, -10)
            m.add(f"valvulas_{side}", vshape, "steel_machined" if kind == "I" else "inconel", bank_loc(b, vx, DECK + 4, -10), motion=mk)
            m.add(f"valvulas_{side}", retainer, "steel_dark", bank_loc(b, vx, DECK + 118, -10), motion=mk)
            m.motion(f"valvulas_{side}", mk, kind="follower", drive="crank", axis=[-t for t in u], peak=peak, lift=CAM_LIFT * ROCKER, dur=CAM_DUR)
            m.add(f"valvulas_{side}", spring, "steel_dark", bank_loc(b, vx, DECK + 74, -10), motion=f"{mk}s", coarse=True)
            m.motion(f"valvulas_{side}", f"{mk}s", kind="spring", drive="crank", axis=list(u), seat=list(head_point(b, vx, 74, -10)),
                     height=44.0, peak=peak, lift=CAM_LIFT * ROCKER, dur=CAM_DUR)
            _ = seat
    for b in ("L", "R"):  # plastic lifter guide trays, two per bank
        for half in (0, 1):
            x0 = (THROW_X[2 * half] + THROW_X[2 * half + 1]) / 2
            m.add("tuchos", tray, "plastic_black", frame(add((x0 + (-OFFSET / 2 if b == "L" else OFFSET / 2), 0, ZC), U[b], CAM_R0 + 35), U[b], (1, 0, 0)), motion="fixo")

    # ---------------- covers, manifolds, ignition ----------------
    for b, side in (("L", "e"), ("R", "d")):
        m.add(f"tampa_valvulas_{side}", valve_cover(b), "paint_black")
        xs = sorted(c["x"] for c in cyls if c["bank"] == b)
        coil, boot = coil_shapes()
        for x in xs:
            m.add("bobinas", coil, "plastic_black", bank_loc(b, x, DECK + 190, -42))
            m.add("bobinas", boot, "rubber", spark_loc(b, x))
        m.add(f"escape_{side}", exhaust_manifold(b, xs), "iron_cast")
        plug_ = spark_plug()
        for x in xs:
            m.add("velas", plug_[0], "zinc_plated", spark_loc(b, x))
            m.add("velas", plug_[1], "ceramic", spark_loc(b, x))
            m.add("velas", plug_[2], "steel_machined", spark_loc(b, x))
    m.add("bobinas", ignition_wires(cyls), "rubber", coarse=True)
    im, rails = intake_manifold(cyls)
    m.add("coletor_admissao", im, "composite_black")
    m.add("coletor_admissao", rails, "aluminum_dark")
    tb, blade = throttle_body()
    m.add("corpo_borboleta", tb, "aluminum_machined", loc((-262, 0, 400)))
    m.add("corpo_borboleta", blade, "steel_machined", loc((-262, 0, 400)))
    m.add("carter", oil_pan(), "aluminum_cast")
    m.add("carter", cq.Workplane("XY").polygon(6, 19).extrude(8).edges(">Z").chamfer(1), "steel_dark", loc((150, 0, -238)) * loc((0, 0, 0), (1, 0, 0), 180))
    m.add("tampa_distribuicao", timing_cover(), "aluminum_cast")
    wp, wpp = water_pump()
    m.add("bomba_agua", wp, "aluminum_cast")
    m.add("bomba_agua", wpp, "steel_dark", motion="polia")
    m.motion("bomba_agua", "polia", kind="rotate", drive="crank", axis=[1, 0, 0], point=[0, 0, 150], ratio=1.1)
    bal_hub, bal_ring, bal_rubber = balancer()
    for shp, mat in ((bal_hub, "steel_dark"), (bal_ring, "steel_machined"), (bal_rubber, "rubber")):
        m.add("balanceiro", shp, mat)
    m.motion("balanceiro", "m", kind="rotate", drive="crank", axis=[1, 0, 0], point=[0, 0, 0], ratio=1)
    m.add("volante", flexplate(), "steel_dark")
    m.motion("volante", "m", kind="rotate", drive="crank", axis=[1, 0, 0], point=[0, 0, 0], ratio=1)

    m.extra = {
        "drivers": {"crank": {"label": "virabrequim", "rpm": 50}},
        "firing_order": FIRING,
        "dimensions": {"bore": BORE, "stroke": STROKE, "rod": ROD, "spacing": SPACING, "deck": DECK, "compression_height": CH},
    }
    return m


def head_point(bank, x, h_above_deck, w):
    return add(add((x, 0, 0), U[bank], DECK + h_above_deck), VAL[bank], w)


def spark_loc(bank, x):
    # plug on the outer side of the head, pointing down into the chamber at 30°
    o = head_point(bank, x, 46, -96)
    inward = add(tuple(-t for t in U[bank]), VAL[bank], 0.0)
    d = add(tuple(math.sin(math.radians(60)) * t for t in VAL[bank]), tuple(-math.cos(math.radians(60)) * t for t in U[bank]))
    return frame(o, tuple(-t for t in d), (1, 0, 0))


# ======================================================================================
def block():
    # crankcase with a deep skirt (to 76 mm below the crank centre, cross-bolted mains)
    cc = (cq.Workplane("YZ").polyline([(-117, -76), (117, -76), (122, 60), (95, 125), (-95, 125), (-122, 60)]).close()
          .extrude(470).translate((-235, 0, 0)))
    banks = None
    for b in ("L", "R"):
        L = frame(add((-OFFSET / 2 if b == "L" else OFFSET / 2, 0, 0), U[b], 90), U[b], (1, 0, 0))
        bk = cq.Workplane(cq.Plane(origin=(0, 0, 0), xDir=(1, 0, 0), normal=(0, 0, 1))).rect(470, 146).extrude(DECK - 90)
        bk = fillet(bk, "|X", 6)
        bk = bk.val().moved(L)
        banks = bk if banks is None else banks.fuse(bk)
    blk = cc.union(cq.Workplane().add(banks))
    # valley floor with the cam tunnel
    valley = cq.Workplane("YZ").polyline([(-60, 110), (60, 110), (60, 175), (0, 192), (-60, 175)]).close().extrude(470).translate((-235, 0, 0))
    blk = blk.union(valley)
    # the hollow inside: crankcase cavity with five bulkheads left standing
    cav = cq.Workplane("XY").box(458, 212, 170).translate((0, 0, 9))
    for xm in MAIN_X:
        cav = cav.cut(cq.Workplane("XY").box(24, 240, 200).translate((xm, 0, 30)))
    blk = blk.cut(cav)
    blk = blk.cut(cq.Workplane("YZ").circle(MAIN_D / 2 + 3).extrude(520).translate((-260, 0, 0)))  # main bores
    blk = blk.cut(cq.Workplane("XY").box(520, 140, 50).translate((0, 0, -25)))  # main cap seats (caps are their own part)
    blk = blk.cut(cq.Workplane("YZ").center(0, ZC).circle(28.5).extrude(520).translate((-260, 0, 0)))  # cam tunnel
    for c in cylinders():  # bores (liners are separate) and lifter bores
        blk = blk.cut(cq.Workplane("XY").circle(BORE / 2).extrude(DECK).val().moved(frame((c["x"], 0, 0), U[c["bank"]], (1, 0, 0))))
        for j in (-20, 20):
            vx = c["x"] + j
            blk = blk.cut(cq.Workplane("XY").circle(11).extrude(80).val().moved(frame(add((vx, 0, ZC), U[c["bank"]], CAM_R0 + 2), U[c["bank"]], (1, 0, 0))))
    # head bolt bosses on the decks, oil filter pad, engine mount bosses
    for b in ("L", "R"):
        for x in [THROW_X[0] - 70] + [(THROW_X[k] + THROW_X[k + 1]) / 2 for k in range(3)] + [THROW_X[3] + 70]:
            xx = x + (-OFFSET / 2 if b == "L" else OFFSET / 2)
            for w in (-62, 62):
                blk = blk.cut(cq.Workplane("XY").circle(6).extrude(-60).val().moved(bank_loc(b, xx, DECK, w)))
        sy = -1 if b == "L" else 1
        for x in (-150, 0, 150):
            boss = cq.Workplane(cq.Plane(origin=(x, sy * 116, 40), xDir=(1, 0, 0), normal=(0, sy, 0))).rect(60, 46).extrude(14)
            blk = blk.union(fillet(boss, "|Y", 8))
            for dx in (-16, 16):
                blk = blk.cut(cq.Workplane(cq.Plane(origin=(x + dx, sy * 130, 40), xDir=(1, 0, 0), normal=(0, sy, 0))).circle(5).extrude(-20))
    # skirt ribs (structural casting ribs on the outside)
    for x in MAIN_X:
        for sgn in (-1, 1):
            rib = cq.Workplane("XY").box(10, 6, 120).translate((x, sgn * 120, -12))
            blk = blk.union(rib)
    blk = chamfer(blk, ">Z or <Z", 1.0)
    return blk


def crankshaft():
    sh = None
    def fuse(a, b):
        return b if a is None else a.union(b)
    for xm in MAIN_X:  # main journals with fillets at the shoulders
        sh = fuse(sh, cq.Workplane("YZ").circle(MAIN_D / 2).extrude(25).translate((xm - 12.5, 0, 0)))
    for k, xk in enumerate(THROW_X):
        pd = pin_dir(PIN_PHASE[k])
        pc = (0, pd[1] * R, pd[2] * R)
        sh = sh.union(cq.Workplane("YZ").center(pc[1], pc[2]).circle(PIN_D / 2).extrude(47).translate((xk - 23.5, 0, 0)))
        for side in (-1, 1):
            x0 = xk - 23.5 - 19.88 if side < 0 else xk + 23.5
            sh = sh.union(crank_web(pd).translate((x0, 0, 0)))
    # nose (front, through the timing cover to the balancer) and rear flange
    sh = sh.union(cq.Workplane("YZ").circle(26).extrude(-30).translate((MAIN_X[0] - 12.5, 0, 0)))
    sh = sh.union(cq.Workplane("YZ").circle(21).extrude(-60).translate((MAIN_X[0] - 42.5, 0, 0)))
    sh = sh.union(cq.Workplane("YZ").circle(48).extrude(14).translate((MAIN_X[-1] + 12.5, 0, 0)))
    sh = sh.union(cq.Workplane("YZ").circle(41).extrude(10).translate((MAIN_X[-1] + 26.5, 0, 0)))
    for i in range(6):
        a = math.radians(i * 60 + 30)
        sh = sh.cut(cq.Workplane("YZ").center(30 * math.cos(a), 30 * math.sin(a)).circle(5.5).extrude(30).translate((MAIN_X[-1] + 12, 0, 0)))
    sh = sh.cut(cq.Workplane("YZ").circle(9).extrude(-40).translate((MAIN_X[0] - 62.5, 0, 0)))  # nose bolt hole
    # oil drillings: main to pin, visible as holes on the journals
    for k, xk in enumerate(THROW_X):
        pd = pin_dir(PIN_PHASE[k])
        sh = sh.cut(cq.Workplane("XY").circle(3.2).extrude(60).val().moved(frame((xk, pd[1] * (R + 30), pd[2] * (R + 30)), tuple(-t for t in pd), (1, 0, 0))))
    return sh


def crank_web(pd):
    """One crank cheek: a round end around the pin, a counterweight sector opposite it (radius 88 mm)."""
    t = 19.88
    pc = (pd[1] * R, pd[2] * R)
    ang = math.atan2(-pd[2], -pd[1])
    pts = [(0, 0)]
    for i in range(21):
        a = ang - math.radians(62) + math.radians(124) * i / 20
        pts.append((88 * math.cos(a), 88 * math.sin(a)))
    cw = cq.Workplane("YZ").polyline(pts).close().extrude(t)
    cw = fillet(cw, "|X", 6)
    arm = cq.Workplane("YZ").polyline([(pc[0] + 30 * -pd[2], pc[1] + 30 * pd[1]), (pc[0] - 30 * -pd[2], pc[1] - 30 * pd[1]),
                                       (-38 * -pd[2], -38 * pd[1]), (38 * -pd[2], 38 * pd[1])]).close().extrude(t)
    end = cq.Workplane("YZ").center(*pc).circle(31).extrude(t)
    hub = cq.Workplane("YZ").circle(42).extrude(t)
    web = cw.union(arm).union(end).union(hub)
    return chamfer(web, "|X", 0.0001) if False else web


def reluctor():
    """24x reluctor wheel pressed on the crankshaft (crank position sensor target)."""
    w = cq.Workplane("XY").circle(78).circle(40).extrude(6)
    for i in range(24):
        a = 360 / 24 * i
        w = w.cut(cq.Workplane("XY").rect(9, 16).extrude(6).translate((0, 74, 0)).rotate((0, 0, 0), (0, 0, 1), a))
    return w


def piston():
    rr = BORE / 2 - 0.03
    body = cq.Workplane("XY").circle(rr).extrude(CH + 4).translate((0, 0, -4))
    # crown: two valve reliefs
    for j in (-20, 20):
        body = body.cut(cq.Workplane("XY").center(j, -8).circle(24).extrude(1.4).translate((0, 0, CH - 1.4)))
    body = chamfer(body, ">Z", 0.8)
    # ring grooves
    for z0, h in ((CH - 6.5, 1.5), (CH - 11.0, 1.5), (CH - 16.5, 3.0)):
        body = body.cut(ring(rr + 1, rr - 4.2, h).translate((0, 0, z0)))
    body = body.cut(cq.Workplane("XY").circle(rr - 7).extrude(CH - 10).translate((0, 0, -10)))
    # pin bosses
    boss = cq.Workplane("YZ").circle(15).extrude(62).translate((-31, 0, 0))
    body = body.union(boss.intersect(cq.Workplane("XY").circle(rr - 0.5).extrude(80).translate((0, 0, -40))))
    body = body.cut(cq.Workplane("YZ").circle(11.95).extrude(120).translate((-60, 0, 0)))
    # skirt (moly-coated, slipper sides cut away near the pin)
    sk = cq.Workplane("XY").circle(rr).circle(rr - 3.6).extrude(40).translate((0, 0, -44))
    sk = sk.cut(cq.Workplane("XY").box(30, 120, 60).translate((48, 0, -30))).cut(cq.Workplane("XY").box(30, 120, 60).translate((-48, 0, -30)))
    pin_ = cq.Workplane("YZ").circle(11.92).circle(7.5).extrude(60).translate((-30, 0, 0))
    rings = [ring(rr - 0.05, rr - 4.0, h - 0.06).translate((0, 0, z0 + 0.03)) for z0, h in ((CH - 6.5, 1.5), (CH - 11.0, 1.5), (CH - 16.5, 3.0))]
    return body, sk, pin_, rings


def conrod():
    """Powder-forged I-beam rod in its own frame: big end at the origin, small end at +Z (ROD), thickness along X."""
    t = 21.0
    outline = cq.Workplane("YZ").circle(39).extrude(t / 2, both=True)
    small = cq.Workplane("YZ").center(0, ROD).circle(16.5).extrude(t / 2 * 0.95, both=True)
    beam = cq.Workplane("YZ").polyline([(-17, 18), (17, 18), (10.5, ROD - 8), (-10.5, ROD - 8)]).close().extrude(t / 2 * 0.95, both=True)
    rod = outline.union(beam).union(small)
    # bolt bosses on the cap and the I-beam pockets on both faces
    for sy in (-1, 1):
        rod = rod.union(cq.Workplane("XY").center(0, sy * 37).rect(t, 13).extrude(40).translate((0, 0, -26)))
        rod = rod.cut(cq.Workplane("YZ").polyline([(-11, 42), (11, 42), (6.5, ROD - 22), (-6.5, ROD - 22)]).close().extrude(5).translate((sy * (t / 2 * 0.95) - (5 if sy > 0 else 0), 0, 0)))
    rod = rod.cut(cq.Workplane("YZ").circle(PIN_D / 2 + 1.6).extrude(t + 2, both=True))
    rod = rod.cut(cq.Workplane("YZ").center(0, ROD).circle(12.8).extrude(t + 2, both=True))
    rod = rod.cut(cq.Workplane("XY").box(t + 4, 200, 0.6).translate((0, 0, -0.3)))  # cap split line (fracture-split)
    rod = fillet(rod, "|X", 1.2)
    bolts = None
    for sy in (-1, 1):
        b = socket_bolt(9, 9).rotate((0, 0, 0), (1, 0, 0), 180).translate((0, sy * 37, -26))
        bolts = b if bolts is None else bolts.union(b)
    shells = cq.Workplane("YZ").circle(PIN_D / 2 + 1.6).circle(PIN_D / 2 + 0.05).extrude(t / 2 - 0.5, both=True)
    shells = shells.union(cq.Workplane("YZ").center(0, ROD).circle(12.8).circle(11.98).extrude(t / 2 - 1, both=True))
    return rod, bolts, shells


def main_cap():
    cap = cq.Workplane("XY").box(24, 150, 46).translate((0, 0, -23))
    cap = cap.cut(cq.Workplane("YZ").circle(MAIN_D / 2 + 3).extrude(30, both=True))
    cap = cap.union(cq.Workplane("XY").box(24, 18, 34).translate((0, 84, -30))).union(cq.Workplane("XY").box(24, 18, 34).translate((0, -84, -30)))
    cap = fillet(cap, "|X", 3)
    shells = cq.Workplane("YZ").circle(MAIN_D / 2 + 3).circle(MAIN_D / 2 + 0.05).extrude(11, both=True).intersect(cq.Workplane("XY").box(30, 100, 50).translate((0, 0, -25)))
    cap = cap.union(shells)
    bolt = hex_bolt(11, 8, flange=True)
    cross = hex_bolt(9, 7, flange=True)
    return cap, bolt, cross


def camshaft(cyls):
    shaft = cq.Workplane("YZ").circle(16).extrude(500).translate((-250, 0, 0))
    for xm in MAIN_X:
        shaft = shaft.union(cq.Workplane("YZ").circle(27.5).extrude(20).translate((xm - 10, 0, 0)))
    lobes = []
    for c in cyls:
        comp = firing_angle(c["n"])
        order = ("E", "I") if c["k"] % 2 == 0 else ("I", "E")
        for j, kind in enumerate(order):
            vx = c["x"] + (-20 if j == 0 else 20)
            peak = comp + (250.0 if kind == "E" else -250.0)
            # the lobe's tip points along the lifter (bank axis) when the crank is at 'peak'; the cam turns at half speed
            tip = BANK_DEG[c["bank"]] - peak / 2.0
            pts = []
            for i in range(72):
                a = 360.0 * i / 72
                lift = lobe_lift(2 * (a - tip))
                d = pin_dir(a)
                rr = CAM_R0 + lift
                pts.append((d[1] * rr, d[2] * rr))
            lobe = cq.Workplane("YZ").polyline(pts).close().extrude(14).translate((vx - 7, 0, 0))
            shaft = shaft.union(lobe)
            lobes.append(peak)
    shaft = shaft.union(cq.Workplane("YZ").circle(20).extrude(-14).translate((-250, 0, 0)))
    shaft = shaft.translate((0, 0, ZC))
    return shaft, lobes


def timing_drive():
    crank_sp = gear(24, 9.525 / math.pi * 1.0, 12, bore=40)  # 3/8" pitch chain: 24 teeth on the crank, 48 on the cam
    cam_sp = gear(48, 9.525 / math.pi * 1.0, 12, bore=30, web=(70, 120, 6))
    cam_sp = cam_sp.cut(cq.Workplane("XY").circle(16).extrude(20))
    for i in range(3):
        a = math.radians(120 * i)
        cam_sp = cam_sp.union(cq.Workplane("XY").center(22 * math.cos(a), 22 * math.sin(a)).circle(6).extrude(16))
    # chain: link plates around both sprockets (pitch 9.525 mm)
    r1 = 24 * 9.525 / (2 * math.pi)
    r2 = 48 * 9.525 / (2 * math.pi)
    pts = chain_path(r1, r2, ZC)
    plate = cq.Workplane("XY").box(13, 2, 7).edges("|Y").fillet(3.3)
    links = []
    for i, (p, ang) in enumerate(pts):
        for dx in (-4.2, 4.2):
            links.append((plate, loc((-262 + 6 + dx, p[0], p[1])) * loc((0, 0, 0), (1, 0, 0), ang) * loc((0, 0, 0), (0, 0, 1), 90)))
    return crank_sp, cam_sp, links


def chain_path(r1, r2, d, pitch=9.525):
    """Points of a chain around two sprockets (centres 0 and d on Z, both in the YZ plane), and the link angle."""
    beta = math.asin((r2 - r1) / d)
    segs = []
    # left straight, right straight, arcs: sample by length
    # tangent points
    t1a = (-r1 * math.cos(beta), -r1 * math.sin(beta))
    t2a = (-r2 * math.cos(beta), d - r2 * math.sin(beta))
    t1b = (r1 * math.cos(beta), -r1 * math.sin(beta))
    t2b = (r2 * math.cos(beta), d - r2 * math.sin(beta))
    path = []
    def line(a, b, n=20):
        return [(a[0] + (b[0] - a[0]) * i / n, a[1] + (b[1] - a[1]) * i / n) for i in range(n)]
    def arc(c, r, a0, a1, n=40):
        return [(c[0] + r * math.cos(a0 + (a1 - a0) * i / n), c[1] + r * math.sin(a0 + (a1 - a0) * i / n)) for i in range(n)]
    a_low0 = math.atan2(t1b[1], t1b[0]); a_low1 = math.atan2(t1a[1], t1a[0])
    if a_low1 < a_low0:
        a_low1 += 2 * math.pi
    a_low0, a_low1 = a_low0 + 2 * math.pi * 0, a_low1
    path += arc((0, 0), r1, math.atan2(t1a[1], t1a[0]), math.atan2(t1b[1], t1b[0]) + (2 * math.pi if math.atan2(t1b[1], t1b[0]) < math.atan2(t1a[1], t1a[0]) else 0), 30)
    path += line(t1b, t2b)
    a0 = math.atan2(t2b[1] - d, t2b[0]); a1 = math.atan2(t2a[1] - d, t2a[0])
    if a1 < a0:
        a1 += 2 * math.pi
    path += arc((0, d), r2, a0, a1, 60)
    path += line(t2a, t1a)
    # resample at the chain pitch
    out = []
    acc = 0.0
    total = 0.0
    seg = []
    for i in range(len(path)):
        a, b = path[i], path[(i + 1) % len(path)]
        seg.append((a, b, math.hypot(b[0] - a[0], b[1] - a[1])))
        total += seg[-1][2]
    n = int(total // pitch)
    step = total / n
    target = 0.0
    for a, b, l in seg:
        while target <= acc + l and len(out) < n:
            f = (target - acc) / l if l else 0
            p = (a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f)
            out.append((p, math.degrees(math.atan2(b[1] - a[1], b[0] - a[0]))))
            target += step
        acc += l
    _ = segs, beta
    return out


def lifter_shapes():
    body = cq.Workplane("XY").circle(10.7).extrude(52)
    body = body.cut(cq.Workplane("XY").box(12, 30, 14).translate((0, 0, 6)))
    body = body.faces(">Z").workplane().circle(4).cutBlind(-3)
    body = body.cut(ring(11, 10.0, 2).translate((0, 0, 30)))
    roller = cq.Workplane("YZ").circle(9).extrude(5, both=True).translate((0, 0, 0))
    axle = cq.Workplane("YZ").circle(3).extrude(10, both=True)
    lifter = body.union(roller).union(axle)
    # guide tray: holds four lifters (two cylinders' worth) square to the cam
    tray = cq.Workplane("XY").box(112, 30, 18)
    for dx in (-31.25, -8.75, 8.75, 31.25):
        tray = tray.cut(cq.Workplane("XY").center(dx, 0).circle(11.2).extrude(30, both=True))
    tray = fillet(tray, "|Z", 3)
    return lifter, tray


def pushrod_shape():
    return None


def pushrod_at(L):
    rod = cq.Workplane("XY").circle(3.97).extrude(L - 6).translate((0, 0, 3))
    rod = rod.union(cq.Workplane("XY").sphere(4.5).translate((0, 0, 3))).union(cq.Workplane("XY").sphere(4.5).translate((0, 0, L - 3)))
    return rod


def rocker_shapes():
    """Rocker in the bank frame (origin at the trunnion): valve tip at -25.19 (Y), push-rod cup at +14.81."""
    arm = cq.Workplane("YZ").polyline([(-28, -6), (-20, 4), (-6, 10), (12, 8), (19, 0), (17, -8), (-4, -9), (-24, -11)]).close().extrude(7, both=True)
    arm = fillet(arm, "|X", 2.0)
    trunnion = cq.Workplane("YZ").circle(9).extrude(11, both=True)
    tip = cq.Workplane("YZ").center(-25.19, -8).circle(4.2).extrude(4.5, both=True)
    cup = cq.Workplane("XY").center(0, 14.81).circle(5.5).extrude(8).translate((0, 0, -9))
    bolt = hex_bolt(8, 6).translate((0, 0, 10))
    rocker = arm.union(trunnion).union(tip).union(cup).union(bolt)
    rocker = rocker.cut(cq.Workplane("XY").center(0, 14.81).circle(4.6).extrude(5).translate((0, 0, -10)))
    support = cq.Workplane("XY").box(26, 34, 50).translate((0, 0, 25))
    support = fillet(support, "|X", 3)
    support = support.cut(cq.Workplane("YZ").center(0, 40).circle(9.2).extrude(30, both=True))
    return rocker, support


def valve_shapes():
    def valve(head_d, L=124.0):
        prof = [(0, 0), (head_d / 2, 0), (head_d / 2, 1.6), (head_d / 2 - 2.2, 3.4), (4.6, 12), (4.0, 20), (4.0, L - 6), (3.6, L - 5.5), (3.6, L - 3.5), (4.0, L - 3), (4.0, L), (0, L)]
        return cq.Workplane("XZ").polyline(prof).close().revolve(360, (0, 0, 0), (0, 1, 0))
    vi, ve = valve(48.3), valve(39.4)
    helix = cq.Wire.makeHelix(pitch=6.2, height=44 - 4, radius=14.5, angle=-4)
    spring = cq.Workplane("XZ").center(14.5, 0).circle(2.0).sweep(cq.Workplane().add(helix), isFrenet=True).translate((0, 0, 2))
    spring = spring.union(ring(16.5, 12.5, 2)).union(ring(13.6, 9.6, 2).translate((0, 0, 42)))
    retainer = cq.Workplane("XZ").polyline([(4.1, 0), (12, 0), (12.8, 2.5), (8, 6), (4.1, 6)]).close().revolve(360, (0, 0, 0), (0, 1, 0))
    return vi, ve, spring, retainer


def cylinder_head(bank):
    """One cast aluminum head in its bank frame: deck at Z=0, valley (intake) side +Y, exhaust side -Y."""
    xs = [cyl_x(k, bank) for k in range(4)]
    xc = sum(xs) / 4
    sgn = 1 if bank == "L" else -1  # local X = sgn * global X
    body = cq.Workplane("XY").box(462, 196, 92).translate((0, -6, 46))
    body = fillet(body, "|X", 4)
    body = body.union(cq.Workplane("XY").box(462, 36, 14).translate((0, 15, 99)))  # rocker rail
    bolt_x = [xs[0] - 56] + [(xs[i] + xs[i + 1]) / 2 for i in range(3)] + [xs[3] + 56]
    for k, x in enumerate(xs):
        lx = sgn * (x - xc)
        body = body.cut(cq.Workplane("XY").center(lx, -6).ellipse(49, 44).extrude(8))  # combustion chamber
        order = ("E", "I") if k % 2 == 0 else ("I", "E")
        for j, kind in enumerate(order):
            vl = sgn * (x + (-20 if j == 0 else 20) - xc)
            body = body.cut(cq.Workplane("XY").center(vl, -10).circle(18).extrude(40).translate((0, 0, 74)))  # spring pocket
            body = body.cut(cq.Workplane("XY").center(vl, -10).circle(4.2).extrude(100))  # valve guide bore
            if kind == "I":  # tall cathedral intake port on the valley face
                ip = cq.Workplane("XZ").center(vl, 46).rect(24, 42).extrude(46).translate((0, 92, 0))
                body = body.cut(fillet(ip, "|Y", 7))
            else:  # D-shaped exhaust port on the outer face
                ep = cq.Workplane("XZ").center(vl, 40).rect(32, 28).extrude(-46).translate((0, -104, 0))
                body = body.cut(fillet(ep, "|Y", 9))
            # pushrod passage: from the lifter (w = ZC·√½, h = ZC·√½ + 80) up to the rocker cup (w = 30, h = DECK + 135)
            a = cq.Vector(vl, ZC * S45, ZC * S45 + CAM_R0 + 9 + 52 - DECK)
            b_ = cq.Vector(vl, 30, 135)
            body = body.cut(tube_along(a.toTuple(), b_.toTuple(), 6.5))
        # spark plug spot face on the outer face
        body = body.cut(cq.Workplane("XZ").center(lx, 46).circle(13).extrude(-10).translate((0, -98, 0)))
    for x in bolt_x:
        lx = sgn * (x - xc)
        for w in (-70, 60):
            body = body.cut(cq.Workplane("XY").center(lx, w).circle(6.2).extrude(120))
            body = body.union(hex_bolt(12, 9, flange=True).translate((lx, w, 92)))
    body = chamfer(body, ">Z", 0.6)
    return body.val().moved(bank_loc(bank, xc, DECK))


def valve_cover(bank):
    xs = [cyl_x(k, bank) for k in range(4)]
    xc = sum(xs) / 4
    shell = cq.Workplane("XY").box(470, 168, 70).translate((0, -2, 35))
    shell = fillet(shell, "|X", 22)
    shell = fillet(shell, ">Z", 10)
    inner = cq.Workplane("XY").box(458, 156, 64).translate((0, -2, 30))
    inner = fillet(inner, "|X", 17)
    shell = shell.cut(inner)
    flange = cq.Workplane("XY").box(482, 180, 6).translate((0, -2, 3))
    flange = fillet(flange, "|Z", 12).cut(cq.Workplane("XY").box(458, 156, 20))
    shell = shell.union(flange)
    for i in range(4):  # low ribs along the top
        shell = shell.union(fillet(cq.Workplane("XY").box(430, 5, 4).translate((0, -45 + 30 * i, 71)), "|X", 1.5))
    if bank == "L":  # oil filler cap
        cap = cq.Workplane("XY").circle(24).extrude(14)
        cap = fillet(cap, ">Z", 4)
        cap = cap.union(cq.Workplane("XY").box(8, 50, 8).translate((0, 0, 16)).edges("|X").fillet(3))
        shell = shell.union(cap.translate((150, 30, 70)))
    for x in (-200, -70, 70, 200):
        shell = shell.union(socket_bolt(7, 6).translate((x, 76, 6)))
    return shell.val().moved(bank_loc(bank, xc, DECK + 92))


def coil_shapes():
    coil = cq.Workplane("XY").box(46, 30, 62).translate((0, 0, 31))
    coil = fillet(coil, "|Z", 5)
    coil = coil.union(fillet(cq.Workplane("XY").box(24, 18, 14).translate((0, 22, 50)), "|Y", 3))
    coil = coil.union(cq.Workplane("XY").circle(9).extrude(10).translate((0, 0, -10)))
    boot = cq.Workplane("XY").circle(9.5).extrude(34).translate((0, 0, 24))
    boot = boot.union(cq.Workplane("XY").sphere(9.5).translate((0, 0, 58)))
    return coil, boot


def spark_plug():
    hexp = cq.Workplane("XY").polygon(6, 16 / math.cos(math.pi / 6)).extrude(11).edges(">Z or <Z").chamfer(1).translate((0, 0, 0))
    thread = cq.Workplane("XY").circle(7).extrude(-19)
    shell = hexp.union(thread)
    ins = cq.Workplane("XZ").polyline([(0, 11), (6.5, 11), (6.5, 22), (5.2, 40), (4.5, 48), (0, 48)]).close().revolve(360, (0, 0, 0), (0, 1, 0))
    term = cq.Workplane("XY").circle(2.6).extrude(8).translate((0, 0, 48)).union(cq.Workplane("XY").circle(3.8).extrude(3).translate((0, 0, 53)))
    return shell, ins, term


def ignition_wires(cyls):
    out = None
    for c in cyls:
        b = c["bank"]
        p0 = head_point(b, c["x"], 180, -42)
        d = add(tuple(math.sin(math.radians(60)) * t for t in VAL[b]), tuple(-math.cos(math.radians(60)) * t for t in U[b]))
        p2 = add(head_point(b, c["x"], 46, -96), d, -64)
        p1 = add(add(p0, VAL[b], -62), U[b], -36)
        d0 = cq.Vector(*U[b]) * -1
        path = cq.Workplane().spline([p0, p1, p2], tangents=[d0.toTuple(), d], includeCurrent=False)
        w = cq.Workplane(cq.Plane(origin=p0, xDir=_perp(d0), normal=d0)).circle(3.6).sweep(path)
        out = w if out is None else out.union(w)
    return out


def exhaust_manifold(bank, xs):
    """Cast nodular iron log manifold: four D-flanged primaries into a log that turns down at the rear."""
    out = None
    log_w, log_h = -146, 10   # log position in the bank frame (outside, low)
    xc = sum(xs) / 4
    for x in xs:
        flange = fillet(cq.Workplane("XY").rect(56, 46).extrude(12), "|Z", 8)
        flange = flange.val().moved(frame(head_point(bank, x, 40, -104), tuple(-t for t in VAL[bank]), (1, 0, 0)))
        out = flange if out is None else out.fuse(flange)
        p_port = head_point(bank, x, 40, -112)
        p_log = head_point(bank, x, log_h + 6, log_w + 6)
        prim = tube_along(p_port, p_log, 17).val()
        out = out.fuse(prim)
        for dx in (-21, 21):
            boss = cq.Workplane("XY").circle(7).extrude(12).val().moved(frame(head_point(bank, x + dx, 40, -110), tuple(-t for t in VAL[bank]), (1, 0, 0)))
            out = out.fuse(boss)
    x0, x1 = min(xs) - 40, max(xs) + 70
    a, b = head_point(bank, x0, log_h, log_w), head_point(bank, x1, log_h, log_w)
    out = out.fuse(tube_along(a, b, 24).val())
    out = out.fuse(cq.Workplane("XY").sphere(24).val().moved(cq.Location(cq.Vector(*a))))
    down = add(b, (0, 0, -90))
    out = out.fuse(cq.Workplane("XY").sphere(24).val().moved(cq.Location(cq.Vector(*b)))).fuse(tube_along(b, down, 24).val())
    out = out.fuse(cq.Workplane("XY").circle(44).extrude(12).val().moved(cq.Location(cq.Vector(*add(down, (0, 0, -6))))))
    hollow = tube_along(a, b, 18).val().fuse(tube_along(b, add(down, (0, 0, -10)), 18).val())
    out = out.cut(hollow)
    return out


def intake_manifold(cyls):
    """Composite intake: a long plenum over the valley, eight curved runners down to the cathedral ports."""
    plen = cq.Workplane("XY").box(440, 120, 92).translate((-10, 0, 420))
    plen = fillet(plen, "|X", 34)
    plen = fillet(plen, "|Y", 20)
    neck = cq.Workplane("YZ").circle(52).extrude(40).translate((-252, 0, 400))
    plen = plen.union(neck).union(cq.Workplane("YZ").circle(60).extrude(10).translate((-262, 0, 400)))
    plen = plen.cut(cq.Workplane("YZ").circle(44).extrude(80).translate((-270, 0, 400)))
    for c in cyls:
        b = c["bank"]
        x = c["x"]
        port = head_point(b, x, 44, 92)
        mid = add(add(port, VAL[b], 52), U[b], 18)
        top = (x, (-1 if b == "L" else 1) * 22, 400)
        w0 = rrect_wire(40, 64, 10, frame(port, VAL[b], (1, 0, 0)))
        w1 = rrect_wire(40, 58, 12, frame(mid, add(VAL[b], (0, 0, 1)), (1, 0, 0)))
        w2 = rrect_wire(40, 52, 12, frame(top, (0, 0, 1), (1, 0, 0)))
        runner = cq.Solid.makeLoft([w0, w1, w2], ruled=False)
        plen = plen.union(cq.Workplane().add(runner))
        fl = fillet(cq.Workplane("XY").rect(52, 76).extrude(-8), "|Z", 8).val().moved(frame(add(port, VAL[b], 8), VAL[b], (1, 0, 0)))
        plen = plen.union(cq.Workplane().add(fl))
    for i in range(7):  # stiffening ribs on top of the plenum
        plen = plen.union(cq.Workplane("XY").box(8, 96, 6).translate((-190 + 60 * i, 0, 466)).edges("|Y").fillet(2.5))
    rails = cq.Workplane("XY").box(10, 10, 10).translate((180, 0, 472))  # sensor boss (MAP)
    rails = rails.union(cq.Workplane("XY").circle(9).extrude(16).translate((180, 0, 467)))
    return plen, rails


def rrect_wire(w, h, r, L):
    sk = cq.Sketch().rect(w, h).vertices().fillet(r)
    wire = sk._faces.Faces()[0].outerWire()
    return wire.moved(L)


def throttle_body():
    body = cq.Workplane("YZ").circle(50).circle(43.5).extrude(-58)
    body = body.union(cq.Workplane("YZ").rect(124, 124).extrude(-12).edges("|X").fillet(16).cut(cq.Workplane("YZ").circle(43.5).extrude(-20)))
    motor = cq.Workplane("XY").box(46, 40, 70).translate((-30, 62, -10)).edges("|Y").fillet(8)
    body = body.union(motor)
    blade = cq.Workplane("YZ").circle(43).extrude(1.6, both=True).rotate((0, 0, 0), (0, 1, 0), 14).translate((-30, 0, 0))
    blade = blade.union(cq.Workplane("XY").circle(4).extrude(96, both=True).rotate((0, 0, 0), (1, 0, 0), 90).translate((-30, 0, 0)))
    return body, blade


def oil_pan():
    pan = cq.Workplane("XY").box(470, 236, 70).translate((0, 0, -111))
    sump = cq.Workplane("XY").box(250, 190, 100).translate((115, 0, -180))
    pan = pan.union(sump)
    pan = fillet(pan, "|Z", 12)
    pan = fillet(pan, "<Z", 10)
    pan = pan.faces(">Z").shell(-5) if False else pan.cut(cq.Workplane("XY").box(458, 224, 66).translate((0, 0, -105))).cut(cq.Workplane("XY").box(238, 178, 96).translate((115, 0, -174)))
    flange = cq.Workplane("XY").box(482, 248, 8).translate((0, 0, -80)).cut(cq.Workplane("XY").box(458, 224, 20).translate((0, 0, -80)))
    pan = pan.union(fillet(flange, "|Z", 10))
    for i in range(6):
        pan = pan.union(cq.Workplane("XY").box(6, 196, 8).translate((20 + 36 * i, 0, -232)))
    for x in range(-220, 230, 55):
        for y in (-120, 120):
            pan = pan.union(cq.Workplane("XY").polygon(6, 14).extrude(5).translate((x, y, -89)))
    return pan


def timing_cover():
    outline = [(-108, -70), (108, -70), (110, 70), (70, 190), (-70, 190), (-110, 70)]
    cov = cq.Workplane("YZ").polyline(outline).close().extrude(-32).translate((-250, 0, 0))
    cov = fillet(cov, "|X", 10)
    inner = cq.Workplane("YZ").polyline([(-100, -62), (100, -62), (102, 68), (66, 182), (-66, 182), (-102, 68)]).close().extrude(-18).translate((-250, 0, 0))
    cov = cov.cut(fillet(inner, "|X", 6))
    cov = cov.union(cq.Workplane("YZ").circle(42).extrude(-10).translate((-282, 0, 0)))
    cov = cov.cut(cq.Workplane("YZ").circle(27).extrude(-60).translate((-260, 0, 0)))
    for y, z in ((-100, -60), (100, -60), (-104, 60), (104, 60), (-66, 178), (66, 178), (0, 182)):
        cov = cov.union(cq.Workplane("YZ").center(y, z).polygon(6, 12).extrude(-5).translate((-282, 0, 0)))
    return cov


def water_pump():
    body = cq.Workplane("YZ").center(0, 150).circle(58).extrude(-34).translate((-282, 0, 0))
    body = body.union(cq.Workplane("YZ").center(0, 150).circle(20).extrude(-40).translate((-316, 0, 0)))
    for sgn in (-1, 1):
        arm = cq.Workplane("YZ").center(sgn * 70, 120).rect(46, 36).extrude(-28).translate((-282, 0, 0))
        body = body.union(fillet(arm, "|X", 8))
        body = body.union(cq.Workplane("YZ").center(sgn * 92, 120).circle(19).extrude(-60).translate((-282, 0, 0)))
    body = fillet(body, "|X", 2)
    pulley = cq.Workplane("YZ").center(0, 150).circle(74).circle(22).extrude(-26).translate((-356, 0, 0))
    for i in range(6):
        pulley = pulley.cut(cq.Workplane("YZ").center(0, 150).circle(74.5).circle(72).extrude(-2).translate((-359 - 3.6 * i, 0, 0)))
    pulley = pulley.union(cq.Workplane("YZ").center(0, 150).circle(30).extrude(-36).translate((-322, 0, 0)))
    return body, pulley


def balancer():
    hub = cq.Workplane("YZ").circle(44).circle(21).extrude(-46).translate((-284, 0, 0))
    hub = hub.union(cq.Workplane("YZ").circle(70).circle(40).extrude(-8).translate((-292, 0, 0)))
    ring_ = cq.Workplane("YZ").circle(92).circle(76).extrude(-40).translate((-286, 0, 0))
    for i in range(6):
        ring_ = ring_.cut(cq.Workplane("YZ").circle(93).circle(90).extrude(-2.4).translate((-290 - 3.6 * i, 0, 0)))
    rubber = cq.Workplane("YZ").circle(76).circle(70).extrude(-34).translate((-289, 0, 0))
    return hub, ring_, rubber


def flexplate():
    fp = gear(168, 2.117, 10, bore=0, chamfer_teeth=False)
    fp = fp.cut(cq.Workplane("XY").circle(160).extrude(10).translate((0, 0, 3)))
    fp = fp.union(cq.Workplane("XY").circle(160).circle(42).extrude(3))
    for i in range(6):
        a = math.radians(60 * i + 30)
        fp = fp.cut(cq.Workplane("XY").center(30 * math.cos(a), 30 * math.sin(a)).circle(5.5).extrude(10))
        fp = fp.cut(cq.Workplane("XY").center(100 * math.cos(a), 100 * math.sin(a)).circle(22).extrude(10))
    return fp.val().moved(frame((MAIN_X[-1] + 36.5, 0, 0), (1, 0, 0), (0, 1, 0)))


if __name__ == "__main__":
    main(build, "v8")
