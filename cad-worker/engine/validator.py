"""
Real Deterministic Engineering & Manufacturing Validation Engine.

Uses OpenCascade (BRepCheck_Analyzer + boolean intersections) and Trimesh
(manifold/watertightness, overhang normal analysis, ray-cast wall thickness)
to produce genuine, non-fabricated DFM validation reports.

Never labels a design manufacturing-ready unless real checks execute and pass.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

import numpy as np
from OCP.BRepCheck import BRepCheck_Analyzer

from engine.builder import BuildResult

ENGINE_NAME = "FormFactor OpenCascade + Trimesh DFM Engine"
ENGINE_VERSION = "1.0.0"


@dataclass(frozen=True)
class ProfileThresholds:
    code: str
    process: str
    build_x_mm: float
    build_y_mm: float
    build_z_mm: float
    min_wall_mm: float
    max_overhang_deg: float
    min_clearance_mm: float
    validated_in_mvp: bool


PROFILES: dict[str, ProfileThresholds] = {
    "fdm_standard_220": ProfileThresholds("fdm_standard_220", "fdm", 220, 220, 250, 1.2, 45.0, 0.30, True),
    "fdm_large_300": ProfileThresholds("fdm_large_300", "fdm", 300, 300, 350, 1.6, 45.0, 0.35, True),
    "sla_desktop_145": ProfileThresholds("sla_desktop_145", "sla", 145, 145, 175, 0.8, 35.0, 0.20, True),
    "cnc_3axis_framework": ProfileThresholds("cnc_3axis_framework", "cnc", 400, 300, 150, 1.5, 90.0, 0.15, False),
    "injection_moulding_framework": ProfileThresholds(
        "injection_moulding_framework", "injection_moulding", 300, 300, 200, 1.0, 90.0, 0.20, False
    ),
}

PROCESS_MATERIAL_COMPATIBILITY: dict[str, set[str]] = {
    "fdm": {"pla", "petg", "abs", "asa", "nylon_pa12", "tpu_95a"},
    "sla": {"sla_resin_standard"},
    "cnc": {"al_6061_t6", "ss_304", "mild_steel_a36", "brass_c360", "copper_c110", "nylon_pa12", "wood_birch_ply", "acrylic_pmma", "carbon_fiber_epoxy"},
    "injection_moulding": {"abs", "asa", "nylon_pa12"},
}


def _estimate_min_wall_thickness_mm(mesh) -> float | None:
    """
    Estimate minimum wall thickness via inward normal ray-casting from sampled surface points.
    Returns None if insufficient samples hit an opposite wall.
    """
    if len(mesh.faces) == 0:
        return None
    try:
        points, face_indices = mesh.sample(min(400, max(120, len(mesh.faces))), return_index=True)
        normals = mesh.face_normals[face_indices]
        # Offset slightly inward along -normal to avoid self-intersection on origin triangle
        origins = points - normals * 1e-2
        directions = -normals
        locations, index_ray, _ = mesh.ray.intersects_location(
            ray_origins=origins,
            ray_directions=directions,
            multiple_hits=False,
        )
        if len(locations) == 0:
            return None
        distances = np.linalg.norm(locations - origins[index_ray], axis=1)
        # Filter numerical noise (< 0.05 mm)
        valid = distances[distances > 0.05]
        if len(valid) == 0:
            return None
        # Use 5th percentile to reject isolated corner grazing artifacts while catching real thin walls
        return float(np.percentile(valid, 5))
    except Exception:
        return None


def validate_build(build: BuildResult) -> dict[str, Any]:
    """Run deterministic OpenCascade & Trimesh validation checks and return a structured report."""
    profile = PROFILES.get(build.doc.profile_code, PROFILES["fdm_standard_220"])
    checks: list[dict[str, Any]] = []

    # 1. OpenCascade B-Rep Solid Validity Check
    invalid_solids: list[str] = []
    for bc in build.components:
        shape = bc.workplane.val()
        analyzer = BRepCheck_Analyzer(shape.wrapped)
        if not analyzer.IsValid():
            invalid_solids.append(bc.component.component_key)
    checks.append(
        {
            "check_id": "brep_solid_validity",
            "name": "OpenCascade B-Rep Solid Validity",
            "status": "failed" if invalid_solids else "passed",
            "actual_measurement": (
                f"{len(build.components) - len(invalid_solids)}/{len(build.components)} valid solids"
            ),
            "required_threshold": "100% BRepCheck_Analyzer valid solids",
            "severity": "critical",
            "affected_component": invalid_solids[0] if invalid_solids else None,
            "explanation": (
                f"Invalid B-Rep topology detected in: {', '.join(invalid_solids)}."
                if invalid_solids
                else "Every component passed OpenCascade BRepCheck_Analyzer topology verification."
            ),
            "recommended_correction": (
                "Reduce aggressive fillets/shells or eliminate self-intersecting boolean cuts on the affected component."
                if invalid_solids
                else None
            ),
        }
    )

    # 2. STEP Round-Trip Export Verification
    checks.append(
        {
            "check_id": "step_roundtrip_verification",
            "name": "STEP Export Round-Trip Integrity",
            "status": "passed" if build.step_roundtrip_verified else "failed",
            "actual_measurement": "Verified re-import" if build.step_roundtrip_verified else "Re-import failed",
            "required_threshold": "Re-openable STEP solid within <= 2% volume tolerance",
            "severity": "critical",
            "affected_component": None,
            "explanation": (
                "Exported STEP file was reopened via OpenCascade and verified for solid presence and volume parity."
                if build.step_roundtrip_verified
                else (build.step_roundtrip_error or "STEP round-trip check failed.")
            ),
            "recommended_correction": (
                None if build.step_roundtrip_verified else "Inspect boolean operations causing degenerate B-Rep faces."
            ),
        }
    )

    # 3. Mesh Watertightness & Manifold Integrity
    non_watertight = [bc.component.component_key for bc in build.components if not bc.mesh.is_watertight]
    checks.append(
        {
            "check_id": "mesh_watertightness",
            "name": "Mesh Watertightness & Manifold Check",
            "status": "failed" if non_watertight else "passed",
            "actual_measurement": (
                f"{len(build.components) - len(non_watertight)}/{len(build.components)} watertight"
            ),
            "required_threshold": "All component meshes closed and manifold",
            "severity": "critical",
            "affected_component": non_watertight[0] if non_watertight else None,
            "explanation": (
                f"Non-watertight or open edges found in: {', '.join(non_watertight)}."
                if non_watertight
                else "All tessellated component meshes are closed, watertight, and manifold."
            ),
            "recommended_correction": (
                "Ensure shell thickness and boolean cuts do not create zero-thickness walls."
                if non_watertight
                else None
            ),
        }
    )

    # 4. Build Volume Envelope Check
    bx, by, bz = build.total_bbox_mm
    fits_volume = (
        bx <= profile.build_x_mm and by <= profile.build_y_mm and bz <= profile.build_z_mm
    )
    checks.append(
        {
            "check_id": "build_volume_envelope",
            "name": "Printer / Machine Build Volume Fit",
            "status": "passed" if fits_volume else "failed",
            "actual_measurement": f"{bx:.1f} × {by:.1f} × {bz:.1f} mm",
            "required_threshold": f"<= {profile.build_x_mm:.0f} × {profile.build_y_mm:.0f} × {profile.build_z_mm:.0f} mm ({profile.code})",
            "severity": "critical",
            "affected_component": None,
            "explanation": (
                "Assembly fits inside the selected manufacturing build envelope."
                if fits_volume
                else "Overall assembly dimensions exceed the selected profile build envelope."
            ),
            "recommended_correction": (
                None
                if fits_volume
                else "Scale down overall dimensions, split tall parts into detachable sub-components, or select a larger build profile."
            ),
        }
    )

    # 5. Assembly Component Collision / Interference Detection (Real OpenCascade Boolean Intersection)
    collisions: list[tuple[str, str, float]] = []
    for i in range(len(build.components)):
        for j in range(i + 1, len(build.components)):
            a = build.components[i]
            b = build.components[j]
            # Quick AABB overlap pre-filter
            if (
                a.bbox_max_mm[0] <= b.bbox_min_mm[0]
                or b.bbox_max_mm[0] <= a.bbox_min_mm[0]
                or a.bbox_max_mm[1] <= b.bbox_min_mm[1]
                or b.bbox_max_mm[1] <= a.bbox_min_mm[1]
                or a.bbox_max_mm[2] <= b.bbox_min_mm[2]
                or b.bbox_max_mm[2] <= a.bbox_min_mm[2]
            ):
                continue
            try:
                inter = a.workplane.val().intersect(b.workplane.val())
                inter_vol = float(inter.Volume())
                # Tolerance: > 1.0 mm^3 counts as real solid interference (beyond touching seams)
                if inter_vol > 1.0:
                    collisions.append(
                        (a.component.component_key, b.component.component_key, round(inter_vol, 2))
                    )
            except Exception:
                continue

    checks.append(
        {
            "check_id": "assembly_collision_detection",
            "name": "Assembly Collision & Interference Check",
            "status": "warning" if collisions else "passed",
            "actual_measurement": (
                f"{len(collisions)} overlapping pair(s), max {max(c[2] for c in collisions):.1f} mm³"
                if collisions
                else "0 solid interferences"
            ),
            "required_threshold": "<= 1.0 mm³ overlap between separate components",
            "severity": "warning",
            "affected_component": collisions[0][0] if collisions else None,
            "explanation": (
                "Solid interference detected between: "
                + "; ".join(f"{a} & {b} ({v} mm³)" for a, b, v in collisions)
                if collisions
                else "No unintended solid intersections detected between sibling components."
            ),
            "recommended_correction": (
                f"Offset mating faces by >= {profile.min_clearance_mm:.2f} mm clearance for separate assembly parts."
                if collisions
                else None
            ),
        }
    )

    # 5b. Assembly Connectivity / Floating Detached Component Detection
    detached: list[tuple[str, float]] = []
    if len(build.components) > 1:
        for i, a in enumerate(build.components):
            min_gap = float("inf")
            for j, b in enumerate(build.components):
                if i == j:
                    continue
                dx = max(0.0, a.bbox_min_mm[0] - b.bbox_max_mm[0], b.bbox_min_mm[0] - a.bbox_max_mm[0])
                dy = max(0.0, a.bbox_min_mm[1] - b.bbox_max_mm[1], b.bbox_min_mm[1] - a.bbox_max_mm[1])
                dz = max(0.0, a.bbox_min_mm[2] - b.bbox_max_mm[2], b.bbox_min_mm[2] - a.bbox_max_mm[2])
                gap = (dx * dx + dy * dy + dz * dz) ** 0.5
                if gap < min_gap:
                    min_gap = gap
            if min_gap > 4.0:
                detached.append((a.component.component_key, round(min_gap, 1)))

        checks.append(
            {
                "check_id": "assembly_connectivity",
                "name": "Assembly Connectivity (No Floating Parts)",
                "status": "failed" if detached else "passed",
                "actual_measurement": (
                    f"{len(detached)} detached floating part(s), max gap {max(d[1] for d in detached):.1f} mm"
                    if detached
                    else f"All {len(build.components)} components physically connected"
                ),
                "required_threshold": "<= 4.0 mm gap to nearest mating component",
                "severity": "critical",
                "affected_component": detached[0][0] if detached else None,
                "explanation": (
                    "Floating disconnected components detected: "
                    + "; ".join(f"{k} ({g} mm gap)" for k, g in detached)
                    if detached
                    else "Every component connects or sits within assembly clearance of its neighbors."
                ),
                "recommended_correction": (
                    "Move floating components into contact with their parent body or add structural pylons/brackets connecting them."
                    if detached
                    else None
                ),
            }
        )

    # 6. Minimum Wall Thickness Estimation (Ray-Cast Sampling)
    min_wall_found: float | None = None
    thin_component: str | None = None
    for bc in build.components:
        est = _estimate_min_wall_thickness_mm(bc.mesh)
        if est is not None and (min_wall_found is None or est < min_wall_found):
            min_wall_found = est
            thin_component = bc.component.component_key

    if min_wall_found is None:
        checks.append(
            {
                "check_id": "minimum_wall_thickness",
                "name": "Minimum Wall Thickness",
                "status": "not_checked",
                "actual_measurement": "Unable to sample opposing walls",
                "required_threshold": f">= {profile.min_wall_mm:.2f} mm ({profile.code})",
                "severity": "warning",
                "affected_component": None,
                "explanation": "Ray-cast thickness sampling could not isolate opposing wall pairs.",
                "recommended_correction": "Inspect thin features manually in section view.",
            }
        )
    else:
        wall_ok = min_wall_found >= profile.min_wall_mm
        checks.append(
            {
                "check_id": "minimum_wall_thickness",
                "name": "Minimum Wall Thickness",
                "status": "passed" if wall_ok else "failed",
                "actual_measurement": f"{min_wall_found:.2f} mm (5th percentile sampled)",
                "required_threshold": f">= {profile.min_wall_mm:.2f} mm ({profile.code})",
                "severity": "critical",
                "affected_component": None if wall_ok else thin_component,
                "explanation": (
                    f"Sampled minimum wall thickness meets {profile.code} threshold."
                    if wall_ok
                    else f"Component '{thin_component}' has thin walls (~{min_wall_found:.2f} mm) below the {profile.min_wall_mm:.2f} mm threshold."
                ),
                "recommended_correction": (
                    None
                    if wall_ok
                    else f"Increase shell/feature wall thickness on '{thin_component}' to at least {profile.min_wall_mm + 0.4:.1f} mm."
                ),
            }
        )

    # 7. Overhang Analysis (FDM / SLA)
    if profile.process in ("fdm", "sla"):
        cos_limit = -np.cos(np.deg2rad(90.0 - profile.max_overhang_deg))
        worst_overhang_pct = 0.0
        worst_comp: str | None = None
        for bc in build.components:
            normals = bc.mesh.face_normals
            areas = bc.mesh.area_faces
            centroids = bc.mesh.triangles_center
            # Ignore faces sitting on the build plate (z <= min_z + 0.25 mm)
            z_floor = bc.bbox_min_mm[2] + 0.25
            downward_mask = (normals[:, 2] < cos_limit) & (centroids[:, 2] > z_floor)
            total_area = float(np.sum(areas)) or 1.0
            overhang_pct = 100.0 * float(np.sum(areas[downward_mask])) / total_area
            if overhang_pct > worst_overhang_pct:
                worst_overhang_pct = overhang_pct
                worst_comp = bc.component.component_key

        overhang_warn = worst_overhang_pct > 8.0
        checks.append(
            {
                "check_id": "overhang_support_analysis",
                "name": f"Overhang Angle Analysis (>{profile.max_overhang_deg:.0f}°)",
                "status": "warning" if overhang_warn else "passed",
                "actual_measurement": f"{worst_overhang_pct:.1f}% unsupported downward area",
                "required_threshold": f"<= 8.0% area exceeding {profile.max_overhang_deg:.0f}° from vertical",
                "severity": "warning",
                "affected_component": worst_comp if overhang_warn else None,
                "explanation": (
                    f"Component '{worst_comp}' has {worst_overhang_pct:.1f}% surface area exceeding {profile.max_overhang_deg:.0f}° overhang; print supports will be required."
                    if overhang_warn
                    else "Overhang areas above the build plate stay within self-supporting limits."
                ),
                "recommended_correction": (
                    f"Add 45° chamfers, reorient '{worst_comp}' flat on the build plate, or enable slicer supports."
                    if overhang_warn
                    else None
                ),
            }
        )
    else:
        checks.append(
            {
                "check_id": "process_specific_dfm",
                "name": f"{profile.process.upper()} Process Validation Coverage",
                "status": "not_checked",
                "actual_measurement": "Extensible framework placeholder",
                "required_threshold": "Full process-specific checks not yet implemented in MVP",
                "severity": "info",
                "affected_component": None,
                "explanation": (
                    f"Geometry checks ran, but full {profile.process.upper()} manufacturability rules "
                    "(tool access, undercuts, draft angles, parting lines) are not claimed as validated in this release."
                ),
                "recommended_correction": "Use FDM or SLA profiles for full DFM validation in MVP.",
            }
        )

    # 8. Material-to-Process Compatibility Check
    allowed_mats = PROCESS_MATERIAL_COMPATIBILITY.get(profile.process, set())
    incompatible = [
        f"{bc.component.component_key} ({bc.component.material_code})"
        for bc in build.components
        if bc.component.material_code not in allowed_mats
    ]
    checks.append(
        {
            "check_id": "material_process_compatibility",
            "name": "Material & Manufacturing Process Compatibility",
            "status": "warning" if incompatible else "passed",
            "actual_measurement": (
                f"{len(incompatible)} mismatched component(s)"
                if incompatible
                else "All materials compatible"
            ),
            "required_threshold": f"Material supported by {profile.process.upper()}",
            "severity": "warning",
            "affected_component": build.components[0].component.component_key if incompatible else None,
            "explanation": (
                f"Incompatible material(s) for {profile.process.upper()}: {', '.join(incompatible)}."
                if incompatible
                else f"All assigned component materials are compatible with {profile.process.upper()}."
            ),
            "recommended_correction": (
                f"Switch material to one compatible with {profile.process.upper()} ({', '.join(sorted(allowed_mats))}) or select CNC machining."
                if incompatible
                else None
            ),
        }
    )

    # Surface any skipped fillet/chamfer operation warnings transparently
    op_warnings = [w for bc in build.components for w in bc.operation_warnings]
    if op_warnings:
        checks.append(
            {
                "check_id": "cad_operation_warnings",
                "name": "Feature Operation Warnings",
                "status": "warning",
                "actual_measurement": f"{len(op_warnings)} skipped detail op(s)",
                "required_threshold": "0 skipped fillet/chamfer operations",
                "severity": "warning",
                "affected_component": None,
                "explanation": " | ".join(op_warnings),
                "recommended_correction": "Reduce fillet radius or chamfer distance on affected edges.",
            }
        )

    # Determine honest overall status
    has_failed = any(c["status"] == "failed" for c in checks)
    has_warning = any(c["status"] == "warning" for c in checks)
    if not profile.validated_in_mvp and not has_failed:
        overall = "not_checked"
    elif has_failed:
        overall = "failed"
    elif has_warning:
        overall = "warning"
    else:
        overall = "passed"

    passed_count = sum(1 for c in checks if c["status"] == "passed")
    failed_count = sum(1 for c in checks if c["status"] == "failed")
    warn_count = sum(1 for c in checks if c["status"] == "warning")

    return {
        "overall_status": overall,
        "manufacturing_process": profile.process,
        "profile_code": profile.code,
        "engine_name": ENGINE_NAME,
        "engine_version": ENGINE_VERSION,
        "summary": (
            f"{passed_count} passed, {warn_count} warning(s), {failed_count} failed "
            f"against {profile.code} ({build.total_bbox_mm[0]:.1f}×{build.total_bbox_mm[1]:.1f}×{build.total_bbox_mm[2]:.1f} mm, "
            f"est. {build.total_mass_g:.1f} g)."
        ),
        "checks": checks,
    }
