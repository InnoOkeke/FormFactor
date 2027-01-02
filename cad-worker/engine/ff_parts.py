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


def car_accent_kit(
    width: float = 78.0,
    nose_x: float = 91.0,
    tail_x: float = -95.0,
    front_z: float = 17.5,
    rear_z: float = 25.0,
    exhaust_z: float = 9.5,
) -> tuple[cq.Workplane, cq.Workplane, cq.Workplane]:
    """
    Automotive detailing kit returning (headlights_wp, taillight_bar_wp, quad_exhaust_wp)
    in global car coordinates (+X front, -X rear).
    """
    hl_y = width * 0.30
    left_hl = (
        cq.Workplane("XY")
        .box(10.0, 14.0, 4.2, centered=(True, True, True))
        .rotate((0, 0, 0), (0, 0, 1), -12.0)
        .translate((nose_x - 7.0, hl_y, front_z))
    )
    right_hl = (
        cq.Workplane("XY")
        .box(10.0, 14.0, 4.2, centered=(True, True, True))
        .rotate((0, 0, 0), (0, 0, 1), 12.0)
        .translate((nose_x - 7.0, -hl_y, front_z))
    )
    headlights = left_hl.union(right_hl)

    taillight = (
        cq.Workplane("XY")
        .box(5.0, width * 0.72, 3.8, centered=(True, True, True))
        .translate((tail_x + 1.5, 0.0, rear_z))
    )

    exhausts: cq.Workplane | None = None
    for ey in (-14.0, -7.0, 7.0, 14.0):
        pipe = (
            cq.Workplane("YZ")
            .circle(2.5)
            .extrude(11.0)
            .translate((tail_x - 2.0, ey, exhaust_z))
        )
        bore = (
            cq.Workplane("YZ")
            .circle(1.5)
            .extrude(6.0)
            .translate((tail_x - 2.5, ey, exhaust_z))
        )
        tip = pipe.cut(bore)
        exhausts = tip if exhausts is None else exhausts.union(tip)
    assert exhausts is not None
    return headlights, taillight, exhausts


# ============================================================================
# 3. EVERYDAY, HOME, DESK, GAMING & CREATIVE GENERATORS (FOR EVERYONE!)
# ============================================================================

def fluted_planter(
    outer_r: float = 48.0,
    height: float = 96.0,
    wall: float = 4.2,
    ribs: int = 18,
    drainage_hole: bool = True,
) -> cq.Workplane:
    """
    Architectural fluted/ribbed ceramic-style planter or desk organizer (base at Z=0).
    """
    bot_r = outer_r * 0.82
    top_r = outer_r
    shell = (
        cq.Workplane("XY")
        .circle(bot_r)
        .workplane(offset=height)
        .circle(top_r)
        .loft(combine=True, ruled=True)
    )
    n = max(8, min(28, int(ribs)))
    rib_r = max(2.2, (2.0 * math.pi * outer_r / n) * 0.34)
    for i in range(n):
        ang = 2.0 * math.pi * i / n
        p0 = (bot_r * math.cos(ang), bot_r * math.sin(ang), 2.5)
        p1 = (top_r * math.cos(ang), top_r * math.sin(ang), height - 2.5)
        rib = swept_tube([p0, p1], radius=rib_r)
        shell = shell.union(rib)

    # Smooth top lip collar
    collar = (
        cq.Workplane("XY")
        .circle(top_r + rib_r * 0.35)
        .extrude(5.0)
        .translate((0, 0, height - 5.0))
    )
    shell = shell.union(collar)
    shell = _safe_chamfer(shell, 1.4, ">Z")

    # Inner hollow cavity
    cavity = (
        cq.Workplane("XY")
        .circle(max(8.0, bot_r - wall))
        .workplane(offset=height - wall + 2.0)
        .circle(max(10.0, top_r - wall))
        .loft(combine=True, ruled=True)
        .translate((0, 0, wall))
    )
    shell = shell.cut(cavity)

    if drainage_hole:
        hole = cq.Workplane("XY").circle(max(3.0, outer_r * 0.1)).extrude(wall + 4.0)
        shell = shell.cut(hole)

    return shell


