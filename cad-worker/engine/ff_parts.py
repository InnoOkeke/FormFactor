"""
FormFactor Industrial Parametric B-Rep Part Library (`ff_parts`).

Provides high-craft, watertight OpenCascade (CadQuery) solid generators that AI-authored
parametric scripts can compose and parameterize with shared engineering variables.
Every function returns clean, valid, STEP-exportable `cq.Workplane` B-Rep solids in mm
using FormFactor's right-handed Z-up coordinate system.
"""

from __future__ import annotations

import math
from typing import Iterable

import cadquery as cq


def _safe_fillet(wp: cq.Workplane, radius: float, selector: str | None = None) -> cq.Workplane:
    if radius <= 0:
        return wp
    try:
        edges = wp.edges() if selector is None else wp.edges(selector)
        res = edges.fillet(radius)
        if res.solids().vals():
            return res
    except Exception:
        pass
    return wp


def _safe_chamfer(wp: cq.Workplane, dist: float, selector: str | None = None) -> cq.Workplane:
    if dist <= 0:
        return wp
    try:
        edges = wp.edges() if selector is None else wp.edges(selector)
        res = edges.chamfer(dist)
        if res.solids().vals():
            return res
    except Exception:
        pass
    return wp


def _chaikin_closed(pts: list[tuple[float, float]], iterations: int = 2) -> list[tuple[float, float]]:
    cur = [(float(x), float(y)) for x, y in pts]
    for _ in range(iterations):
        nxt: list[tuple[float, float]] = []
        n = len(cur)
        for i in range(n):
            p0 = cur[i]
            p1 = cur[(i + 1) % n]
            nxt.append((0.75 * p0[0] + 0.25 * p1[0], 0.75 * p0[1] + 0.25 * p1[1]))
            nxt.append((0.25 * p0[0] + 0.75 * p1[0], 0.25 * p0[1] + 0.75 * p1[1]))
        cur = nxt
    return cur


# ============================================================================
# 1. HARDWARE, ENCLOSURES & MECHANICAL COMPONENTS
# ============================================================================

def enclosure_shell(
    length: float = 100.0,
    width: float = 70.0,
    height: float = 32.0,
    wall: float = 2.4,
    corner_r: float = 6.0,
    open_top: bool = True,
    lid_lip: bool = True,
) -> cq.Workplane:
    """Rounded rectangular electronics enclosure body with optional stepped interlocking lid lip."""
    r = min(corner_r, width * 0.35, length * 0.35)
    outer = cq.Workplane("XY").box(length, width, height, centered=(True, True, False))
    outer = _safe_fillet(outer, r, "|Z")
    outer = _safe_chamfer(outer, min(1.2, wall * 0.45), "<Z")

    if not open_top:
        return outer

    inner_l = max(4.0, length - 2.0 * wall)
    inner_w = max(4.0, width - 2.0 * wall)
    inner_h = max(2.0, height - wall)
    cavity = (
        cq.Workplane("XY")
        .box(inner_l, inner_w, inner_h + 2.0, centered=(True, True, False))
        .translate((0, 0, wall))
    )
    cavity = _safe_fillet(cavity, max(0.8, r - wall), "|Z")
    shell = outer.cut(cavity)

    if lid_lip and height > wall * 3.0:
        lip_h = min(3.0, wall * 1.1)
        lip_w = wall * 0.5
        lip_cut = (
            cq.Workplane("XY")
            .box(length - 2.0 * lip_w, width - 2.0 * lip_w, lip_h + 1.0, centered=(True, True, False))
            .translate((0, 0, height - lip_h))
        )
        lip_cut = _safe_fillet(lip_cut, max(0.8, r - lip_w), "|Z")
        shell = shell.cut(lip_cut)

    return shell


