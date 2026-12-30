"""
Turbocompressor Garrett GT2860R (836026-5005S) — engineering reconstruction from documented dimensions.

Documented (sources in the NOMAD catalog): compressor wheel inducer 47 mm / exducer 60 mm (trim 62), compressor
housing A/R 0.60, turbine wheel inducer 54 mm / exducer 47 mm (trim 76), dual ball bearing CHRA cooled by oil and
water, internally wastegated turbine housing with actuator, cast Inconel turbine wheel.
Reconstructed: blade counts and shapes, volute shapes, housing castings, bearing cartridge details.

Frame: X = shaft axis, compressor at +X (air in from +X), turbine at -X (exhaust out towards -X), Z up.
"""
import math
import sys

sys.path.insert(0, __file__.rsplit("/", 1)[0])
from lib import *  # noqa: E402,F403
from lib import _perp  # noqa: E402

C_IND, C_EXD = 47.0 / 2, 60.0 / 2  # compressor wheel radii (documented diameters)
T_IND, T_EXD = 54.0 / 2, 47.0 / 2  # turbine wheel radii (documented diameters)


def radial(x, r, th):
    t = math.radians(th)
    return (x, r * math.cos(t), r * math.sin(t))


def circ(th):
    t = math.radians(th)
    return (0.0, -math.sin(t), math.cos(t))


def blade(hub, shroud, theta, lean, t_hub=1.0, t_tip=0.6, n=9, m0=0.0):
    """A thin twisted blade lofted through n sections from hub(m) to shroud(m), m in [m0, 1]."""
    wires = []
    for i in range(n):
        m = m0 + (1 - m0) * i / (n - 1)
        hx, hr = hub(m)
        sx, sr = shroud(m)
        th_h, th_s = theta(m), theta(m) + lean(m)
        H, S = radial(hx, hr, th_h), radial(sx, sr, th_s)
        ch, cs = circ(th_h), circ(th_s)
        pts = [add3(H, ch, t_hub / 2), add3(S, cs, t_tip / 2), add3(S, cs, -t_tip / 2), add3(H, ch, -t_hub / 2)]
        wires.append(cq.Wire.makePolygon([cq.Vector(*p) for p in pts], close=True))
    return cq.Solid.makeLoft(wires, ruled=False)


def add3(a, b, k=1.0):
    return (a[0] + k * b[0], a[1] + k * b[1], a[2] + k * b[2])


def compressor_wheel():
    q = math.pi / 2
    hub = lambda m: (22 + 18 * math.cos(m * q), 6 + 24 * (1 - math.cos(m * q)))
    shroud = lambda m: (26 + 14 * math.cos(m * q), C_IND + (C_EXD - C_IND) * (1 - math.cos(m * q)))
    # hub body: revolve of the hub line, a back disc and a nose
    prof = [(42, 0), (42, 5.2)] + [hub(i / 16) for i in range(17)] + [(20, 30), (20, 0)]
    body = cq.Workplane("XY").polyline([(x, r) for x, r in prof]).close().revolve(360, (0, 0, 0), (1, 0, 0))
    full = lambda m: 32 * (1 - m) ** 1.6 - 14 * m ** 2       # wrap: swept inducer, backswept exit
    lean = lambda m: 10 * (1 - m)
    sunk = lambda m: (hub(m)[0], hub(m)[1] - 0.8)  # blade roots sink into the hub (one mesh, no boolean)
    blades = []
    for k in range(6):
        for kind in ("full", "split"):
            off = 60 * k + (0 if kind == "full" else 30)
            blades.append(blade(sunk, shroud, lambda m, o=off: o + full(m), lean, m0=0.0 if kind == "full" else 0.38))
    body = cq.Workplane().add(cq.Compound.makeCompound([body.val(), *blades]))
    nose = cq.Workplane("YZ").polygon(6, 11).extrude(6).translate((42, 0, 0))
    nose = chamfer(nose, ">X", 0.6)
    return body, nose