def ergonomic_mug(
    outer_r: float = 41.0,
    height: float = 94.0,
    wall: float = 4.2,
    handle_reach: float = 28.0,
) -> cq.Workplane:
    """Modern chamfered coffee mug / tumbler with smooth 3D spline-swept handle (base at Z=0)."""
    cup = cq.Workplane("XY").circle(outer_r).extrude(height)
    cup = _safe_chamfer(cup, 2.2, "<Z")
    cup = _safe_chamfer(cup, 1.2, ">Z")

    # Swept ergonomic C-handle anchored securely into the +X mug wall
    h_pts = [
        (outer_r - 2.5, 0.0, height * 0.74),
        (outer_r + handle_reach * 0.72, 0.0, height * 0.76),
        (outer_r + handle_reach, 0.0, height * 0.50),
        (outer_r + handle_reach * 0.68, 0.0, height * 0.25),
        (outer_r - 2.5, 0.0, height * 0.27),
    ]
    handle = swept_tube(h_pts, radius=max(4.5, wall * 1.25))
    mug = cup.union(handle)

    cavity = (
        cq.Workplane("XY")
        .circle(max(10.0, outer_r - wall))
        .extrude(height - wall + 2.0)
        .translate((0, 0, wall))
    )
    return mug.cut(cavity)


def headset_stand(
    base_r: float = 58.0,
    height: float = 225.0,
    cradle_w: float = 54.0,
) -> cq.Workplane:
    """Weighted architectural gaming / studio headphone stand with curved neck and headband cradle."""
    base = cq.Workplane("XY").circle(base_r).extrude(14.0)
    base = _safe_chamfer(base, 3.0, ">Z")

    neck = swept_tube(
        [
            (-base_r * 0.35, 0.0, 10.0),
            (-base_r * 0.42, 0.0, height * 0.45),
            (-base_r * 0.12, 0.0, height * 0.82),
            (6.0, 0.0, height - 14.0),
        ],
        radius=8.5,
    )
    stand = base.union(neck)

    # Contoured curved headband cradle on top
    cradle = (
        cq.Workplane("XY")
        .box(38.0, cradle_w, 12.0, centered=(True, True, False))
        .translate((8.0, 0.0, height - 18.0))
    )
    cradle = _safe_fillet(cradle, 6.0, "|Z")
    lip_l = (
        cq.Workplane("XY")
        .box(38.0, 6.0, 18.0, centered=(True, True, False))
        .translate((8.0, cradle_w * 0.5 - 3.0, height - 16.0))
    )
    lip_r = (
        cq.Workplane("XY")
        .box(38.0, 6.0, 18.0, centered=(True, True, False))
        .translate((8.0, -cradle_w * 0.5 + 3.0, height - 16.0))
    )
    stand = stand.union(cradle).union(lip_l).union(lip_r)
    return stand


def phone_dock(
    width: float = 82.0,
    depth: float = 92.0,
    angle_deg: float = 65.0,
    wall: float = 5.0,
    cable_slot: bool = True,
) -> cq.Workplane:
    """Weighted angled smartphone/tablet desk dock with front retention lip and charging cable channel."""
    base = cq.Workplane("XY").box(depth, width, 12.0, centered=(True, True, False))
    base = _safe_fillet(base, 6.0, "|Z")
    base = _safe_chamfer(base, 1.8, ">Z")

    tilt = max(45.0, min(80.0, float(angle_deg)))
    back_h = 105.0
    backrest = (
        cq.Workplane("XY")
        .box(wall * 1.4, width * 0.88, back_h, centered=(True, True, False))
        .rotate((0, 0, 0), (0, 1, 0), -(90.0 - tilt))
        .translate((-depth * 0.08, 0.0, 8.0))
    )
    backrest = _safe_fillet(backrest, 4.0, "|X")

    ledge = (
        cq.Workplane("XY")
        .box(18.0, width * 0.88, 12.0, centered=(True, True, False))
        .translate((depth * 0.24, 0.0, 10.0))
    )
    front_lip = (
        cq.Workplane("XY")
        .box(5.0, width * 0.88, 22.0, centered=(True, True, False))
        .translate((depth * 0.34, 0.0, 10.0))
    )

    dock = base.union(backrest).union(ledge).union(front_lip)

    if cable_slot:
        slot = (
            cq.Workplane("XY")
            .box(depth * 0.72, 16.0, 26.0, centered=(True, True, False))
            .translate((depth * 0.14, 0.0, 0.0))
        )
        dock = dock.cut(slot)

    return dock