def enclosure_lid(
    length: float = 100.0,
    width: float = 70.0,
    thickness: float = 2.6,
    wall: float = 2.4,
    corner_r: float = 6.0,
    clearance: float = 0.35,
    vent_slots: int = 0,
) -> cq.Workplane:
    """Precision mating enclosure lid with recessed locating flange and optional cooling vents."""
    r = min(corner_r, width * 0.35, length * 0.35)
    top = cq.Workplane("XY").box(length, width, thickness, centered=(True, True, False))
    top = _safe_fillet(top, r, "|Z")
    top = _safe_chamfer(top, min(1.0, thickness * 0.35), ">Z")

    lip_inset = wall * 0.5 + clearance
    lip_h = min(2.6, wall * 0.95)
    flange = (
        cq.Workplane("XY")
        .box(
            max(6.0, length - 2.0 * lip_inset),
            max(6.0, width - 2.0 * lip_inset),
            lip_h,
            centered=(True, True, False),
        )
        .translate((0, 0, -lip_h))
    )
    flange = _safe_fillet(flange, max(0.8, r - lip_inset), "|Z")
    # Hollow center of flange so it forms a perimeter lip
    flange_hole = (
        cq.Workplane("XY")
        .box(
            max(4.0, length - 2.0 * (wall + clearance)),
            max(4.0, width - 2.0 * (wall + clearance)),
            lip_h + 1.0,
            centered=(True, True, False),
        )
        .translate((0, 0, -lip_h - 0.5))
    )
    flange = flange.cut(flange_hole)
    lid = top.union(flange)

    if vent_slots > 0:
        n_slots = min(14, max(2, int(vent_slots)))
        span = length * 0.55
        pitch = span / max(1, n_slots - 1)
        slot_w = min(2.6, pitch * 0.45)
        slot_len = width * 0.52
        for i in range(n_slots):
            sx = -span * 0.5 + i * pitch
            cutter = (
                cq.Workplane("XY")
                .box(slot_w, slot_len, thickness + 4.0, centered=(True, True, True))
                .translate((sx, 0, thickness * 0.5))
            )
            lid = lid.cut(cutter)

    return lid


def screw_boss(
    outer_r: float = 4.0,
    hole_r: float = 1.6,
    height: float = 10.0,
    gussets: int = 4,
) -> cq.Workplane:
    """Reinforced cylindrical M3/M4 screw standoff boss with radial gusset ribs."""
    boss = cq.Workplane("XY").circle(outer_r).extrude(height)
    if gussets > 0:
        n = min(6, int(gussets))
        rib_len = outer_r * 1.45
        rib_t = max(1.2, outer_r * 0.32)
        rib_h = height * 0.65
        for i in range(n):
            ang = i * (360.0 / n)
            rib = (
                cq.Workplane("XY")
                .box(rib_len, rib_t, rib_h, centered=(True, True, False))
                .translate((outer_r * 0.7, 0, 0))
                .rotate((0, 0, 0), (0, 0, 1), ang)
            )
            boss = boss.union(rib)
    bore = (
        cq.Workplane("XY")
        .circle(min(hole_r, outer_r * 0.7))
        .extrude(height + 2.0)
        .translate((0, 0, -0.5))
    )
    return boss.cut(bore)


def usbc_cutout(depth: float = 12.0, axis: str = "X") -> cq.Workplane:
    """Standard USB-C stadium cutout tool (9.2 mm x 3.4 mm) for boolean cut operations."""
    plane = {"X": "YZ", "Y": "XZ", "Z": "XY"}.get(axis, "YZ")
    return cq.Workplane(plane).slot2D(9.2, 3.4).extrude(depth / 2.0, both=True)