def turbine_wheel():
    q = math.pi / 2
    hub = lambda m: (-50 - 25 * (1 - math.cos(m * q)), T_IND - 19 * math.sin(m * q))
    shroud = lambda m: (-56 - 19 * (1 - math.cos(m * q)), T_IND - (T_IND - T_EXD) * math.sin(m * q))
    prof = [(-46, 0), (-46, 9), (-48, 24), (-50, T_IND)] + [hub(i / 16) for i in range(1, 17)] + [(-77, 6), (-77, 0)]
    body = cq.Workplane("XY").polyline(prof).close().revolve(360, (0, 0, 0), (1, 0, 0))
    wrap = lambda m: -26 * m ** 2.2
    lean = lambda m: -6 * m
    sunk = lambda m: (hub(m)[0], hub(m)[1] - 0.8)
    blades = [blade(sunk, shroud, lambda m, o=360 / 11 * k: o + wrap(m), lean, t_hub=1.4, t_tip=0.8) for k in range(11)]
    body = cq.Workplane().add(cq.Compound.makeCompound([body.val(), *blades]))
    # the shaft is friction-welded to the wheel; it runs through the bearings to the compressor nut
    shaft = cq.Workplane("YZ").circle(4.5).extrude(96).translate((-48, 0, 0))
    shaft = shaft.union(cq.Workplane("YZ").circle(7.5).extrude(6).translate((-44, 0, 0)))  # piston ring seat
    return body, shaft


def volute(x0, r_mean0, r_mean1, a0, a1, wall, turns=330, sections=12):
    """A spiral scroll: circles growing from radius a0 to a1 while the centre line goes r_mean0 → r_mean1."""
    outer, inner = [], []
    for i in range(sections + 1):
        f = i / sections
        phi = turns * f
        a = a0 + (a1 - a0) * f
        rm = r_mean0 + (r_mean1 - r_mean0) * f + a
        c = radial(x0, rm, phi)
        rad_dir = radial(0, 1, phi)
        pl = cq.Plane(origin=c, xDir=(1, 0, 0), normal=circ(phi))
        outer.append(cq.Wire.makeCircle(a + wall, cq.Vector(*c), cq.Vector(*circ(phi))))
        inner.append(cq.Wire.makeCircle(a, cq.Vector(*c), cq.Vector(*circ(phi))))
        _ = pl, rad_dir
    return cq.Solid.makeLoft(outer), cq.Solid.makeLoft(inner)


def compressor_housing():
    vo, vi = volute(26, 34, 38, 3.5, 12.5, 3.2, turns=330)
    body = cq.Workplane().add(vo)
    # tangential outlet continuing the scroll, 2.0 in hose connection
    end_c = radial(26, 38 + 12.5, 330)
    tang = circ(330)
    out_end = add3(end_c, tang, 48)
    body = body.union(tube_along(end_c, out_end, 15.7))
    body = body.union(tube_along(add3(out_end, tang, -8), add3(out_end, tang, 0), 17.5))  # hose bead
    # inlet: 3 in coupler with a bead, and the disc that closes the scroll towards the backplate
    body = body.union(cq.Workplane("YZ").circle(40).extrude(36).translate((34, 0, 0)))
    body = body.union(cq.Workplane("YZ").circle(42.5).extrude(5).translate((64, 0, 0)))
    body = body.union(cq.Workplane("YZ").circle(52).extrude(10).translate((16, 0, 0)))
    body = body.cut(cq.Workplane().add(vi))
    body = body.cut(tube_along(end_c, add3(out_end, tang, 1), 12.5))
    # the bore: shroud contour around the wheel, then the inlet
    q = math.pi / 2
    shroud = [(26 + 14 * math.cos(m * q), C_IND + 0.4 + (C_EXD - C_IND) * (1 - math.cos(m * q))) for m in [i / 12 for i in range(13)]]
    bore = [(80, 0), (80, 35.5), (52, 35.5), (44, C_IND + 0.4)] + shroud + [(22, 31), (14, 31), (14, 0)]
    body = body.cut(cq.Workplane("XY").polyline(bore).close().revolve(360, (0, 0, 0), (1, 0, 0)))
    for k in range(8):  # clamp plate bolts on the back face
        a = 360 / 8 * k + 22.5
        body = body.union(hex_bolt(6, 4, flange=True).val().moved(frame(radial(16, 47, a), (-1, 0, 0), (0, 1, 0))))
    return body


