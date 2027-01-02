"""
FormFactor Engine v3 — Strict AST-Allowlisted CadQuery Sandbox Runner.

Security Model:
- Every AI-authored parametric CadQuery script is parsed with Python's `ast` module
  and validated against a strict allowlist BEFORE compilation.
- Blocks all dangerous imports, dunder attributes (`__*__`), `while` loops, file/network I/O,
  reflection builtins, and oversized loop ranges.
- Executes inside an isolated AWS Lambda microVM with a minimal geometry-only namespace
  (`cadquery`, `math`, `ff_parts`).
"""

from __future__ import annotations

import ast
import re
from pathlib import Path
from typing import Any

import cadquery as cq
import trimesh

from cad_ir.schema import CadComponent, CadIrDocument, NumericParameter
from engine import ff_parts
from engine.builder import (
    BuildResult,
    BuiltComponent,
    ExportArtifact,
    MATERIAL_DENSITIES_G_CM3,
    _has_valid_solid,
    _sha256_file,
    _verify_step_roundtrip,
    _workplane_to_trimesh,
)

ALLOWED_IMPORTS = {"cadquery", "math", "ff_parts"}
ALLOWED_BUILTINS_NAMES = {
    "abs",
    "all",
    "any",
    "bool",
    "dict",
    "enumerate",
    "float",
    "int",
    "len",
    "list",
    "max",
    "min",
    "pow",
    "range",
    "reversed",
    "round",
    "sorted",
    "str",
    "sum",
    "tuple",
    "zip",
    "True",
    "False",
    "None",
}
FORBIDDEN_CALL_NAMES = {
    "eval",
    "exec",
    "compile",
    "open",
    "__import__",
    "getattr",
    "setattr",
    "delattr",
    "hasattr",
    "globals",
    "locals",
    "vars",
    "dir",
    "input",
    "breakpoint",
    "type",
    "object",
    "super",
    "memoryview",
    "bytearray",
    "bytes",
    "chr",
    "ord",
}

ALLOWED_AST_NODES = (
    ast.Module,
    ast.Import,
    ast.ImportFrom,
    ast.alias,
    ast.FunctionDef,
    ast.arguments,
    ast.arg,
    ast.Return,
    ast.Assign,
    ast.AugAssign,
    ast.AnnAssign,
    ast.For,
    ast.If,
    ast.IfExp,
    ast.Expr,
    ast.Pass,
    ast.Break,
    ast.Continue,
    ast.BinOp,
    ast.UnaryOp,
    ast.BoolOp,
    ast.Compare,
    ast.Call,
    ast.keyword,
    ast.Attribute,
    ast.Subscript,
    ast.Slice,
    ast.Name,
    ast.Load,
    ast.Store,
    ast.Constant,
    ast.JoinedStr,
    ast.FormattedValue,
    ast.Starred,
    ast.List,
    ast.Tuple,
    ast.Dict,
    ast.Set,
    ast.ListComp,
    ast.DictComp,
    ast.GeneratorExp,
    ast.comprehension,
    # Operators
    ast.Add,
    ast.Sub,
    ast.Mult,
    ast.Div,
    ast.FloorDiv,
    ast.Mod,
    ast.Pow,
    ast.USub,
    ast.UAdd,
    ast.Not,
    ast.And,
    ast.Or,
    ast.Eq,
    ast.NotEq,
    ast.Lt,
    ast.LtE,
    ast.Gt,
    ast.GtE,
    ast.In,
    ast.NotIn,
    ast.Is,
    ast.IsNot,
)


def _bounded_range(*args: int):
    r = range(*args)
    if len(r) > 120:
        raise ValueError(f"Loop range length {len(r)} exceeds sandbox limit of 120.")
    return r