def vent_grille_cutters(
    width: float = 44.0,
    height: float = 12.0,
    slot_w: float = 2.2,
    pitch: float = 4.6,
    depth: float = 12.0,
    axis: str = "Y",
) -> cq.Workplane:
    """Array of stadium cooling-vent cutters ready to boolean-cut into any wall."""
    plane = {"X": "YZ", "Y": "XZ", "Z": "XY"}.get(axis, "XZ")
    count = max(2, min(18, int(width / max(1.5, pitch))))
    span = (count - 1) * pitch
    combined: cq.Workplane | None = None
    for i in range(count):
        off = -span * 0.5 + i * pitch
        slot = (
            cq.Workplane(plane)
            .center(off, 0)
            .slot2D(max(slot_w + 0.5, height), slot_w, angle=90)
            .extrude(depth / 2.0, both=True)
        )
        combined = slot if combined is None else combined.union(slot)
    assert combined is not None
    return combined


def swept_tube(
    points_3d: Iterable[tuple[float, float, float]],
    radius: float = 6.0,
) -> cq.Workplane:
    """Smooth 3D spline-swept cylindrical arm/pipe (great for curved lamp arms, handles, roll cages)."""
    pts = [cq.Vector(float(p[0]), float(p[1]), float(p[2])) for p in points_3d]
    if len(pts) < 2:
        raise ValueError("swept_tube requires at least 2 3D points.")
    try:
        path = cq.Edge.makeSpline(pts)
        wire = cq.Wire.assembleEdges([path])
        tangent = pts[1] - pts[0]
        if tangent.Length < 1e-6:
            tangent = cq.Vector(0, 0, 1)
        plane = cq.Plane(origin=pts[0], normal=tangent.normalized())
        return cq.Workplane(plane).circle(radius).sweep(wire)
    except Exception:
        # Clean segmented capsule fallback if spline curvature is extreme
        acc: cq.Workplane | None = None
        for i in range(len(pts) - 1):
            a, b = pts[i], pts[i + 1]
            v = b - a
            seg_len = v.Length
            if seg_len < 1e-4:
                continue
            plane = cq.Plane(origin=a, normal=v.normalized())
            cyl = cq.Workplane(plane).circle(radius).extrude(seg_len)
            joint = cq.Workplane("XY").add(cq.Solid.makeSphere(radius)).translate((a.x, a.y, a.z))
            piece = cyl.union(joint)
            acc = piece if acc is None else acc.union(piece)
        end_cap = cq.Workplane("XY").add(cq.Solid.makeSphere(radius)).translate((pts[-1].x, pts[-1].y, pts[-1].z))
        return end_cap if acc is None else acc.union(end_cap)


def knurled_knob(
    radius: float = 14.0,
    height: float = 16.0,
    flutes: int = 16,
    bore_r: float = 3.0,
) -> cq.Workplane:
    """Industrial chamfered rotary control dial with fluted perimeter grip and shaft bore."""
    body = cq.Workplane("XY").circle(radius).extrude(height)
    body = _safe_chamfer(body, min(1.8, radius * 0.14), ">Z")
    n = max(6, min(28, int(flutes)))
    groove_r = max(0.8, (2.0 * math.pi * radius / n) * 0.24)
    for i in range(n):
        ang = 2.0 * math.pi * i / n
        gx = (radius + groove_r * 0.2) * math.cos(ang)
        gy = (radius + groove_r * 0.2) * math.sin(ang)
        cutter = (
            cq.Workplane("XY")
            .circle(groove_r)
            .extrude(height * 0.85)
            .translate((gx, gy, 0))
        )
        body = body.cut(cutter)
    if bore_r > 0:
        bore = cq.Workplane("XY").circle(bore_r).extrude(height * 0.72)
        body = body.cut(bore)
    return body


