"""
Automated Test Suite for FormFactor CAD IR, Codegen, OpenCascade Builder, and DFM Validator.
"""

from __future__ import annotations

import importlib.util
from pathlib import Path
import pytest
from pydantic import ValidationError

from cad_ir.schema import CadIrDocument
from engine.codegen import compile_cad_ir_to_python

HAS_CADQUERY = importlib.util.find_spec("cadquery") is not None


def _sample_desk_lamp_ir() -> dict:
    return {
        "schema_version": "1.0.0",
        "product_name": "Adjustable Desk Lamp",
        "category": "desk_hardware",
        "summary": "Circular base with USB-C cutout, two-segment arm, hinge joint, and LED head.",
        "units": "mm",
        "display_units": "mm",
        "coordinate_system": "right_handed_z_up",
        "manufacturing_process": "fdm",
        "profile_code": "fdm_large_300",
        "parameters": [
            {
                "key": "base_radius",
                "label": "Base Radius",
                "value": 65.0,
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
                    {"op": "cylinder", "radius_mm": 65.0, "height_mm": 22.0, "axis": "Z", "centered": False},
                    {"op": "cut_box", "width_mm": 12.0, "depth_mm": 16.0, "height_mm": 6.0, "offset_mm": [60.0, 0.0, 10.0]},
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
                "transform": {"position_mm": [35, 0, 162.8], "rotation_deg": [0, 0, 0]},
                "operations": [
                    {"op": "box", "width_mm": 90.0, "depth_mm": 38.0, "height_mm": 18.0, "centered": False},
                    {"op": "cut_box", "width_mm": 76.0, "depth_mm": 26.0, "height_mm": 6.0, "offset_mm": [0.0, 0.0, 3.0]},
                ],
            },
        ],
    }


def test_cad_ir_schema_accepts_valid_multi_component_assembly():
    doc = CadIrDocument.model_validate(_sample_desk_lamp_ir())
    assert doc.product_name == "Adjustable Desk Lamp"
    assert len(doc.components) == 3
    assert doc.components[0].component_key == "base_housing"


def test_cad_ir_rejects_negative_dimensions_and_unknown_operations():
    bad = _sample_desk_lamp_ir()
    bad["components"][0]["operations"][0]["radius_mm"] = -10.0
    with pytest.raises(ValidationError):
        CadIrDocument.model_validate(bad)

    bad_op = _sample_desk_lamp_ir()
    bad_op["components"][0]["operations"].append({"op": "exec_python", "code": "import os"})
    with pytest.raises(ValidationError):
        CadIrDocument.model_validate(bad_op)


def test_deterministic_cadquery_codegen_contains_all_components():
    doc = CadIrDocument.model_validate(_sample_desk_lamp_ir())
    src = compile_cad_ir_to_python(doc)
    assert "import cadquery as cq" in src
    assert "def build_base_housing()" in src
    assert "def build_lower_arm()" in src
    assert "def build_led_head()" in src
    assert "def build_assembly()" in src
    assert 'asm.save("model.step")' in src


@pytest.mark.skipif(not HAS_CADQUERY, reason="CadQuery/OpenCascade not installed in host Python (runs inside Docker/Lambda container)")
def test_real_opencascade_build_export_and_validation(tmp_path: Path):
    from engine.builder import build_and_export
    from engine.validator import validate_build

    doc = CadIrDocument.model_validate(_sample_desk_lamp_ir())
    build = build_and_export(doc, tmp_path)

    assert build.step_roundtrip_verified is True
    assert build.total_volume_cm3 > 0
    assert build.total_mass_g > 0

    formats = {a.format for a in build.artifacts}
    assert {"step", "stl", "glb", "py"}.issubset(formats)

    report = validate_build(build)
    assert report["overall_status"] in ("passed", "warning")
    check_ids = {c["check_id"] for c in report["checks"]}
    assert "brep_solid_validity" in check_ids
    assert "step_roundtrip_verification" in check_ids
    assert "mesh_watertightness" in check_ids
    assert "build_volume_envelope" in check_ids
    assert "assembly_collision_detection" in check_ids
    assert "minimum_wall_thickness" in check_ids