def backplate():
    bp = cq.Workplane("YZ").circle(46).extrude(4).translate((15, 0, 0))
    bp = bp.cut(cq.Workplane("YZ").circle(8).extrude(10).translate((10, 0, 0)))
    bp = bp.union(cq.Workplane("YZ").circle(13).circle(8).extrude(5).translate((19, 0, 0)))
    return bp


def chra():
    body = cq.Workplane("YZ").circle(25).extrude(56).translate((-41, 0, 0))
    body = body.union(cq.Workplane("YZ").circle(34).extrude(6).translate((9, 0, 0)))   # compressor side flange
    body = body.union(cq.Workplane("YZ").circle(36).extrude(7).translate((-44, 0, 0)))  # turbine side flange
    body = body.union(cq.Workplane("XY").box(30, 26, 24).translate((-14, 0, 30)))        # oil inlet boss
    body = body.union(cq.Workplane("XY").box(34, 30, 22).translate((-14, 0, -30)))       # oil drain boss
    for s in (-1, 1):
        body = body.union(cq.Workplane(cq.Plane(origin=(-22, 0, 6), xDir=(1, 0, 0), normal=(0, s, 0))).circle(9).extrude(32))
    body = fillet(body, "|X", 3)
    body = body.cut(cq.Workplane("YZ").circle(11.2).extrude(80).translate((-50, 0, 0)))  # cartridge bore
    body = body.cut(cq.Workplane("XY").circle(5).extrude(40).translate((-14, 0, 22)))   # oil feed
    body = body.cut(cq.Workplane("XY").rect(22, 16).extrude(-30).translate((-14, 0, -20)))  # oil drain
    flange = cq.Workplane("XY").rect(46, 34).extrude(5).edges("|Z").fillet(6).translate((-14, 0, -46))
    flange = flange.cut(cq.Workplane("XY").rect(22, 16).extrude(10).translate((-14, 0, -50)))
    body = body.union(flange)
    for dx in (-17, 17):
        body = body.union(hex_bolt(6, 4).translate((-14 + dx, 0, -41)).rotate((-14 + dx, 0, -41), (-14 + dx, 1, -41), 180))
    return body


def oil_water_fittings():
    banjo = cq.Workplane("XY").circle(9).extrude(12)
    banjo = banjo.union(cq.Workplane("YZ").circle(5).extrude(26).translate((0, 0, 6)))
    banjo = banjo.union(hex_bolt(10, 6).translate((0, 0, 12)))
    feed = banjo.translate((-14, 0, 42))
    water = []
    for s in (-1, 1):
        w = cq.Workplane("XY").circle(7).extrude(10).union(hex_bolt(8, 5).translate((0, 0, 10)))
        water.append(w.val().moved(frame((-22, s * 38, 6), (0, s, 0), (1, 0, 0))))
    return feed, water


def bearing_cartridge():
    sleeve = cq.Workplane("YZ").circle(11).circle(8.5).extrude(40).translate((-30, 0, 0))
    balls = None
    races = None
    for x in (-25, 5):
        races = (ring(10.4, 8.5, 5).val().moved(frame((x - 2.5, 0, 0), (1, 0, 0), (0, 1, 0))) if races is None else
                 races.fuse(ring(10.4, 8.5, 5).val().moved(frame((x - 2.5, 0, 0), (1, 0, 0), (0, 1, 0)))))
        races = races.fuse(ring(7.2, 4.6, 5).val().moved(frame((x - 2.5, 0, 0), (1, 0, 0), (0, 1, 0))))
        for k in range(9):
            s = cq.Workplane("XY").sphere(1.55).val().moved(cq.Location(cq.Vector(*radial(x, 7.85, 40 * k))))
            balls = s if balls is None else balls.fuse(s)
    sleeve = sleeve.cut(cq.Workplane("YZ").circle(11.5).circle(10.3).extrude(42).translate((-31, 0, 0)))
    return sleeve, races, balls