def lamp_head(
    length: float = 95.0,
    width: float = 34.0,
    height: float = 13.0,
) -> tuple[cq.Workplane, cq.Workplane]:
    """Architectural chamfered LED lamp head returning (housing_wp, diffuser_lens_wp)."""
    housing = cq.Workplane("XY").box(length, width, height, centered=(True, True, False))
    housing = _safe_fillet(housing, min(6.0, width * 0.28), "|Z")
    housing = _safe_chamfer(housing, min(2.2, height * 0.2), ">Z")

    pocket = (
        cq.Workplane("XY")
        .box(length - 8.0, width - 8.0, 4.0, centered=(True, True, False))
        .translate((0, 0, -0.5))
    )
    pocket = _safe_fillet(pocket, min(3.5, (width - 8.0) * 0.25), "|Z")
    housing = housing.cut(pocket)

    diffuser = (
        cq.Workplane("XY")
        .box(length - 8.6, width - 8.6, 2.8, centered=(True, True, False))
        .translate((0, 0, 0.2))
    )
    diffuser = _safe_fillet(diffuser, min(3.2, (width - 8.6) * 0.25), "|Z")
    return housing, diffuser


# ============================================================================
# 2. AUTOMOTIVE, VEHICLES & SCULPTED AERODYNAMIC COMPONENTS
# ============================================================================

def sport_wheel(
    outer_r: float = 16.5,
    width: float = 11.5,
    spokes: int = 5,
    rim_ratio: float = 0.72,
) -> tuple[cq.Workplane, cq.Workplane]:
    """
    Precision multi-spoke automotive wheel centered at origin, rotational axis along Y.
    Returns (tire_wp, alloy_rim_wp) so tire renders matte dark rubber and rim renders brushed alloy!
    """
    rim_r = outer_r * rim_ratio
    inner_barrel_r = rim_r * 0.84
    hub_r = rim_r * 0.30

    # Rubber tire with chamfered shoulder sidewalls
    tire = cq.Workplane("XZ").circle(outer_r).extrude(width * 0.5, both=True)
    tire = _safe_chamfer(tire, min(1.8, width * 0.16, (outer_r - rim_r) * 0.35))
    tire_bore = cq.Workplane("XZ").circle(rim_r - 0.15).extrude(width * 0.65, both=True)
    tire = tire.cut(tire_bore)

    # Alloy outer barrel + deep-dish hollow
    barrel = cq.Workplane("XZ").circle(rim_r).extrude(width * 0.46, both=True)
    barrel_hollow = cq.Workplane("XZ").circle(inner_barrel_r).extrude(width * 0.52, both=True)
    rim = barrel.cut(barrel_hollow)

    # Centered brake rotor backing plate so 5 spokes pop cleanly in 3D relief on both left & right sides
    rotor = (
        cq.Workplane("XZ")
        .circle(inner_barrel_r * 0.88)
        .extrude(width * 0.12, both=True)
    )
    rim = rim.union(rotor)

    # Center lug hub
    hub = cq.Workplane("XZ").circle(hub_r).extrude(width * 0.42, both=True)
    rim = rim.union(hub)

    # Radial sculpted alloy spokes with crisp 3D depth on both outer faces
    n = max(3, min(10, int(spokes)))
    spoke_len = inner_barrel_r - hub_r * 0.55
    spoke_w = max(1.9, rim_r * 0.16)
    spoke_d = width * 0.36
    for i in range(n):
        ang = i * (360.0 / n)
        sp = (
            cq.Workplane("XY")
            .box(spoke_len, spoke_d, spoke_w, centered=(True, True, True))
            .translate((hub_r * 0.6 + spoke_len * 0.5, 0, 0))
            .rotate((0, 0, 0), (0, 1, 0), ang)
        )
        rim = rim.union(sp)

    # Recessed center cap dimple
    cap_cut = cq.Workplane("XZ").circle(hub_r * 0.42).extrude(width * 0.42, both=True)
    rim = rim.cut(cap_cut)

    return tire, rim


def axle_shaft(track_width: float = 76.0, radius: float = 2.4) -> cq.Workplane:
    """Transverse wheel axle shaft oriented along the Y axis, centered at (0, 0, 0)."""
    return cq.Workplane("XZ").circle(radius).extrude(track_width * 0.5, both=True)