def smart_speaker(
    radius: float = 52.0,
    height: float = 128.0,
    grille_rings: int = 8,
) -> tuple[cq.Workplane, cq.Workplane]:
    """
    Modern tapered architectural smart speaker returning (body_wp, top_control_cap_wp).
    """
    body = (
        cq.Workplane("XY")
        .circle(radius)
        .workplane(offset=height * 0.88)
        .circle(radius * 0.90)
        .loft(combine=True, ruled=True)
    )
    body = _safe_chamfer(body, 2.5, "<Z")

    # Recessed acoustic grille grooves around the mid-section
    n = max(4, min(14, int(grille_rings)))
    z_start = height * 0.16
    z_span = height * 0.56
    for i in range(n):
        gz = z_start + (z_span * i / max(1, n - 1))
        frac = gz / (height * 0.88)
        r_at_z = radius * (1.0 - 0.10 * frac)
        outer_ring = cq.Workplane("XY").circle(r_at_z + 2.0).extrude(2.0).translate((0, 0, gz))
        inner_core = cq.Workplane("XY").circle(r_at_z - 1.6).extrude(2.4).translate((0, 0, gz - 0.2))
        body = body.cut(outer_ring.cut(inner_core))

    top_cap = (
        cq.Workplane("XY")
        .circle(radius * 0.89)
        .extrude(height * 0.13)
        .translate((0, 0, height * 0.86))
    )
    top_cap = _safe_chamfer(top_cap, 3.0, ">Z")
    # Recessed touch indicator ring on top
    ring_cut = (
        cq.Workplane("XY")
        .circle(radius * 0.52)
        .circle(radius * 0.44)
        .extrude(2.0)
        .translate((0, 0, height * 0.99 - 1.6))
    )
    top_cap = top_cap.cut(ring_cut)
    return body, top_cap


def drone_frame(
    arm_span: float = 168.0,
    body_w: float = 44.0,
    body_l: float = 76.0,
    arm_w: float = 10.0,
    thickness: float = 5.0,
) -> cq.Workplane:
    """X-frame quadcopter chassis with chamfered avionics bay, 4 motor mounts, and prop guards (base at Z=0)."""
    core = cq.Workplane("XY").box(body_l, body_w, thickness * 2.6, centered=(True, True, False))
    core = _safe_fillet(core, 8.0, "|Z")
    core = _safe_chamfer(core, 2.0, ">Z")

    half = arm_span * 0.5
    frame = core
    for sx in (1.0, -1.0):
        for sy in (1.0, -1.0):
            mx, my = sx * half * 0.72, sy * half * 0.72
            arm_len = math.hypot(mx, my)
            ang = math.degrees(math.atan2(my, mx))
            arm = (
                cq.Workplane("XY")
                .box(arm_len, arm_w, thickness, centered=(True, True, False))
                .translate((arm_len * 0.5, 0.0, 2.0))
                .rotate((0, 0, 0), (0, 0, 1), ang)
            )
            motor_cup = (
                cq.Workplane("XY")
                .circle(9.5)
                .extrude(thickness + 7.0)
                .translate((mx, my, 1.0))
            )
            guard_outer = cq.Workplane("XY").circle(36.0).extrude(6.5).translate((mx, my, 3.0))
            guard_inner = cq.Workplane("XY").circle(32.5).extrude(8.5).translate((mx, my, 2.0))
            guard = guard_outer.cut(guard_inner)
            frame = frame.union(arm).union(motor_cup).union(guard)

    return frame


def drone_propeller(
    radius: float = 30.0,
    blades: int = 3,
    hub_r: float = 4.5,
) -> cq.Workplane:
    """Pitched multi-blade quadcopter rotor centered at origin (Z=0 hub bottom)."""
    prop = cq.Workplane("XY").circle(hub_r).extrude(5.5)
    prop = _safe_chamfer(prop, 1.2, ">Z")
    n = max(2, min(4, int(blades)))
    for i in range(n):
        ang = i * (360.0 / n)
        blade = (
            cq.Workplane("XY")
            .box(radius - hub_r * 0.5, 6.2, 1.8, centered=(True, True, True))
            .rotate((0, 0, 0), (1, 0, 0), 16.0)
            .translate((hub_r * 0.5 + (radius - hub_r * 0.5) * 0.5, 0.0, 2.8))
            .rotate((0, 0, 0), (0, 0, 1), ang)
        )
        prop = prop.union(blade)
    return prop