def turbine_housing():
    vo, vi = volute(-53, 33, 38, 5, 15.5, 4.0, turns=320)
    body = cq.Workplane().add(vo)
    end_c = radial(-53, 38 + 15.5, 320)
    tang = circ(320)
    inlet_end = add3(end_c, tang, 46)
    body = body.union(tube_along(end_c, inlet_end, 19.5))
    vb = cq.Workplane("XY").circle(31).circle(16).extrude(10)
    body = body.union(cq.Workplane().add(vb.val().moved(frame(add3(inlet_end, tang, -10), tang, (1, 0, 0)))))
    body = body.union(cq.Workplane("YZ").circle(46).extrude(14).translate((-50, 0, 0)))   # disc around the wheel
    body = body.union(cq.Workplane("YZ").circle(33).extrude(-44).translate((-62, 0, 0)))  # outlet
    body = body.union(cq.Workplane("YZ").circle(40).extrude(-10).translate((-96, 0, 0)))  # outlet V-band flange
    body = body.union(cq.Workplane("XY").box(26, 22, 30).translate((-74, 0, 34)))           # wastegate boss
    body = body.cut(cq.Workplane().add(vi))
    body = body.cut(tube_along(end_c, add3(inlet_end, tang, 2), 15.5))
    q = math.pi / 2
    shroud = [(-56 - 19 * (1 - math.cos(m * q)), T_IND - (T_IND - T_EXD) * math.sin(m * q) + 0.5) for m in [i / 12 for i in range(13)]]
    bore = [(-40, 0), (-40, 30), (-50, 30), (-56, T_IND + 0.6)] + shroud + [(-82, 24.5), (-110, 26.5), (-110, 0)]
    body = body.cut(cq.Workplane("XY").polyline(bore).close().revolve(360, (0, 0, 0), (1, 0, 0)))
    body = body.cut(cq.Workplane("XY").circle(9).extrude(40).translate((-76, 0, 12)))  # wastegate port to the outlet
    return body


def wastegate():
    flap = cq.Workplane("XY").circle(11).extrude(2.5).translate((-76, 0, 20))
    arm_in = cq.Workplane("XY").box(16, 6, 3).translate((-70, 0, 21.5))
    shaft = cq.Workplane("XZ").circle(3).extrude(-30).translate((-64, -8, 22))  # pivot through the housing wall
    arm_out = cq.Workplane("XY").box(6, 22, 4).translate((-64, 24, 26))
    pin = cq.Workplane("XY").circle(2.5).extrude(10).translate((-64, 32, 24))
    return flap.union(arm_in).union(shaft).union(arm_out).union(pin)


def actuator():
    can = cq.Workplane("YZ").circle(30).extrude(30).translate((40, 46, 30))
    can = fillet(can, "%CIRCLE", 3)
    can = can.union(cq.Workplane("YZ").circle(31.5).extrude(3).translate((54, 46, 30)))   # crimp seam
    can = can.union(cq.Workplane("XZ").circle(3.5).extrude(-16).translate((55, 52, 58)))  # boost nipple
    bracket = cq.Workplane("XY").box(16, 6, 44).translate((30, 24, 10)).edges("|Y").fillet(3)
    rod = cq.Workplane("YZ").circle(3).extrude(-96).translate((40, 46, 30)).union(cq.Workplane("YZ").circle(5).extrude(-10).translate((-50, 46, 30)))
    rod = rod.union(cq.Workplane("XZ").circle(4).extrude(-12).translate((-62, 40, 30)))
    return can, bracket, rod


def clamps():
    """V-band clamps: inlet and outlet of the turbine housing."""
    def vband(r):
        c = ring(r + 4, r - 1, 9)
        c = c.union(cq.Workplane("XY").box(14, 10, 9).translate((r + 6, 0, 4.5)))
        c = c.union(hex_bolt(6, 4).rotate((0, 0, 0), (1, 0, 0), 90).translate((r + 6, 9, 4.5)))
        return c
    out = vband(40).val().moved(frame((-100, 0, 0), (1, 0, 0), (0, 0, 1)))
    return out