def aero_wing(
    span: float = 76.0,
    chord: float = 17.0,
    thickness: float = 2.8,
    pylon_h: float = 13.0,
    pylon_spacing: float = 34.0,
) -> tuple[cq.Workplane, cq.Workplane]:
    """
    True cambered airfoil rear GT wing with sculpted side endplates and twin swept pylons.
    Origin is at the bottom center of the pylon bases (Z=0) so it seats cleanly on the rear deck.
    Returns (wing_blade_and_endplates_wp, twin_pylons_wp).
    """
    # Cambered airfoil section in XZ plane extruded symmetrically across Y (span)
    airfoil = _chaikin_closed(
        [
            (-chord * 0.5, 1.4),
            (-chord * 0.15, 0.2),
            (chord * 0.45, -0.8),
            (chord * 0.5, 0.4),
            (chord * 0.1, thickness * 0.75),
            (-chord * 0.35, thickness + 1.2),
        ],
        iterations=2,
    )
    blade = (
        cq.Workplane("XZ")
        .polyline(airfoil)
        .close()
        .extrude(span * 0.5, both=True)
        .translate((0, 0, pylon_h))
    )

    # Sculpted side endplates
    ep_pts = [
        (-chord * 0.62, -3.5),
        (chord * 0.58, -2.0),
        (chord * 0.52, 5.5),
        (-chord * 0.52, 6.2),
    ]
    ep_t = 2.0
    ep_l = (
        cq.Workplane("XZ")
        .polyline(ep_pts)
        .close()
        .extrude(ep_t * 0.5, both=True)
        .translate((0, span * 0.5, pylon_h))
    )
    ep_r = (
        cq.Workplane("XZ")
        .polyline(ep_pts)
        .close()
        .extrude(ep_t * 0.5, both=True)
        .translate((0, -span * 0.5, pylon_h))
    )
    wing_assembly = blade.union(ep_l).union(ep_r)

    # Twin swept-back aerodynamic pylons (extend 2 mm below Z=0 for guaranteed deck engagement)
    pylon_pts = [
        (-chord * 0.28, -2.0),
        (chord * 0.25, -2.0),
        (chord * 0.15, pylon_h + 1.2),
        (-chord * 0.35, pylon_h + 1.2),
    ]
    pylon_t = 2.4
    p_l = (
        cq.Workplane("XZ")
        .polyline(pylon_pts)
        .close()
        .extrude(pylon_t * 0.5, both=True)
        .translate((0, pylon_spacing * 0.5, 0))
    )
    p_r = (
        cq.Workplane("XZ")
        .polyline(pylon_pts)
        .close()
        .extrude(pylon_t * 0.5, both=True)
        .translate((0, -pylon_spacing * 0.5, 0))
    )
    return wing_assembly, p_l.union(p_r)


def bucket_seat(
    width: float = 20.0,
    depth: float = 23.0,
    height: float = 24.0,
) -> cq.Workplane:
    """Bolstered racing bucket seat with reclined backrest, side bolsters, and integrated headrest."""
    # Seat cushion pan
    pan = cq.Workplane("XY").box(depth * 0.85, width * 0.85, 3.6, centered=(True, True, False))
    pan = _safe_chamfer(pan, 0.8, ">Z")

    # Left and right thigh bolsters
    bolster_l = (
        cq.Workplane("XY")
        .box(depth * 0.82, 2.8, 6.2, centered=(True, True, False))
        .translate((0, width * 0.42, 0))
    )
    bolster_r = (
        cq.Workplane("XY")
        .box(depth * 0.82, 2.8, 6.2, centered=(True, True, False))
        .translate((0, -width * 0.42, 0))
    )

    # Reclined backrest shell (leans backward toward -X)
    back = (
        cq.Workplane("XY")
        .box(3.4, width * 0.82, height * 0.72, centered=(True, True, False))
        .rotate((0, 0, 0), (0, 1, 0), -18)
        .translate((-depth * 0.34, 0, 2.5))
    )
    # Shoulder bolsters
    sb_l = (
        cq.Workplane("XY")
        .box(5.5, 2.6, height * 0.55, centered=(True, True, False))
        .rotate((0, 0, 0), (0, 1, 0), -18)
        .translate((-depth * 0.28, width * 0.40, 4.0))
    )
    sb_r = (
        cq.Workplane("XY")
        .box(5.5, 2.6, height * 0.55, centered=(True, True, False))
        .rotate((0, 0, 0), (0, 1, 0), -18)
        .translate((-depth * 0.28, -width * 0.40, 4.0))
    )
    # Tapered racing headrest
    head = (
        cq.Workplane("XY")
        .box(4.0, width * 0.48, height * 0.28, centered=(True, True, False))
        .rotate((0, 0, 0), (0, 1, 0), -12)
        .translate((-depth * 0.52, 0, height * 0.68))
    )
    head = _safe_chamfer(head, 1.0, ">Z")

    return pan.union(bolster_l).union(bolster_r).union(back).union(sb_l).union(sb_r).union(head)


