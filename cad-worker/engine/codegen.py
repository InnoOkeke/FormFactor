"""
Deterministic CadQuery Python Source Compiler.

Translates a validated CadIrDocument into clean, readable, human-editable
CadQuery Python (.py) source code with explicit parameters, component functions,
assembly transforms, and STEP/STL export commands.
"""

from __future__ import annotations

from cad_ir.schema import CadComponent, CadIrDocument, CadOperation


def _axis_plane(axis: str) -> str:
    return {"Z": "XY", "X": "YZ", "Y": "XZ"}[axis]


def _edge_selector(selector: str) -> str:
    return {
        "all": "",
        "vertical": '"|Z"',
        "top": '">Z"',
        "bottom": '"<Z"',
    }[selector]


def _emit_op(op: CadOperation, idx: int) -> list[str]:
    lines: list[str] = []

    if op.op == "box":
        centered = "(True, True, True)" if op.centered else "(True, True, False)"
        lines.append(
            f"    part = cq.Workplane('XY').box({op.width_mm}, {op.depth_mm}, {op.height_mm}, centered={centered})"
        )
        if op.offset_mm != (0.0, 0.0, 0.0):
            lines.append(f"    part = part.translate({op.offset_mm})")

    elif op.op == "cylinder":
        plane = _axis_plane(op.axis)
        lines.append(
            f"    part = cq.Workplane('{plane}').circle({op.radius_mm}).extrude({op.height_mm}, both={op.centered})"
        )
        if op.centered:
            # Adjust extrusion when both=True (extrudes half on each side)
            lines[-1] = (
                f"    part = cq.Workplane('{plane}').circle({op.radius_mm}).extrude({op.height_mm / 2.0}, both=True)"
            )
        if op.offset_mm != (0.0, 0.0, 0.0):
            lines.append(f"    part = part.translate({op.offset_mm})")

    elif op.op == "cone":
        lines.append(
            f"    part = cq.Workplane('XY').add(cq.Solid.makeCone({op.bottom_radius_mm}, {op.top_radius_mm}, {op.height_mm}))"
        )
        if op.offset_mm != (0.0, 0.0, 0.0):
            lines.append(f"    part = part.translate({op.offset_mm})")

    elif op.op == "sphere":
        lines.append(
            f"    part = cq.Workplane('XY').add(cq.Solid.makeSphere({op.radius_mm}))"
        )
        if op.offset_mm != (0.0, 0.0, 0.0):
            lines.append(f"    part = part.translate({op.offset_mm})")

    elif op.op == "extrude_polygon":
        pts = ", ".join(f"({x}, {y})" for x, y in op.points_2d_mm)
        ext = f"{op.height_mm / 2.0}, both=True" if op.centered else f"{op.height_mm}"
        lines.append(
            f"    part = cq.Workplane('{op.plane}').polyline([{pts}]).close().extrude({ext})"
        )
        if op.offset_mm != (0.0, 0.0, 0.0):
            lines.append(f"    part = part.translate({op.offset_mm})")

    elif op.op == "extrude_spline":
        pts = ", ".join(f"({x}, {y})" for x, y in op.points_2d_mm)
        ext = f"{op.height_mm / 2.0}, both=True" if op.centered else f"{op.height_mm}"
        lines.append(
            f"    part = cq.Workplane('{op.plane}').spline([{pts}], periodic=True).close().extrude({ext})"
        )
        if op.offset_mm != (0.0, 0.0, 0.0):
            lines.append(f"    part = part.translate({op.offset_mm})")

    elif op.op == "loft_sections":
        plane = _axis_plane(op.axis)
        sorted_secs = sorted(op.sections, key=lambda s: s.offset_mm)
        lines.append(f"    part = cq.Workplane('{plane}')")
        prev = 0.0
        for sec in sorted_secs:
            delta = round(sec.offset_mm - prev, 3)
            prev = sec.offset_mm
            pts = ", ".join(f"({x}, {y})" for x, y in sec.points_2d_mm)
            curve = f"spline([{pts}], periodic=True)" if sec.smooth else f"polyline([{pts}])"
            lines.append(f"    part = part.workplane(offset={delta}).{curve}.close()")
        lines.append(f"    part = part.loft(combine=True, ruled={op.ruled})")
        if op.offset_mm != (0.0, 0.0, 0.0):
            lines.append(f"    part = part.translate({op.offset_mm})")

    elif op.op == "revolve_profile":
        pts = ", ".join(f"({r}, {z})" for r, z in op.points_2d_mm)
        lines.append(
            f"    part = cq.Workplane('XZ').polyline([{pts}]).close().revolve({op.angle_deg}, (0, 0, 0), (0, 1, 0))"
        )
        if op.offset_mm != (0.0, 0.0, 0.0):
            lines.append(f"    part = part.translate({op.offset_mm})")

    elif op.op in ("cut_box", "union_box"):
        tool = f"tool_{idx}"
        method = "cut" if op.op == "cut_box" else "union"
        lines.append(
            f"    {tool} = cq.Workplane('XY').box({op.width_mm}, {op.depth_mm}, {op.height_mm}, centered=(True, True, True))"
        )
        rx, ry, rz = op.rotation_deg
        if rx:
            lines.append(f"    {tool} = {tool}.rotate((0, 0, 0), (1, 0, 0), {rx})")
        if ry:
            lines.append(f"    {tool} = {tool}.rotate((0, 0, 0), (0, 1, 0), {ry})")
        if rz:
            lines.append(f"    {tool} = {tool}.rotate((0, 0, 0), (0, 0, 1), {rz})")
        if op.offset_mm != (0.0, 0.0, 0.0):
            lines.append(f"    {tool} = {tool}.translate({op.offset_mm})")
        lines.append(f"    part = part.{method}({tool})")

    elif op.op in ("cut_cylinder", "union_cylinder"):
        tool = f"tool_{idx}"
        method = "cut" if op.op == "cut_cylinder" else "union"
        plane = _axis_plane(op.axis)
        lines.append(
            f"    {tool} = cq.Workplane('{plane}').circle({op.radius_mm}).extrude({op.height_mm / 2.0}, both=True)"
        )
        rx, ry, rz = op.rotation_deg
        if rx:
            lines.append(f"    {tool} = {tool}.rotate((0, 0, 0), (1, 0, 0), {rx})")
        if ry:
            lines.append(f"    {tool} = {tool}.rotate((0, 0, 0), (0, 1, 0), {ry})")
        if rz:
            lines.append(f"    {tool} = {tool}.rotate((0, 0, 0), (0, 0, 1), {rz})")
        if op.offset_mm != (0.0, 0.0, 0.0):
            lines.append(f"    {tool} = {tool}.translate({op.offset_mm})")
        lines.append(f"    part = part.{method}({tool})")

    elif op.op == "shell":
        if op.open_face == "none":
            lines.append(f"    part = part.shell(-{op.thickness_mm})")
        else:
            face_sel = op.open_face.replace("+", ">").replace("-", "<")
            lines.append(f"    part = part.faces('{face_sel}').shell(-{op.thickness_mm})")

    elif op.op == "fillet":
        sel = _edge_selector(op.selector)
        lines.append(f"    part = part.edges({sel}).fillet({op.radius_mm})")

    elif op.op == "chamfer":
        sel = _edge_selector(op.selector)
        lines.append(f"    part = part.edges({sel}).chamfer({op.distance_mm})")

    return lines


