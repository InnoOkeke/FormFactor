import type { CadComponent, CadIrDocument, CadOperation } from "@/lib/cad-ir/schema";
import type { UnitSystem } from "@/lib/database.types";

/**
 * Explicit dimensional unit conversion utilities.
 * All internal CAD IR geometry is stored in millimeters (mm).
 */
export function mmToDisplay(mm: number, units: UnitSystem): number {
  if (units === "cm") return mm / 10;
  if (units === "in") return mm / 25.4;
  return mm;
}

export function displayToMm(value: number, units: UnitSystem): number {
  if (units === "cm") return value * 10;
  if (units === "in") return value * 25.4;
  return value;
}

export function formatDimension(mm: number, units: UnitSystem, decimals?: number): string {
  const converted = mmToDisplay(mm, units);
  const dp = decimals ?? (units === "in" ? 3 : units === "cm" ? 2 : 1);
  return `${converted.toFixed(dp)} ${units}`;
}

function axisPlane(axis: "X" | "Y" | "Z"): string {
  return axis === "Z" ? "XY" : axis === "X" ? "YZ" : "XZ";
}

function edgeSelector(selector: "all" | "vertical" | "top" | "bottom"): string {
  if (selector === "vertical") return '"|Z"';
  if (selector === "top") return '">Z"';
  if (selector === "bottom") return '"<Z"';
  return "";
}