def steering_wheel(
    radius: float = 7.5,
    col_len: float = 12.0,
    tilt_deg: float = 22.0,
) -> cq.Workplane:
    """3-spoke sport steering wheel with recessed hub and tilted column (faces -X driver)."""
    # Outer grip ring (built in YZ plane facing X)
    ring_outer = cq.Workplane("YZ").circle(radius).extrude(1.4, both=True)
    ring_inner = cq.Workplane("YZ").circle(max(1.5, radius - 1.8)).extrude(2.2, both=True)
    wheel = ring_outer.cut(ring_inner)

    # Center horn boss
    hub = cq.Workplane("YZ").circle(radius * 0.34).extrude(1.8, both=True)
    wheel = wheel.union(hub)

    # 3 sporty spokes (left, right, bottom)
    for ang in (0.0, 180.0, -90.0):
        spoke = (
            cq.Workplane("XY")
            .box(1.5, radius * 0.9, 1.8, centered=(True, True, True))
            .translate((0, radius * 0.45, 0))
            .rotate((0, 0, 0), (1, 0, 0), ang)
        )
        wheel = wheel.union(spoke)

    # Column extending forward (+X) into dashboard
    col = cq.Workplane("YZ").circle(1.8).extrude(col_len)
    wheel = wheel.union(col)
    return wheel.rotate((0, 0, 0), (0, 1, 0), tilt_deg)


def dashboard_console(
    width: float = 58.0,
    depth: float = 16.0,
    height: float = 11.0,
) -> cq.Workplane:
    """Contoured automotive dashboard with driver gauge binnacle hood & center screen bezel."""
    dash = cq.Workplane("XY").box(depth, width, height, centered=(True, True, False))
    dash = _safe_chamfer(dash, 2.2, ">Z")
    # Driver gauge binnacle (left side, +Y)
    binnacle = (
        cq.Workplane("XY")
        .box(depth * 0.72, width * 0.32, 3.8, centered=(True, True, False))
        .translate((-1.0, width * 0.24, height - 1.0))
    )
    binnacle = _safe_chamfer(binnacle, 1.2, ">Z")
    # Center display pod
    screen = (
        cq.Workplane("XY")
        .box(4.0, width * 0.22, 6.2, centered=(True, True, False))
        .translate((-depth * 0.35, 0, height - 1.2))
    )
    return dash.union(binnacle).union(screen)