def threaded_jar(
    radius: float = 40.0,
    height: float = 80.0,
    wall: float = 3.4,
    lid_height: float = 16.0,
) -> tuple[cq.Workplane, cq.Workplane]:
    """Matching cylindrical storage jar and fluted tactile grip lid returning (jar_wp, lid_wp)."""
    jar = cq.Workplane("XY").circle(radius).extrude(height - lid_height + 6.0)
    jar = _safe_chamfer(jar, 2.0, "<Z")
    neck = (
        cq.Workplane("XY")
        .circle(radius - wall * 0.75)
        .extrude(8.0)
        .translate((0, 0, height - lid_height + 5.0))
    )
    jar = jar.union(neck)
    jar_cav = (
        cq.Workplane("XY")
        .circle(max(8.0, radius - wall * 1.4))
        .extrude(height - lid_height + 12.0)
        .translate((0, 0, wall))
    )
    jar = jar.cut(jar_cav)

    lid = knurled_knob(radius=radius + 1.0, height=lid_height, flutes=20, bore_r=0.0)
    lid_pocket = (
        cq.Workplane("XY")
        .circle(radius - wall * 0.65)
        .extrude(lid_height - 4.0)
        .translate((0, 0, -0.5))
    )
    lid = lid.cut(lid_pocket).translate((0, 0, height - lid_height + 2.0))
    return jar, lid


def spur_gear(
    pitch_r: float = 26.0,
    teeth: int = 18,
    thickness: float = 8.0,
    bore_r: float = 5.0,
) -> cq.Workplane:
    """Toothed mechanical spur gear with central shaft bore and circular lightening holes (base at Z=0)."""
    n = max(8, min(48, int(teeth)))
    mod = (2.0 * pitch_r) / n
    root_r = max(bore_r + 3.0, pitch_r - 1.15 * mod)
    tip_r = pitch_r + 0.95 * mod

    pts: list[tuple[float, float]] = []
    step = (2.0 * math.pi) / n
    for i in range(n):
        a0 = i * step
        pts.append((root_r * math.cos(a0), root_r * math.sin(a0)))
        pts.append((root_r * math.cos(a0 + step * 0.18), root_r * math.sin(a0 + step * 0.18)))
        pts.append((tip_r * math.cos(a0 + step * 0.30), tip_r * math.sin(a0 + step * 0.30)))
        pts.append((tip_r * math.cos(a0 + step * 0.56), tip_r * math.sin(a0 + step * 0.56)))
        pts.append((root_r * math.cos(a0 + step * 0.68), root_r * math.sin(a0 + step * 0.68)))

    gear = cq.Workplane("XY").polyline(pts).close().extrude(thickness)
    if bore_r > 0:
        gear = gear.cut(cq.Workplane("XY").circle(bore_r).extrude(thickness + 2.0).translate((0, 0, -1.0)))

    if root_r - bore_r > 11.0:
        hole_ring_r = (root_r + bore_r) * 0.52
        hole_r = min(4.5, (root_r - bore_r) * 0.24)
        for j in range(6):
            ang = j * (math.pi / 3.0)
            hx, hy = hole_ring_r * math.cos(ang), hole_ring_r * math.sin(ang)
            gear = gear.cut(
                cq.Workplane("XY").circle(hole_r).extrude(thickness + 2.0).translate((hx, hy, -1.0))
            )

    return gear


# ============================================================================
# 4. INTERACTIVE FARM TRACTOR & MULTI-PART BICYCLE KITS
# ============================================================================