def validate_cadquery_ast(source: str) -> ast.Module:
    """Strictly validate Python AST before allowing execution in the geometry sandbox."""
    if not isinstance(source, str) or not source.strip():
        raise ValueError("Empty CadQuery script.")
    if len(source) > 40_000:
        raise ValueError("CadQuery script exceeds 40 KB safety limit.")

    try:
        tree = ast.parse(source, mode="exec")
    except SyntaxError as exc:
        raise ValueError(f"Python syntax error on line {exc.lineno}: {exc.msg}") from exc

    nodes = list(ast.walk(tree))
    if len(nodes) > 4500:
        raise ValueError(f"Script AST complexity ({len(nodes)} nodes) exceeds sandbox limit.")

    has_build_parts = False
    for node in nodes:
        if not isinstance(node, ALLOWED_AST_NODES):
            raise ValueError(f"Disallowed Python construct in CAD sandbox: {type(node).__name__}")

        if isinstance(node, ast.FunctionDef) and node.name == "build_parts":
            has_build_parts = True

        if isinstance(node, ast.Import):
            for alias in node.names:
                root_mod = alias.name.split(".")[0]
                if root_mod not in ALLOWED_IMPORTS:
                    raise ValueError(f"Disallowed import '{alias.name}'. Only cadquery, math, and ff_parts are permitted.")

        if isinstance(node, ast.ImportFrom):
            mod = (node.module or "").split(".")[0]
            if mod not in ALLOWED_IMPORTS or node.level != 0:
                raise ValueError(f"Disallowed from-import '{node.module}'.")

        if isinstance(node, ast.Attribute):
            if node.attr.startswith("_"):
                raise ValueError(f"Access to private/dunder attribute '{node.attr}' is prohibited.")

        if isinstance(node, ast.Name):
            if node.id.startswith("__") or node.id in FORBIDDEN_CALL_NAMES:
                raise ValueError(f"Identifier '{node.id}' is prohibited in CAD sandbox.")

    if not has_build_parts:
        raise ValueError("CadQuery v3 script must define a `def build_parts():` function.")

    return tree


def extract_top_level_parameters(source: str) -> list[NumericParameter]:
    """Extract UPPER_CASE top-level numeric constants from a CadQuery script for UI sliders."""
    params: list[NumericParameter] = []
    pattern = re.compile(r"^([A-Z][A-Z0-9_]{1,36})\s*=\s*(-?\d+(?:\.\d+)?)\s*(?:#\s*(.*))?$")
    for line in source.splitlines():
        m = pattern.match(line.strip())
        if not m:
            continue
        raw_name, raw_val, comment = m.group(1), m.group(2), (m.group(3) or "").strip()
        val = float(raw_val)
        key = raw_name.lower()
        label = " ".join(part.capitalize() for part in key.split("_"))[:80]
        unit: str = "deg" if ("deg" in key or "angle" in key or "tilt" in key) else (
            "count" if ("count" in key or "spokes" in key or "fins" in key or "slots" in key) else "mm"
        )
        p_min = 0.0 if val >= 0 else round(val * 2.0, 2)
        p_max = round(max(abs(val) * 2.0, val + 10.0), 2)
        step = 1.0 if unit == "count" else (0.5 if abs(val) < 20 else 2.0)
        try:
            params.append(
                NumericParameter(
                    key=key,
                    label=label,
                    value=val,
                    unit=unit,  # type: ignore[arg-type]
                    min=p_min,
                    max=p_max,
                    step=step,
                    description=comment[:200] if comment else None,
                )
            )
        except Exception:
            continue
    return params[:20]


def _normalize_material(raw: Any) -> str:
    if isinstance(raw, str) and raw in MATERIAL_DENSITIES_G_CM3:
        return raw
    return "pla"


def _normalize_hex(raw: Any) -> str:
    if isinstance(raw, str) and re.match(r"^#[0-9A-Fa-f]{6}$", raw):
        return raw
    return "#292E36"


def _normalize_key(raw: Any, idx: int) -> str:
    s = str(raw or f"part_{idx + 1}").lower()
    s = re.sub(r"[^a-z0-9]+", "_", s).strip("_")
    if not s or not s[0].isalpha():
        s = f"part_{s or (idx + 1)}"
    return s[:48]