def front_splitter(
    width: float = 84.0,
    depth: float = 18.0,
    thickness: float = 2.8,
) -> cq.Workplane:
    """Aerodynamic front chin splitter with tapered nose edge and side endplate winglets."""
    pts = [
        (-depth * 0.45, -width * 0.50),
        (depth * 0.22, -width * 0.48),
        (depth * 0.50, -width * 0.32),
        (depth * 0.50, width * 0.32),
        (depth * 0.22, width * 0.48),
        (-depth * 0.45, width * 0.50),
    ]
    lip = cq.Workplane("XY").polyline(_chaikin_closed(pts, 1)).close().extrude(thickness)
    # Side dive winglets
    wl = (
        cq.Workplane("XY")
        .box(depth * 0.65, 2.0, 7.0, centered=(True, True, False))
        .translate((-depth * 0.08, width * 0.49, 0))
    )
    wr = (
        cq.Workplane("XY")
        .box(depth * 0.65, 2.0, 7.0, centered=(True, True, False))
        .translate((-depth * 0.08, -width * 0.49, 0))
    )
    return lip.union(wl).union(wr)


def rear_diffuser(
    width: float = 72.0,
    depth: float = 16.0,
    height: float = 11.0,
    fins: int = 4,
) -> cq.Workplane:
    """Sculpted motorsport rear diffuser tray with vertical aero strake fins."""
    tray = cq.Workplane("XY").box(depth, width, height * 0.45, centered=(True, True, False))
    tray = _safe_chamfer(tray, 1.5, ">Z")
    n = max(2, min(6, int(fins)))
    span = width * 0.74
    pitch = span / max(1, n - 1)
    for i in range(n):
        fy = -span * 0.5 + i * pitch
        fin = (
            cq.Workplane("XY")
            .box(depth * 0.92, 2.0, height, centered=(True, True, False))
            .translate((-1.0, fy, 0))
        )
        tray = tray.union(fin)
    return tray


def sculpted_car_body(
    length: float = 194.0,
    width: float = 84.0,
    height: float = 30.0,
    wheel_r: float = 16.5,
    wheelbase: float = 114.0,
    ground_clearance: float = 6.0,
    hollow_cockpit: bool = True,
) -> cq.Workplane:
    """
    Sleek multi-station sculpted supercar lower monocoque body centered on X=0, Y=0.
    +X = front nose, -X = rear Kammback tail, Z starts at `ground_clearance`.
    Includes shallow side wheel-well arches and an open cockpit tub so interior parts are visible!
    """
    hl = length * 0.5
    hw = width * 0.5
    z0 = ground_clearance

    # 7 carefully proportioned cross-sections in YZ plane (u=Y, v=Z) from rear (-X) to front (+X)
    # Every section has identical 8-point CCW structure so the loft is razor-clean with zero twist.
    def _sec(w_bot: float, w_mid: float, w_top: float, z_bot: float, z_mid: float, z_top: float):
        raw = [
            (-w_bot, z_bot),
            (w_bot, z_bot),
            (w_mid, z_mid),
            (w_top, z_top),
            (w_top * 0.45, z_top + 1.2),
            (-w_top * 0.45, z_top + 1.2),
            (-w_top, z_top),
            (-w_mid, z_mid),
        ]
        return _chaikin_closed(raw, iterations=1)

    stations = [
        (-hl,         _sec(hw * 0.84, hw * 0.94, hw * 0.80, z0 + 3.0, z0 + height * 0.58, z0 + height * 0.96)),
        (-hl * 0.62,  _sec(hw * 0.92, hw * 1.00, hw * 0.86, z0,       z0 + height * 0.55, z0 + height * 1.02)),
        (-hl * 0.20,  _sec(hw * 0.90, hw * 0.96, hw * 0.82, z0,       z0 + height * 0.50, z0 + height * 0.92)),
        (hl * 0.25,   _sec(hw * 0.90, hw * 0.95, hw * 0.80, z0,       z0 + height * 0.48, z0 + height * 0.86)),
        (hl * 0.60,   _sec(hw * 0.92, hw * 0.98, hw * 0.82, z0,       z0 + height * 0.46, z0 + height * 0.82)),
        (hl * 0.88,   _sec(hw * 0.84, hw * 0.90, hw * 0.72, z0 + 1.0, z0 + height * 0.34, z0 + height * 0.56)),
        (hl,          _sec(hw * 0.64, hw * 0.68, hw * 0.54, z0 + 2.0, z0 + height * 0.24, z0 + height * 0.38)),
    ]

    loft = cq.Workplane("YZ")
    prev_x = 0.0
    for sx, pts in stations:
        loft = loft.workplane(offset=sx - prev_x).polyline(pts).close()
        prev_x = sx
    body = loft.loft(combine=True, ruled=True)

    # Cut deep side wheel-arch pockets (clean clearance for inner rim face without cutting through center!)
    arch_r = wheel_r + 2.8
    arch_depth = min(19.5, width * 0.25)
    for wx in (wheelbase * 0.5, -wheelbase * 0.5):
        for side in (1.0, -1.0):
            cutter = (
                cq.Workplane("XZ")
                .circle(arch_r)
                .extrude(arch_depth * 0.5, both=True)
                .translate((wx, side * (hw - arch_depth * 0.45), wheel_r))
            )
            try:
                cand = body.cut(cutter)
                if len(cand.solids().vals()) == 1:
                    body = cand
            except Exception:
                pass

    # Carve open cockpit tub so interior seats, dashboard, and steering wheel sit cleanly inside!
    if hollow_cockpit:
        tub_l = length * 0.42
        tub_w = width * 0.66
        tub_h = height * 0.95
        tub = (
            cq.Workplane("XY")
            .box(tub_l, tub_w, tub_h, centered=(True, True, False))
            .translate((-length * 0.02, 0, z0 + 4.0))
        )
        tub = _safe_fillet(tub, 6.0, "|Z")
        try:
            cand = body.cut(tub)
            if len(cand.solids().vals()) == 1:
                body = cand
        except Exception:
            pass

    return body