def tractor_wheel(
    outer_r: float = 30.0,
    width: float = 19.0,
    lugs: int = 14,
    rim_ratio: float = 0.56,
) -> tuple[cq.Workplane, cq.Workplane]:
    """
    Chunky lugged agricultural tractor wheel centered at origin, rotational axis along Y.
    Returns (tire_wp, rim_wp) with rugged perimeter tread blocks and deep-dish steel rim.
    """
    rim_r = outer_r * rim_ratio
    carcass_r = outer_r - 2.4

    tire = cq.Workplane("XZ").circle(carcass_r).extrude(width * 0.5, both=True)
    tire = _safe_chamfer(tire, min(2.0, width * 0.12))
    tire = tire.cut(cq.Workplane("XZ").circle(rim_r - 0.3).extrude(width * 0.65, both=True))

    # Rugged radial tractor tread lugs around the tire circumference
    n = max(8, min(20, int(lugs)))
    lug_len = max(3.2, (2.0 * math.pi * carcass_r / n) * 0.34)
    for i in range(n):
        ang = i * (360.0 / n)
        lug = (
            cq.Workplane("XY")
            .box(lug_len, width * 0.94, 3.6, centered=(True, True, True))
            .translate((0.0, 0.0, carcass_r + 1.0))
            .rotate((0, 0, 0), (0, 1, 0), ang)
        )
        tire = tire.union(lug)

    # Industrial deep-dish steel rim with recessed hub + lug bolts
    rim = cq.Workplane("XZ").circle(rim_r).extrude(width * 0.44, both=True)
    dish = cq.Workplane("XZ").circle(rim_r * 0.78).extrude(width * 0.24, both=True)
    rim = rim.cut(dish.translate((0, width * 0.22, 0))).cut(dish.translate((0, -width * 0.22, 0)))
    hub = cq.Workplane("XZ").circle(rim_r * 0.34).extrude(width * 0.48, both=True)
    rim = rim.union(hub)
    for j in range(6):
        ang = j * (math.pi / 3.0)
        bx = rim_r * 0.56 * math.cos(ang)
        bz = rim_r * 0.56 * math.sin(ang)
        bolt = cq.Workplane("XZ").circle(1.3).extrude(width * 0.34, both=True).translate((bx, 0, bz))
        rim = rim.union(bolt)
    return tire, rim


def tractor_chassis_kit(
    length: float = 152.0,
    width: float = 52.0,
    chassis_z: float = 19.0,
    rear_wheel_r: float = 31.0,
    front_wheel_r: float = 20.5,
) -> tuple[cq.Workplane, cq.Workplane, cq.Workplane, cq.Workplane, cq.Workplane, cq.Workplane]:
    """
    AcreOS-style agricultural tractor lower body & hood kit (+X = front, Z=0 ground).
    Returns (chassis_steps_fenders_wp, blue_hood_wp, grille_wp, headlights_wp, exhaust_wp, front_weights_wp).
    """
    # 1. Dark charcoal frame rails + rear wheel fenders + side access steps
    chassis = (
        cq.Workplane("XY")
        .box(length * 0.86, width * 0.62, 16.0, centered=(True, True, False))
        .translate((0.0, 0.0, chassis_z))
    )
    # Rear fenders arching over the giant rear wheels (-X)
    rear_x = -length * 0.28
    for side in (1.0, -1.0):
        fy = side * (width * 0.58)
        fender_top = (
            cq.Workplane("XY")
            .box(rear_wheel_r * 1.45, 22.0, 4.5, centered=(True, True, False))
            .translate((rear_x, fy, rear_wheel_r * 2.0 + 3.0))
        )
        fender_front = (
            cq.Workplane("XY")
            .box(5.0, 22.0, 18.0, centered=(True, True, False))
            .rotate((0, 0, 0), (0, 1, 0), 22.0)
            .translate((rear_x + rear_wheel_r * 0.72, fy, rear_wheel_r * 2.0 - 11.0))
        )
        # Side boarding steps
        step1 = (
            cq.Workplane("XY")
            .box(16.0, 8.0, 2.5, centered=(True, True, False))
            .translate((-2.0, side * (width * 0.44), chassis_z - 4.0))
        )
        step2 = (
            cq.Workplane("XY")
            .box(16.0, 8.0, 2.5, centered=(True, True, False))
            .translate((-2.0, side * (width * 0.40), chassis_z + 4.0))
        )
        chassis = chassis.union(fender_top).union(fender_front).union(step1).union(step2)

    # 2. Iconic beveled tractor engine hood (+X forward)
    hood_l = length * 0.44
    hood_w = width * 0.72
    hood_h = 30.0
    hood_x = length * 0.20
    hood = (
        cq.Workplane("XY")
        .box(hood_l, hood_w, hood_h, centered=(True, True, False))
        .translate((hood_x, 0.0, chassis_z + 13.0))
    )
    hood = _safe_chamfer(hood, 3.2, ">Z")

    # 3. Front radiator grille + side louver vents
    grille_x = hood_x + hood_l * 0.5 + 1.0
    grille = (
        cq.Workplane("XY")
        .box(4.0, hood_w * 0.78, hood_h * 0.66, centered=(True, True, False))
        .translate((grille_x, 0.0, chassis_z + 16.0))
    )

    # 4. Dual front LED headlights
    hl_z = chassis_z + 13.0 + hood_h - 6.0
    hl_l = cq.Workplane("XY").box(4.5, 9.5, 4.8, centered=(True, True, True)).translate((grille_x + 1.2, hood_w * 0.28, hl_z))
    hl_r = cq.Workplane("XY").box(4.5, 9.5, 4.8, centered=(True, True, True)).translate((grille_x + 1.2, -hood_w * 0.28, hl_z))
    headlights = hl_l.union(hl_r)

    # 5. Tall vertical side exhaust stack with curved tip
    ex_x = hood_x - hood_l * 0.26
    ex_y = hood_w * 0.5 + 4.5
    exhaust = swept_tube(
        [
            (ex_x, ex_y - 3.5, chassis_z + 18.0),
            (ex_x, ex_y, chassis_z + 24.0),
            (ex_x, ex_y, chassis_z + 78.0),
            (ex_x - 5.0, ex_y + 3.0, chassis_z + 86.0),
        ],
        radius=3.4,
    )

    # 6. Front cast-iron ballast weights
    weights = (
        cq.Workplane("XY")
        .box(16.0, width * 0.66, 15.0, centered=(True, True, False))
        .translate((hood_x + hood_l * 0.5 + 9.0, 0.0, chassis_z + 1.0))
    )
    weights = _safe_chamfer(weights, 1.5, ">Z")

    return chassis, hood, grille, headlights, exhaust, weights