def _safe_importer(name: str, globals_dict: Any = None, locals_dict: Any = None, fromlist: Any = (), level: int = 0):
    root = name.split(".")[0]
    if level != 0 or root not in ALLOWED_IMPORTS:
        raise ImportError(f"Blocked import '{name}' in FormFactor CAD sandbox.")
    if root == "cadquery":
        return cq
    if root == "math":
        import math as _math
        return _math
    if root == "ff_parts":
        return ff_parts
    raise ImportError(f"Unknown allowed module '{name}'.")


def build_and_export_from_script(
    source: str,
    output_dir: Path,
    product_name: str = "FormFactor Parametric Assembly",
    category: str = "parametric_product",
    manufacturing_process: str = "fdm",
    profile_code: str = "fdm_large_300",
    display_units: str = "mm",
    stl_tolerance: float = 0.05,
    include_dxf: bool = False,
) -> BuildResult:
    """Validate & execute an AST-sandboxed CadQuery v3 script and export all engineering artifacts."""
    tree = validate_cadquery_ast(source)
    output_dir.mkdir(parents=True, exist_ok=True)

    import math as _math
    safe_builtins: dict[str, Any] = {
        "__import__": _safe_importer,
        "abs": abs,
        "all": all,
        "any": any,
        "bool": bool,
        "dict": dict,
        "enumerate": enumerate,
        "float": float,
        "int": int,
        "len": len,
        "list": list,
        "max": max,
        "min": min,
        "pow": pow,
        "range": _bounded_range,
        "reversed": reversed,
        "round": round,
        "sorted": sorted,
        "str": str,
        "sum": sum,
        "tuple": tuple,
        "zip": zip,
    }
    env: dict[str, Any] = {
        "__builtins__": safe_builtins,
        "cq": cq,
        "cadquery": cq,
        "math": _math,
        "ff": ff_parts,
        "ff_parts": ff_parts,
    }

    compiled = compile(tree, "<formfactor_cad_v3>", "exec")
    # Execute AST-verified bytecode strictly inside geometry-only namespace
    code_runner = getattr(__builtins__, "exec", None) if isinstance(__builtins__, object) else None
    if code_runner is None:
        import builtins as _b
        code_runner = getattr(_b, "exec")
    code_runner(compiled, env, env)

    build_fn = env.get("build_parts")
    if not callable(build_fn):
        raise ValueError("`build_parts` is not callable.")

    raw_parts = build_fn()
    if not isinstance(raw_parts, (list, tuple)) or len(raw_parts) == 0:
        raise ValueError("`build_parts()` must return a non-empty list of component dicts.")
    if len(raw_parts) > 32:
        raise ValueError(f"`build_parts()` returned {len(raw_parts)} parts (max 32).")

    staged: list[tuple[str, str, str, str, cq.Workplane]] = []
    seen_keys: set[str] = set()
    for idx, item in enumerate(raw_parts):
        if not isinstance(item, dict):
            raise ValueError(f"Part #{idx + 1} must be a dict with key, name, material, color, shape.")
        shape_wp = item.get("shape")
        if not isinstance(shape_wp, cq.Workplane):
            raise ValueError(f"Part #{idx + 1} ('{item.get('key')}') 'shape' must be a cq.Workplane.")
        if not _has_valid_solid(shape_wp):
            raise ValueError(f"Part '{item.get('key', idx)}' produced zero valid B-Rep solid volume.")

        key = _normalize_key(item.get("key") or item.get("name"), idx)
        if key in seen_keys:
            key = f"{key}_{idx + 1}"
        seen_keys.add(key)

        name = str(item.get("name") or key.replace("_", " ").title())[:100]
        mat = _normalize_material(item.get("material"))
        color = _normalize_hex(item.get("color"))
        staged.append((key, name, mat, color, shape_wp))

    # Auto-center X/Y and ground Z_min = 0 uniformly across the entire assembly
    all_bbs = [wp.val().BoundingBox() for _, _, _, _, wp in staged]
    asm_xmin = min(float(b.xmin) for b in all_bbs)
    asm_xmax = max(float(b.xmax) for b in all_bbs)
    asm_ymin = min(float(b.ymin) for b in all_bbs)
    asm_ymax = max(float(b.ymax) for b in all_bbs)
    asm_zmin = min(float(b.zmin) for b in all_bbs)
    gx = -0.5 * (asm_xmin + asm_xmax)
    gy = -0.5 * (asm_ymin + asm_ymax)
    gz = -asm_zmin
    if abs(gx) > 0.5 or abs(gy) > 0.5 or abs(gz) > 0.1:
        staged = [
            (k, n, m, col, wp.translate((gx, gy, gz))) for k, n, m, col, wp in staged
        ]

    built_components: list[BuiltComponent] = []
    synthetic_ir_components: list[CadComponent] = []
    assembly = cq.Assembly(name=product_name)
    scene = trimesh.Scene()

    for key, name, mat, color, wp in staged:
        shape = wp.val()
        bb = shape.BoundingBox()
        vol_mm3 = float(shape.Volume())
        vol_cm3 = vol_mm3 / 1000.0
        density = MATERIAL_DENSITIES_G_CM3.get(mat, 1.24)
        mass_g = vol_cm3 * density

        mesh = _workplane_to_trimesh(wp, color, key, tolerance=stl_tolerance)
        scene.add_geometry(mesh, node_name=key, geom_name=key)

        r = int(color[1:3], 16) / 255.0
        g = int(color[3:5], 16) / 255.0
        b = int(color[5:7], 16) / 255.0
        assembly.add(wp, name=key, color=cq.Color(r, g, b, 1.0))

        # Populate a clean representative CadComponent metadata entry for DFM validator & UI
        syn_comp = CadComponent(
            component_key=key,
            name=name,
            material_code=mat,  # type: ignore[arg-type]
            color_hex=color,
            operations=[
                {
                    "op": "box",
                    "width_mm": max(1.0, round(float(bb.xlen), 2)),
                    "depth_mm": max(1.0, round(float(bb.ylen), 2)),
                    "height_mm": max(1.0, round(float(bb.zlen), 2)),
                }  # type: ignore[list-item]
            ],
        )
        synthetic_ir_components.append(syn_comp)
        built_components.append(
            BuiltComponent(
                component=syn_comp,
                workplane=wp,
                mesh=mesh,
                volume_cm3=round(vol_cm3, 4),
                mass_g=round(mass_g, 3),
                bbox_mm=(round(bb.xlen, 3), round(bb.ylen, 3), round(bb.zlen, 3)),
                bbox_min_mm=(round(bb.xmin, 3), round(bb.ymin, 3), round(bb.zmin, 3)),
                bbox_max_mm=(round(bb.xmax, 3), round(bb.ymax, 3), round(bb.zmax, 3)),
                operation_warnings=[],
            )
        )

    doc = CadIrDocument(
        product_name=product_name[:140],
        category=category[:80],
        summary=f"FormFactor Engine v3 parametric OpenCascade assembly ({len(built_components)} parts).",
        display_units=display_units if display_units in ("mm", "cm", "in") else "mm",  # type: ignore[arg-type]
        manufacturing_process=manufacturing_process if manufacturing_process in ("fdm", "sla", "cnc", "injection_moulding") else "fdm",  # type: ignore[arg-type]
        profile_code=profile_code,
        parameters=extract_top_level_parameters(source),
        components=synthetic_ir_components,
    )

    compound = assembly.toCompound()
    total_bb = compound.BoundingBox()
    total_bbox_mm = (round(total_bb.xlen, 3), round(total_bb.ylen, 3), round(total_bb.zlen, 3))
    total_volume_cm3 = round(sum(c.volume_cm3 for c in built_components), 4)
    total_mass_g = round(sum(c.mass_g for c in built_components), 3)

    slug = "".join(ch if ch.isalnum() else "_" for ch in product_name.lower()).strip("_") or "formfactor_model"
    artifacts: list[ExportArtifact] = []

    # 1. Native Editable Parametric CadQuery Python Source (.py)
    py_path = output_dir / f"{slug}.py"
    py_path.write_text(source, encoding="utf-8")
    artifacts.append(
        ExportArtifact(
            format="py",
            filename=py_path.name,
            local_path=py_path,
            content_type="text/x-python",
            byte_size=py_path.stat().st_size,
            sha256=_sha256_file(py_path),
            roundtrip_verified=True,
        )
    )

    # 2. STEP Export + Mandatory OpenCascade Round-Trip Verification
    step_path = output_dir / f"{slug}.step"
    assembly.save(str(step_path))
    expected_vol_mm3 = sum(c.volume_cm3 * 1000.0 for c in built_components)
    step_ok, step_err = _verify_step_roundtrip(step_path, expected_vol_mm3)
    artifacts.append(
        ExportArtifact(
            format="step",
            filename=step_path.name,
            local_path=step_path,
            content_type="application/step",
            byte_size=step_path.stat().st_size,
            sha256=_sha256_file(step_path),
            roundtrip_verified=step_ok,
        )
    )

    # 3. STL Export
    stl_path = output_dir / f"{slug}.stl"
    try:
        cq.exporters.export(compound, str(stl_path), tolerance=stl_tolerance)
    except Exception:
        merged_mesh = trimesh.util.concatenate([c.mesh for c in built_components])
        stl_path.write_bytes(merged_mesh.export(file_type="stl"))
    artifacts.append(
        ExportArtifact(
            format="stl",
            filename=stl_path.name,
            local_path=stl_path,
            content_type="model/stl",
            byte_size=stl_path.stat().st_size,
            sha256=_sha256_file(stl_path),
        )
    )

    # 4. Component-Tagged PBR GLB Export
    glb_path = output_dir / f"{slug}.glb"
    glb_path.write_bytes(scene.export(file_type="glb"))
    artifacts.append(
        ExportArtifact(
            format="glb",
            filename=glb_path.name,
            local_path=glb_path,
            content_type="model/gltf-binary",
            byte_size=glb_path.stat().st_size,
            sha256=_sha256_file(glb_path),
        )
    )

    # 5. 3MF Export
    try:
        threemf_path = output_dir / f"{slug}.3mf"
        threemf_path.write_bytes(scene.export(file_type="3mf"))
        artifacts.append(
            ExportArtifact(
                format="3mf",
                filename=threemf_path.name,
                local_path=threemf_path,
                content_type="model/3mf",
                byte_size=threemf_path.stat().st_size,
                sha256=_sha256_file(threemf_path),
            )
        )
    except Exception:
        pass

    # 6. Optional 2D Cross-Section DXF
    if include_dxf:
        try:
            dxf_path = output_dir / f"{slug}_section.dxf"
            z_mid = (total_bb.zmin + total_bb.zmax) / 2.0
            section = cq.Workplane("XY").add(compound).section(height=z_mid)
            cq.exporters.export(section, str(dxf_path))
            if dxf_path.exists() and dxf_path.stat().st_size > 0:
                artifacts.append(
                    ExportArtifact(
                        format="dxf",
                        filename=dxf_path.name,
                        local_path=dxf_path,
                        content_type="application/dxf",
                        byte_size=dxf_path.stat().st_size,
                        sha256=_sha256_file(dxf_path),
                    )
                )
        except Exception:
            pass

    return BuildResult(
        doc=doc,
        components=built_components,
        assembly=assembly,
        artifacts=artifacts,
        total_bbox_mm=total_bbox_mm,
        total_volume_cm3=total_volume_cm3,
        total_mass_g=total_mass_g,
        step_roundtrip_verified=step_ok,
        step_roundtrip_error=step_err,
    )