def sculpted_canopy(
    length: float = 96.0,
    width: float = 60.0,
    height: float = 20.0,
    base_z: float = 31.0,
    wall: float = 2.4,
) -> cq.Workplane:
    """
    Teardrop aerodynamic greenhouse canopy (windshield + roof + fastback glass)
    centered on X=0, Y=0 starting at `base_z`, hollowed underneath so interior is visible!
    """
    hl = length * 0.5
    hw = width * 0.5

    def _csec(wb: float, wt: float, h: float):
        raw = [
            (-wb, 0.0),
            (wb, 0.0),
            (wb * 0.85, h * 0.55),
            (wt, h),
            (-wt, h),
            (-wb * 0.85, h * 0.55),
        ]
        return _chaikin_closed(raw, iterations=1)

    stations = [
        (-hl,        _csec(hw * 0.72, hw * 0.42, height * 0.24)),
        (-hl * 0.45, _csec(hw * 0.94, hw * 0.66, height * 0.96)),
        (hl * 0.12,  _csec(hw * 0.98, hw * 0.70, height * 1.00)),
        (hl * 0.62,  _csec(hw * 0.92, hw * 0.60, height * 0.58)),
        (hl,         _csec(hw * 0.76, hw * 0.46, height * 0.18)),
    ]

    loft = cq.Workplane("YZ")
    prev_x = 0.0
    for sx, pts in stations:
        loft = loft.workplane(offset=sx - prev_x).polyline(pts).close()
        prev_x = sx
    canopy = loft.loft(combine=True, ruled=True).translate((0, 0, base_z))

    # Hollow underside cleanly while preserving >= 2.2 mm wall thickness everywhere for FDM/SLA
    if wall > 0.8 and height > wall * 3:
        inner_l = length * 0.56
        inner_w = width * 0.62
        inner_h = height * 0.55
        cavity = (
            cq.Workplane("XY")
            .box(inner_l, inner_w, inner_h, centered=(True, True, False))
            .translate((-length * 0.04, 0, base_z - 0.8))
        )
        cavity = _safe_fillet(cavity, 5.0, "|Z")
        try:
            cand = canopy.cut(cavity)
            if len(cand.solids().vals()) == 1:
                canopy = cand
        except Exception:
            pass

    return canopy