def tractor_cab_kit(
    length: float = 54.0,
    width: float = 54.0,
    height: float = 50.0,
    cab_x: float = -24.0,
    base_z: float = 40.0,
) -> tuple[cq.Workplane, cq.Workplane, cq.Workplane, cq.Workplane]:
    """
    Panoramic glazed tractor cab with ROPS pillars, tinted glass, overhanging white roof,
    and top amber beacon. Returns (cab_frame_wp, cab_glass_wp, cab_roof_wp, amber_beacon_wp).
    """
    hl = length * 0.5
    hw = width * 0.5

    # 4 corner ROPS pillars + lower sill frame
    sill = (
        cq.Workplane("XY")
        .box(length, width, 6.0, centered=(True, True, False))
        .translate((cab_x, 0.0, base_z))
    )
    frame = sill
    for sx in (-1.0, 1.0):
        for sy in (-1.0, 1.0):
            pillar = (
                cq.Workplane("XY")
                .box(4.2, 4.2, height, centered=(True, True, False))
                .translate((cab_x + sx * (hl - 2.4), sy * (hw - 2.4), base_z + 4.0))
            )
            frame = frame.union(pillar)

    # Translucent tinted panoramic greenhouse shell (hollowed inside so driver seat & steering wheel are clearly visible!)
    glass_outer = (
        cq.Workplane("XY")
        .box(length - 2.5, width - 2.5, height - 4.0, centered=(True, True, False))
        .translate((cab_x, 0.0, base_z + 5.0))
    )
    glass_inner = (
        cq.Workplane("XY")
        .box(length - 8.0, width - 8.0, height, centered=(True, True, False))
        .translate((cab_x, 0.0, base_z + 3.0))
    )
    cab_glass = glass_outer.cut(glass_inner)

    # Crisp overhanging cab roof with subtle bevel
    roof = (
        cq.Workplane("XY")
        .box(length + 8.0, width + 6.0, 7.5, centered=(True, True, False))
        .translate((cab_x + 1.0, 0.0, base_z + height + 1.0))
    )
    roof = _safe_chamfer(roof, 2.2, ">Z")

    # Amber safety warning beacon on roof top
    beacon = (
        cq.Workplane("XY")
        .circle(3.8)
        .extrude(8.5)
        .translate((cab_x + hl * 0.45, hw * 0.52, base_z + height + 8.0))
    )
    beacon = _safe_chamfer(beacon, 1.2, ">Z")

    return frame, cab_glass, roof, beacon


