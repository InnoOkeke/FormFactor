"""
End-to-end verification runner executed inside `formfactor-cad-worker:local`.
Exercises real OpenCascade B-Rep solid construction, STEP round-trip re-import,
STL/3MF/GLB/DXF/PY exports, parametric edits, and deterministic DFM failure detection.
"""

from __future__ import annotations

import json
import sys
import tempfile
from pathlib import Path

from cad_ir.schema import CadIrDocument
from engine.builder import build_and_export
from engine.validator import validate_build
from handler import process_cad_job


def make_desk_lamp(base_radius_mm: float = 65.0) -> dict:
    return {
        "schema_version": "1.0.0",
        "product_name": "Adjustable Desk Lamp",
        "category": "desk_hardware",
        "summary": "Circular base with USB-C cutout, support arm, and LED head.",
        "units": "mm",
        "display_units": "mm",
        "coordinate_system": "right_handed_z_up",
        "manufacturing_process": "fdm",
        "profile_code": "fdm_large_300",
        "parameters": [
            {
                "key": "base_radius",
                "label": "Base Radius",
                "value": base_radius_mm,
                "unit": "mm",
                "min": 45.0,
                "max": 100.0,
                "step": 2.5,
            }
        ],
        "components": [
            {
                "component_key": "base_housing",
                "name": "Circular Base Housing",
                "material_code": "pla",
                "color_hex": "#292E36",
                "transform": {"position_mm": [0, 0, 0], "rotation_deg": [0, 0, 0]},
                "operations": [
                    {"op": "cylinder", "radius_mm": base_radius_mm, "height_mm": 22.0, "axis": "Z", "centered": False},
                    {"op": "cut_box", "width_mm": 14.0, "depth_mm": 12.0, "height_mm": 6.0, "offset_mm": [base_radius_mm - 5.0, 0.0, 10.0]},
                    {"op": "chamfer", "distance_mm": 2.0, "selector": "top"},
                ],
            },
            {
                "component_key": "lower_arm",
                "name": "Lower Support Arm",
                "material_code": "pla",
                "color_hex": "#D8D9D5",
                "transform": {"position_mm": [0, 0, 22.4], "rotation_deg": [0, 0, 0]},
                "operations": [
                    {"op": "box", "width_mm": 18.0, "depth_mm": 18.0, "height_mm": 140.0, "centered": False},
                    {"op": "fillet", "radius_mm": 2.0, "selector": "vertical"},
                ],
            },
            {
                "component_key": "led_head",
                "name": "LED Lamp Head",
                "material_code": "pla",
                "color_hex": "#F5F4F0",
                "transform": {"position_mm": [30, 0, 162.8], "rotation_deg": [0, 0, 0]},
                "operations": [
                    {"op": "box", "width_mm": 86.0, "depth_mm": 36.0, "height_mm": 18.0, "centered": False},
                    {"op": "cut_box", "width_mm": 72.0, "depth_mm": 24.0, "height_mm": 6.0, "offset_mm": [0.0, 0.0, 3.0]},
                ],
            },
        ],
    }


def main() -> int:
    print("1) Running real OpenCascade B-Rep build + multi-format export...")
    with tempfile.TemporaryDirectory() as tmp1, tempfile.TemporaryDirectory() as tmp2:
        doc1 = CadIrDocument.model_validate(make_desk_lamp(65.0))
        b1 = build_and_export(doc1, Path(tmp1), include_dxf=True)
        r1 = validate_build(b1)

        formats = {a.format: a.byte_size for a in b1.artifacts}
        print(f"   BBox (mm): {b1.total_bbox_mm}")
        print(f"   Volume: {b1.total_volume_cm3} cm^3 | Mass: {b1.total_mass_g} g")
        print(f"   STEP round-trip verified: {b1.step_roundtrip_verified} (err={b1.step_roundtrip_error})")
        print(f"   Exported artifacts (bytes): {formats}")
        print(f"   DFM status: {r1['overall_status']} | {r1['summary']}")
        for c in r1["checks"]:
            print(f"     - [{c['status'].upper():11s}] {c['check_id']}: {c['actual_measurement']}")

        assert b1.step_roundtrip_verified, f"STEP round-trip failed: {b1.step_roundtrip_error}"
        assert {"step", "stl", "glb", "py"}.issubset(formats.keys()), f"Missing required exports: {formats}"
        assert all(sz > 100 for sz in formats.values()), f"Empty export detected: {formats}"

        # 2) Parametric modification: widen base by 15% (65 -> 74.75 mm)
        print("\n2) Verifying parametric component-level modification (+15% base radius)...")
        doc2 = CadIrDocument.model_validate(make_desk_lamp(74.75))
        b2 = build_and_export(doc2, Path(tmp2))
        base_vol_1 = b1.components[0].volume_cm3
        base_vol_2 = b2.components[0].volume_cm3
        arm_vol_1 = b1.components[1].volume_cm3
        arm_vol_2 = b2.components[1].volume_cm3
        print(f"   base_housing volume: {base_vol_1} -> {base_vol_2} cm^3")
        print(f"   lower_arm volume (unchanged): {arm_vol_1} -> {arm_vol_2} cm^3")
        assert base_vol_2 > base_vol_1 * 1.25, "Base volume did not increase as expected"
        assert abs(arm_vol_2 - arm_vol_1) < 1e-3, "Untouched component geometry changed unexpectedly"

        # 3) Negative DFM test: oversized build volume + colliding parts MUST fail/warn honestly
        print("\n3) Verifying honest failure detection (oversized + colliding parts)...")
        bad = make_desk_lamp(65.0)
        bad["profile_code"] = "fdm_standard_220"  # max 220x220x250
        bad["components"][1]["transform"]["position_mm"] = [0, 0, 5.0]  # deliberately collides with base!
        bad["components"][1]["operations"][0]["height_mm"] = 290.0  # exceeds 250mm Z build volume!
        bad_doc = CadIrDocument.model_validate(bad)
        with tempfile.TemporaryDirectory() as tmp3:
            b_bad = build_and_export(bad_doc, Path(tmp3))
            r_bad = validate_build(b_bad)
            checks_by_id = {c["check_id"]: c for c in r_bad["checks"]}
            print(f"   Bad build overall: {r_bad['overall_status']}")
            print(f"   build_volume_envelope: {checks_by_id['build_volume_envelope']['status']} ({checks_by_id['build_volume_envelope']['actual_measurement']})")
            print(f"   assembly_collision_detection: {checks_by_id['assembly_collision_detection']['status']} ({checks_by_id['assembly_collision_detection']['actual_measurement']})")
            assert r_bad["overall_status"] == "failed", "Oversized build must fail validation!"
            assert checks_by_id["build_volume_envelope"]["status"] == "failed"
            assert checks_by_id["assembly_collision_detection"]["status"] == "warning"

        # 4) End-to-end handler payload test (same path as AWS Lambda)
        print("\n4) Verifying Lambda handler.process_cad_job()...")
        resp = process_cad_job({"cad_ir": make_desk_lamp(65.0), "inline_preview": True})
        assert resp["ok"] is True
        assert resp["step_roundtrip_verified"] is True
        assert len(resp["components"]) == 3
        glb_entry = next(f for f in resp["files"] if f["format"] == "glb")
        assert len(glb_entry.get("base64_data", "")) > 200
        print(f"   Lambda handler OK — {len(resp['files'])} files, GLB base64 len={len(glb_entry['base64_data'])}")

    print("\nALL REAL OPENCASCADE + TRIMESH + LAMBDA HANDLER CHECKS PASSED!")
    return 0


if __name__ == "__main__":
    sys.exit(main())