function emitOp(op: CadOperation, idx: number): string[] {
  const lines: string[] = [];
  switch (op.op) {
    case "box": {
      const centered = op.centered ? "(True, True, True)" : "(True, True, False)";
      lines.push(
        `    part = cq.Workplane('XY').box(${op.width_mm}, ${op.depth_mm}, ${op.height_mm}, centered=${centered})`
      );
      if (op.offset_mm.some((v) => v !== 0)) {
        lines.push(`    part = part.translate((${op.offset_mm.join(", ")}))`);
      }
      break;
    }
    case "cylinder": {
      const plane = axisPlane(op.axis);
      if (op.centered) {
        lines.push(
          `    part = cq.Workplane('${plane}').circle(${op.radius_mm}).extrude(${op.height_mm / 2}, both=True)`
        );
      } else {
        lines.push(
          `    part = cq.Workplane('${plane}').circle(${op.radius_mm}).extrude(${op.height_mm})`
        );
      }
      if (op.offset_mm.some((v) => v !== 0)) {
        lines.push(`    part = part.translate((${op.offset_mm.join(", ")}))`);
      }
      break;
    }
    case "cone": {
      lines.push(
        `    part = cq.Workplane('XY').add(cq.Solid.makeCone(${op.bottom_radius_mm}, ${op.top_radius_mm}, ${op.height_mm}))`
      );
      if (op.offset_mm.some((v) => v !== 0)) {
        lines.push(`    part = part.translate((${op.offset_mm.join(", ")}))`);
      }
      break;
    }
    case "sphere": {
      lines.push(
        `    part = cq.Workplane('XY').add(cq.Solid.makeSphere(${op.radius_mm}))`
      );
      if (op.offset_mm.some((v) => v !== 0)) {
        lines.push(`    part = part.translate((${op.offset_mm.join(", ")}))`);
      }
      break;
    }
    case "extrude_polygon": {
      const pts = op.points_2d_mm.map(([x, y]) => `(${x}, ${y})`).join(", ");
      const ext = op.centered ? `${op.height_mm / 2}, both=True` : `${op.height_mm}`;
      lines.push(
        `    part = cq.Workplane('${op.plane}').polyline([${pts}]).close().extrude(${ext})`
      );
      if (op.offset_mm.some((v) => v !== 0)) {
        lines.push(`    part = part.translate((${op.offset_mm.join(", ")}))`);
      }
      break;
    }
    case "extrude_spline": {
      const pts = op.points_2d_mm.map(([x, y]) => `(${x}, ${y})`).join(", ");
      const ext = op.centered ? `${op.height_mm / 2}, both=True` : `${op.height_mm}`;
      lines.push(
        `    part = cq.Workplane('${op.plane}').spline([${pts}], periodic=True).close().extrude(${ext})`
      );
      if (op.offset_mm.some((v) => v !== 0)) {
        lines.push(`    part = part.translate((${op.offset_mm.join(", ")}))`);
      }
      break;
    }
    case "loft_sections": {
      const plane = axisPlane(op.axis);
      const sorted = [...op.sections].sort((a, b) => a.offset_mm - b.offset_mm);
      lines.push(`    part = cq.Workplane('${plane}')`);
      let prev = 0;
      for (const sec of sorted) {
        const delta = Number((sec.offset_mm - prev).toFixed(3));
        prev = sec.offset_mm;
        const pts = sec.points_2d_mm.map(([x, y]) => `(${x}, ${y})`).join(", ");
        const curve = sec.smooth
          ? `spline([${pts}], periodic=True)`
          : `polyline([${pts}])`;
        lines.push(`    part = part.workplane(offset=${delta}).${curve}.close()`);
      }
      lines.push(`    part = part.loft(combine=True, ruled=${op.ruled ? "True" : "False"})`);
      if (op.offset_mm.some((v) => v !== 0)) {
        lines.push(`    part = part.translate((${op.offset_mm.join(", ")}))`);
      }
      break;
    }
    case "revolve_profile": {
      const pts = op.points_2d_mm.map(([r, z]) => `(${r}, ${z})`).join(", ");
      lines.push(
        `    part = cq.Workplane('XZ').polyline([${pts}]).close().revolve(${op.angle_deg}, (0, 0, 0), (0, 1, 0))`
      );
      if (op.offset_mm.some((v) => v !== 0)) {
        lines.push(`    part = part.translate((${op.offset_mm.join(", ")}))`);
      }
      break;
    }
    case "cut_box":
    case "union_box": {
      const tool = `tool_${idx}`;
      const method = op.op === "cut_box" ? "cut" : "union";
      lines.push(
        `    ${tool} = cq.Workplane('XY').box(${op.width_mm}, ${op.depth_mm}, ${op.height_mm}, centered=(True, True, True))`
      );
      const [rx, ry, rz] = op.rotation_deg;
      if (rx) lines.push(`    ${tool} = ${tool}.rotate((0, 0, 0), (1, 0, 0), ${rx})`);
      if (ry) lines.push(`    ${tool} = ${tool}.rotate((0, 0, 0), (0, 1, 0), ${ry})`);
      if (rz) lines.push(`    ${tool} = ${tool}.rotate((0, 0, 0), (0, 0, 1), ${rz})`);
      if (op.offset_mm.some((v) => v !== 0)) {
        lines.push(`    ${tool} = ${tool}.translate((${op.offset_mm.join(", ")}))`);
      }
      lines.push(`    part = part.${method}(${tool})`);
      break;
    }
    case "cut_cylinder":
    case "union_cylinder": {
      const tool = `tool_${idx}`;
      const method = op.op === "cut_cylinder" ? "cut" : "union";
      const plane = axisPlane(op.axis);
      lines.push(
        `    ${tool} = cq.Workplane('${plane}').circle(${op.radius_mm}).extrude(${op.height_mm / 2}, both=True)`
      );
      const [rx, ry, rz] = op.rotation_deg;
      if (rx) lines.push(`    ${tool} = ${tool}.rotate((0, 0, 0), (1, 0, 0), ${rx})`);
      if (ry) lines.push(`    ${tool} = ${tool}.rotate((0, 0, 0), (0, 1, 0), ${ry})`);
      if (rz) lines.push(`    ${tool} = ${tool}.rotate((0, 0, 0), (0, 0, 1), ${rz})`);
      if (op.offset_mm.some((v) => v !== 0)) {
        lines.push(`    ${tool} = ${tool}.translate((${op.offset_mm.join(", ")}))`);
      }
      lines.push(`    part = part.${method}(${tool})`);
      break;
    }
    case "shell": {
      if (op.open_face === "none") {
        lines.push(`    part = part.shell(-${op.thickness_mm})`);
      } else {
        const sel = op.open_face.replace("+", ">").replace("-", "<");
        lines.push(`    part = part.faces('${sel}').shell(-${op.thickness_mm})`);
      }
      break;
    }
    case "fillet": {
      lines.push(`    part = part.edges(${edgeSelector(op.selector)}).fillet(${op.radius_mm})`);
      break;
    }
    case "chamfer": {
      lines.push(
        `    part = part.edges(${edgeSelector(op.selector)}).chamfer(${op.distance_mm})`
      );
      break;
    }
  }
  return lines;
}