def bike_wheel(
    outer_r: float = 34.0,
    tire_r: float = 3.2,
    spokes: int = 12,
) -> tuple[cq.Workplane, cq.Workplane, cq.Workplane]:
    """
    Precision bicycle wheel centered at origin, rotational axis along Y.
    Returns (tire_wp, alloy_rim_spokes_wp, brake_disc_wp).
    """
    rim_outer_r = outer_r - tire_r * 0.9
    rim_inner_r = rim_outer_r - 2.6

    # Rubber pneumatic tire ring with chamfered profile
    tire = (
        cq.Workplane("XZ")
        .circle(outer_r)
        .circle(rim_outer_r - 0.3)
        .extrude(tire_r * 1.1, both=True)
    )
    tire = _safe_chamfer(tire, min(1.3, tire_r * 0.38))

    # Alloy hoop rim + central hub + radial spokes
    rim = (
        cq.Workplane("XZ")
        .circle(rim_outer_r)
        .circle(rim_inner_r)
        .extrude(tire_r * 0.85, both=True)
    )
    hub = cq.Workplane("XZ").circle(4.2).extrude(5.5, both=True)
    rim = rim.union(hub)

    n = max(6, min(18, int(spokes)))
    spoke_len = rim_inner_r - 2.5
    for i in range(n):
        ang = i * (360.0 / n)
        sp = (
            cq.Workplane("XY")
            .box(spoke_len, 1.3, 1.3, centered=(True, True, True))
            .translate((3.0 + spoke_len * 0.5, 0.0, 0.0))
            .rotate((0, 0, 0), (0, 1, 0), ang)
        )
        rim = rim.union(sp)

    # Left-side stainless disc brake rotor
    disc = (
        cq.Workplane("XZ")
        .circle(outer_r * 0.30)
        .circle(4.0)
        .extrude(0.9, both=True)
        .translate((0.0, 4.6, 0.0))
    )
    return tire, rim, disc