def heat_shield():
    hs = cq.Workplane("XY").polyline([(-47, 12), (-46, 38), (-44, 40), (-45, 12)]).close().revolve(360, (0, 0, 0), (1, 0, 0))
    return hs


def build():
    m = Model("turbo", "Turbocompressor Garrett GT2860R")
    P = m.part
    P("atuador", "Atuador da wastegate", (0, 0, 130), 0, "exterior")
    P("carcaca_compressor", "Carcaça do compressor", (130, 0, 0), 0, "exterior")
    P("carcaca_turbina", "Carcaça da turbina", (-140, 0, 0), 0, "exterior")
    P("abracadeira", "Abraçadeira V-band", (-200, 0, 0), 0, "exterior")
    P("wastegate", "Válvula wastegate", (-60, 0, 110), 1)
    P("conexoes", "Conexões de óleo e água", (0, 0, 80), 1, "exterior")
    P("rotor_compressor", "Rotor do compressor", (70, 0, 0), 1)
    P("placa_traseira", "Placa traseira do compressor", (40, 0, 0), 2)
    P("rotor_turbina", "Rotor da turbina e eixo", (-80, 0, 0), 2)
    P("protetor_calor", "Protetor de calor", (-40, 0, 0), 2)
    P("rolamentos", "Cartucho de rolamentos de esferas", (0, 0, -95), 3)
    P("chra", "Carcaça central (CHRA)", (0, 0, 0), 4, "exterior")

    cw, nut = compressor_wheel()
    m.add("rotor_compressor", cw, "aluminum_machined")
    m.add("rotor_compressor", nut, "steel_machined")
    m.motion("rotor_compressor", "m", kind="rotate", drive="eixo", axis=[1, 0, 0], point=[0, 0, 0], ratio=1)
    tw, shaft = turbine_wheel()
    m.add("rotor_turbina", tw, "inconel_hot")
    m.add("rotor_turbina", shaft, "steel_polished")
    m.motion("rotor_turbina", "m", kind="rotate", drive="eixo", axis=[1, 0, 0], point=[0, 0, 0], ratio=1)
    sleeve, races, balls = bearing_cartridge()
    m.add("rolamentos", sleeve, "steel_machined")
    m.add("rolamentos", races, "steel_polished", motion="pistas")
    m.add("rolamentos", balls, "chrome", motion="esferas", coarse=True)
    m.motion("rolamentos", "pistas", kind="rotate", drive="eixo", axis=[1, 0, 0], point=[0, 0, 0], ratio=1)
    m.motion("rolamentos", "esferas", kind="rotate", drive="eixo", axis=[1, 0, 0], point=[0, 0, 0], ratio=0.42)  # the cage turns at ~0.4× shaft
    m.add("carcaca_compressor", compressor_housing(), "aluminum_cast")
    m.add("placa_traseira", backplate(), "aluminum_machined")
    m.add("chra", chra(), "iron_cast")
    feed, water = oil_water_fittings()
    m.add("conexoes", feed, "zinc_plated")
    for w in water:
        m.add("conexoes", w, "brass")
    m.add("carcaca_turbina", turbine_housing(), "iron_ni_resist")
    m.add("abracadeira", clamps(), "steel_machined")
    m.add("protetor_calor", heat_shield(), "steel_machined")
    m.add("wastegate", wastegate(), "inconel")
    can, bracket, rod = actuator()
    m.add("atuador", can, "paint_black")
    m.add("atuador", bracket, "steel_dark")
    m.add("atuador", rod, "zinc_plated")
    m.extra = {"drivers": {"eixo": {"label": "eixo do rotor", "rpm": 60}},
               "dimensions": {"compressor_inducer": 47, "compressor_exducer": 60, "turbine_inducer": 54, "turbine_exducer": 47}}
    return m


if __name__ == "__main__":
    main(build, "turbo")