function emitComponent(comp: CadComponent): string[] {
  const lines = [
    `def build_${comp.component_key}() -> cq.Workplane:`,
    `    """Build component: ${comp.name} (material: ${comp.material_code})."""`,
  ];
  for (const param of comp.parameters) {
    lines.push(`    # Parameter ${param.key}: ${param.value} ${param.unit} (${param.label})`);
  }
  comp.operations.forEach((op, idx) => {
    lines.push(...emitOp(op, idx));
  });
  const [rx, ry, rz] = comp.transform.rotation_deg;
  if (rx) lines.push(`    part = part.rotate((0, 0, 0), (1, 0, 0), ${rx})`);
  if (ry) lines.push(`    part = part.rotate((0, 0, 0), (0, 1, 0), ${ry})`);
  if (rz) lines.push(`    part = part.rotate((0, 0, 0), (0, 0, 1), ${rz})`);
  if (comp.mate) {
    lines.push(
      `    # Relational mate: ${comp.mate.child_anchor} -> ${comp.mate.parent_key}.${comp.mate.parent_anchor} + offset (${comp.mate.offset_mm.join(", ")})`
    );
  }
  if (comp.transform.position_mm.some((v) => v !== 0)) {
    lines.push(`    part = part.translate((${comp.transform.position_mm.join(", ")}))`);
  }
  lines.push("    return part");
  return lines;
}

/**
 * Deterministic TypeScript mirror of cad-worker/engine/codegen.py.
 * Compiles a validated CadIrDocument into clean, editable CadQuery Python (.py) source.
 */
export function compileCadIrToCadQueryPy(doc: CadIrDocument): string {
  const lines: string[] = [
    '"""',
    `FormFactor Native Parametric CAD Source — ${doc.product_name}`,
    `CAD IR Schema Version: ${doc.schema_version}`,
    `Units: ${doc.units} | Coordinate System: ${doc.coordinate_system}`,
    `Target Manufacturing Process: ${doc.manufacturing_process} (${doc.profile_code})`,
    "",
    "Dependencies: cadquery>=2.4",
    '"""',
    "",
    "import cadquery as cq",
    "",
    "# Global Engineering Parameters (mm / deg)",
  ];

  if (doc.parameters.length > 0) {
    for (const p of doc.parameters) {
      lines.push(`${p.key.toUpperCase()} = ${p.value}  # ${p.label} [${p.unit}]`);
    }
  } else {
    lines.push("# Component-level dimensions are defined in each builder below.");
  }

  lines.push("");
  for (const comp of doc.components) {
    lines.push(...emitComponent(comp));
    lines.push("");
  }

  lines.push("def build_assembly() -> cq.Assembly:");
  lines.push(`    assembly = cq.Assembly(name=${JSON.stringify(doc.product_name)})`);
  for (const comp of doc.components) {
    const r = (parseInt(comp.color_hex.slice(1, 3), 16) / 255).toFixed(3);
    const g = (parseInt(comp.color_hex.slice(3, 5), 16) / 255).toFixed(3);
    const b = (parseInt(comp.color_hex.slice(5, 7), 16) / 255).toFixed(3);
    lines.push(
      `    assembly.add(build_${comp.component_key}(), name="${comp.component_key}", color=cq.Color(${r}, ${g}, ${b}, 1.0))`
    );
  }
  lines.push("    return assembly");
  lines.push("");
  lines.push('if __name__ == "__main__":');
  lines.push("    asm = build_assembly()");
  lines.push('    asm.save("model.step")');
  lines.push('    cq.exporters.export(asm.toCompound(), "model.stl")');
  lines.push('    print("Exported model.step and model.stl")');
  lines.push("");

  return lines.join("\n");
}