def bike_frame_kit(
    wheelbase: float = 108.0,
    wheel_r: float = 34.0,
) -> tuple[cq.Workplane, cq.Workplane, cq.Workplane, cq.Workplane, cq.Workplane, cq.Workplane]:
    """
    Complete multi-part road/gravel bicycle chassis kit (+X = front, Z=0 ground).
    Front & rear wheel centers sit at (+wheelbase/2, 0, wheel_r) and (-wheelbase/2, 0, wheel_r).
    Returns (diamond_frame_wp, front_fork_wp, handlebar_stem_wp, saddle_post_wp, crank_pedals_wp, chain_drive_wp).
    """
    front_x = wheelbase * 0.5
    rear_x = -wheelbase * 0.5
    bb_x = -8.0
    bb_z = wheel_r - 5.5
    seat_top = (-22.0, 0.0, wheel_r + 44.0)
    head_top = (front_x - 17.0, 0.0, wheel_r + 46.0)
    head_bot = (front_x - 12.0, 0.0, wheel_r + 28.0)

    # 1. Classic tubular diamond frame (top tube, down tube, seat tube, head tube, stays, bottom bracket)
    tubes = [
        swept_tube([(bb_x, 0, bb_z), seat_top], radius=2.6),
        swept_tube([(bb_x, 0, bb_z), head_bot], radius=2.9),
        swept_tube([seat_top, head_top], radius=2.5),
        swept_tube([head_bot, head_top], radius=3.1),
        # Twin rear chainstays & seatstays straddling the rear wheel cleanly!
        swept_tube([(bb_x, 4.5, bb_z), (rear_x, 7.2, wheel_r)], radius=1.9),
        swept_tube([(bb_x, -4.5, bb_z), (rear_x, -7.2, wheel_r)], radius=1.9),
        swept_tube([(seat_top[0], 3.0, seat_top[2] - 4.0), (rear_x, 7.2, wheel_r)], radius=1.7),
        swept_tube([(seat_top[0], -3.0, seat_top[2] - 4.0), (rear_x, -7.2, wheel_r)], radius=1.7),
    ]
    frame = cq.Workplane("XZ").circle(4.6).extrude(6.5, both=True).translate((bb_x, 0, bb_z))
    for t in tubes:
        frame = frame.union(t)

    # 2. Front steering fork (twin blades + steerer crown)
    crown = (head_bot[0] + 1.5, 0.0, head_bot[2] - 2.0)
    fork_l = swept_tube([crown, (crown[0] + 2.0, 7.0, crown[2] - 4.0), (front_x, 7.2, wheel_r)], radius=2.0)
    fork_r = swept_tube([crown, (crown[0] + 2.0, -7.0, crown[2] - 4.0), (front_x, -7.2, wheel_r)], radius=2.0)
    steerer = swept_tube([crown, (head_top[0] - 1.5, 0.0, head_top[2] + 9.0)], radius=2.3)
    front_fork = fork_l.union(fork_r).union(steerer)

    # 3. Stem + sport handlebars + grips
    stem_top = (head_top[0] - 1.5, 0.0, head_top[2] + 9.0)
    bar_c = (stem_top[0] + 10.5, 0.0, stem_top[2] + 1.5)
    stem = swept_tube([stem_top, bar_c], radius=2.2)
    bar = swept_tube(
        [
            (bar_c[0] - 5.0, -25.0, bar_c[2] + 1.0),
            (bar_c[0], -12.0, bar_c[2]),
            bar_c,
            (bar_c[0], 12.0, bar_c[2]),
            (bar_c[0] - 5.0, 25.0, bar_c[2] + 1.0),
        ],
        radius=2.1,
    )
    handlebar = stem.union(bar)

    # 4. Seatpost + contoured racing saddle
    post_top = (seat_top[0] - 3.5, 0.0, seat_top[2] + 15.0)
    post = swept_tube([seat_top, post_top], radius=2.1)
    saddle_body = (
        cq.Workplane("XY")
        .box(24.0, 11.5, 4.2, centered=(True, True, False))
        .translate((post_top[0] + 1.5, 0.0, post_top[2]))
    )
    saddle_body = _safe_fillet(saddle_body, 4.0, "|Z")
    saddle = post.union(saddle_body)

    # 5. Crankset (chainring + dual crank arms + flat pedals) centered on bottom bracket
    chainring = (
        cq.Workplane("XZ")
        .circle(11.5)
        .circle(4.5)
        .extrude(1.4, both=True)
        .translate((bb_x, -6.5, bb_z))
    )
    crank_r = (
        cq.Workplane("XY")
        .box(3.5, 2.2, 16.0, centered=(True, True, False))
        .translate((bb_x, -8.5, bb_z))
    )
    pedal_r = (
        cq.Workplane("XY")
        .box(9.5, 7.5, 2.4, centered=(True, True, True))
        .translate((bb_x, -13.0, bb_z + 15.5))
    )
    crank_l = (
        cq.Workplane("XY")
        .box(3.5, 2.2, 16.0, centered=(True, True, False))
        .translate((bb_x, 8.5, bb_z - 16.0))
    )
    pedal_l = (
        cq.Workplane("XY")
        .box(9.5, 7.5, 2.4, centered=(True, True, True))
        .translate((bb_x, 13.0, bb_z - 15.5))
    )
    crank_axle = cq.Workplane("XZ").circle(2.4).extrude(9.5, both=True).translate((bb_x, 0, bb_z))
    crank_pedals = chainring.union(crank_r).union(pedal_r).union(crank_l).union(pedal_l).union(crank_axle)

    # 6. Drive chain loop + rear cassette sprocket
    cassette = cq.Workplane("XZ").circle(6.8).extrude(2.2, both=True).translate((rear_x, -6.5, wheel_r))
    chain_top = swept_tube([(bb_x, -6.5, bb_z + 10.5), (rear_x, -6.5, wheel_r + 6.0)], radius=1.2)
    chain_bot = swept_tube([(bb_x, -6.5, bb_z - 10.5), (rear_x, -6.5, wheel_r - 6.0)], radius=1.2)
    chain_drive = cassette.union(chain_top).union(chain_bot)

    return frame, front_fork, handlebar, saddle, crank_pedals, chain_drive