def _emit_component_fn(comp: CadComponent) -> list[str]:
    fn_name = f"build_{comp.component_key}"
    lines = [
        f"def {fn_name}() -> cq.Workplane:",
        f'    """Build component: {comp.name} (material: {comp.material_code})."""',
    ]
    for param in comp.parameters:
        lines.append(f"    # Parameter {param.key}: {param.value} {param.unit} ({param.label})")
    for i, op in enumerate(comp.operations):
        lines.extend(_emit_op(op, i))
    rx, ry, rz = comp.transform.rotation_deg
    if rx:
        lines.append(f"    part = part.rotate((0, 0, 0), (1, 0, 0), {rx})")
    if ry:
        lines.append(f"    part = part.rotate((0, 0, 0), (0, 1, 0), {ry})")
    if rz:
        lines.append(f"    part = part.rotate((0, 0, 0), (0, 0, 1), {rz})")
    if comp.mate is not None:
        lines.append(
            f"    # Relational mate: {comp.mate.child_anchor} -> {comp.mate.parent_key}.{comp.mate.parent_anchor} + offset {comp.mate.offset_mm}"
        )
    if comp.transform.position_mm != (0.0, 0.0, 0.0):
        lines.append(f"    part = part.translate({comp.transform.position_mm})")
    lines.append("    return part")
    return lines


def compile_cad_ir_to_python(doc: CadIrDocument) -> str:
    """Compile a validated CadIrDocument into an editable standalone CadQuery script."""
    lines: list[str] = [
        '"""',
        f"FormFactor Native Parametric CAD Source — {doc.product_name}",
        f"CAD IR Schema Version: {doc.schema_version}",
        f"Units: {doc.units} | Coordinate System: {doc.coordinate_system}",
        f"Target Manufacturing Process: {doc.manufacturing_process} ({doc.profile_code})",
        "",
        "Dependencies: cadquery>=2.4",
        '"""',
        "",
        "import cadquery as cq",
        "",
        "# ============================================================================",
        "# Global Engineering Parameters (mm / deg)",
        "# ============================================================================",
    ]

    if doc.parameters:
        for param in doc.parameters:
            lines.append(
                f"{param.key.upper()} = {param.value}  # {param.label} [{param.unit}]"
            )
    else:
        lines.append("# Component-level dimensions are declared in each component builder below.")

    lines.append("")
    lines.append("# ============================================================================")
    lines.append("# Component Builders")
    lines.append("# ============================================================================")
    lines.append("")

    for comp in doc.components:
        lines.extend(_emit_component_fn(comp))
        lines.append("")

    lines.extend(
        [
            "# ============================================================================",
            "# Assembly Construction & Exports",
            "# ============================================================================",
            "def build_assembly() -> cq.Assembly:",
            f'    assembly = cq.Assembly(name="{doc.product_name}")',
        ]
    )
    for comp in doc.components:
        r = int(comp.color_hex[1:3], 16) / 255.0
        g = int(comp.color_hex[3:5], 16) / 255.0
        b = int(comp.color_hex[5:7], 16) / 255.0
        lines.append(
            f'    assembly.add(build_{comp.component_key}(), name="{comp.component_key}", '
            f"color=cq.Color({r:.3f}, {g:.3f}, {b:.3f}, 1.0))"
        )
    lines.extend(
        [
            "    return assembly",
            "",
            "",
            'if __name__ == "__main__":',
            "    asm = build_assembly()",
            '    asm.save("model.step")',
            '    cq.exporters.export(asm.toCompound(), "model.stl")',
            '    print("Exported model.step and model.stl")',
            "",
        ]
    )
    return "\n".join(lines)
