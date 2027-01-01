import test from "node:test";
import assert from "node:assert/strict";
import {
  CadIrDocumentSchema,
  ProductInterpretationSchema,
  type CadIrDocument,
} from "@/lib/cad-ir/schema";
import {
  compileCadIrToCadQueryPy,
  displayToMm,
  formatDimension,
  mmToDisplay,
} from "@/lib/cad-ir/codegen";
import {
  extractJsonObject,
  normalizeCadIrRaw,
} from "@/lib/ai/bedrock-orchestrator";
import {
  checkRateLimit,
  rateLimitHeaders,
  resetRateLimitStoreForTests,
} from "@/lib/security/rate-limit";

function buildValidDeskLampIr(): CadIrDocument {
  return CadIrDocumentSchema.parse({
    schema_version: "1.0.0",
    product_name: "Adjustable Desk Lamp",
    category: "desk_hardware",
    summary: "Circular base with USB-C port, two-segment arm, and LED head.",
    units: "mm",
    display_units: "mm",
    coordinate_system: "right_handed_z_up",
    manufacturing_process: "fdm",
    profile_code: "fdm_large_300",
    parameters: [
      {
        key: "base_radius",
        label: "Base Radius",
        value: 65,
        unit: "mm",
        min: 45,
        max: 100,
        step: 2.5,
      },
    ],
    components: [
      {
        component_key: "base_housing",
        name: "Circular Base Housing",
        material_code: "al_6061_t6",
        color_hex: "#292E36",
        transform: { position_mm: [0, 0, 0], rotation_deg: [0, 0, 0] },
        operations: [
          {
            op: "cylinder",
            radius_mm: 65,
            height_mm: 22,
            axis: "Z",
            centered: false,
            offset_mm: [0, 0, 0],
          },
          {
            op: "cut_box",
            width_mm: 12,
            depth_mm: 16,
            height_mm: 6,
            offset_mm: [60, 0, 10],
            rotation_deg: [0, 0, 0],
          },
          { op: "chamfer", distance_mm: 2, selector: "top" },
        ],
      },
      {
        component_key: "led_diffuser",
        name: "LED Diffuser Lens",
        material_code: "acrylic_pmma",
        color_hex: "#F5F4F0",
        transform: { position_mm: [40, 0, 180], rotation_deg: [0, 15, 0] },
        operations: [
          {
            op: "box",
            width_mm: 80,
            depth_mm: 30,
            height_mm: 4,
            centered: true,
            offset_mm: [0, 0, 0],
          },
        ],
      },
    ],
  });
}

test("CadIrDocumentSchema accepts a valid multi-component assembly", () => {
  const doc = buildValidDeskLampIr();
  assert.equal(doc.components.length, 2);
  assert.equal(doc.components[0].component_key, "base_housing");
  assert.equal(doc.units, "mm");
});

test("CadIrDocumentSchema rejects negative dimensions, oversized parts, and untrusted ops", () => {
  const valid = buildValidDeskLampIr();

  // Negative dimension
  const neg = structuredClone(valid);
  (neg.components[0].operations[0] as { radius_mm: number }).radius_mm = -12;
  assert.throws(() => CadIrDocumentSchema.parse(neg));

  // Exceeds 2000mm upper safety bound
  const huge = structuredClone(valid);
  (huge.components[1].operations[0] as { width_mm: number }).width_mm = 5000;
  assert.throws(() => CadIrDocumentSchema.parse(huge));

  // Disallowed arbitrary operation
  const badOp = structuredClone(valid) as unknown as Record<string, unknown>;
  (
    (badOp.components as Array<{ operations: unknown[] }>)[0].operations
  ).push({ op: "run_shell", cmd: "whoami" });
  assert.throws(() => CadIrDocumentSchema.parse(badOp));

  // Non-snake_case component key
  const badKey = structuredClone(valid);
  badKey.components[0].component_key = "Base Housing!!";
  assert.throws(() => CadIrDocumentSchema.parse(badKey));
});

test("ProductInterpretationSchema preserves distinction between confirmed specs and assumptions", () => {
  const parsed = ProductInterpretationSchema.parse({
    product_name: "Raspberry Pi Enclosure",
    category: "electronics_enclosure",
    intended_purpose: "Protective ventilated desktop case",
    units: "mm",
    manufacturing_process: "fdm",
    confirmed_requirements: {
      dimensions: ["90 mm x 65 mm footprint"],
      components: ["bottom_shell", "detachable_lid"],
      materials: ["PETG"],
    },
    engineering_assumptions: [
      {
        id: "wall_t",
        topic: "Wall thickness",
        proposed_value: "2.4",
        unit: "mm",
        rationale: "6 perimeters at 0.4 mm nozzle for rigid snap-fit housing",
        requires_approval: true,
      },
    ],
    clarification_questions: [
      {
        id: "vents",
        question: "Do you want top ventilation slots or a solid dust-proof lid?",
        why_it_matters: "Affects thermal dissipation and print support needs.",
        suggested_options: ["Slotted lid", "Solid lid"],
        critical: true,
      },
    ],
    ready_for_cad_plan: false,
    assistant_reply: "Please confirm wall thickness and lid ventilation preference.",
  });

  assert.equal(parsed.ready_for_cad_plan, false);
  assert.equal(parsed.engineering_assumptions[0].requires_approval, true);
  assert.equal(parsed.confirmed_requirements.components.length, 2);
});

test("extractJsonObject handles raw JSON, fenced blocks, and DeepSeek reasoning prose", () => {
  assert.deepEqual(extractJsonObject('{"ok": true, "n": 42}'), { ok: true, n: 42 });

  const fenced = 'Here is the plan:\n```json\n{"product_name":"Clamp","count":2}\n```\nDone.';
  assert.deepEqual(extractJsonObject(fenced), { product_name: "Clamp", count: 2 });

  const proseWrapped = 'Thinking through tolerances...\n{"status":"ready","mm":15.5}\nEnd of reply.';
  assert.deepEqual(extractJsonObject(proseWrapped), { status: "ready", mm: 15.5 });

  assert.throws(() => extractJsonObject("No structured output here at all."));
});

test("compileCadIrToCadQueryPy emits deterministic, editable CadQuery Python source", () => {
  const doc = buildValidDeskLampIr();
  const py = compileCadIrToCadQueryPy(doc);

  assert.match(py, /^"""[\s\S]*FormFactor Native Parametric CAD Source/);
  assert.match(py, /import cadquery as cq/);
  assert.match(py, /BASE_RADIUS = 65/);
  assert.match(py, /def build_base_housing\(\) -> cq\.Workplane:/);
  assert.match(py, /def build_led_diffuser\(\) -> cq\.Workplane:/);
  assert.match(py, /part = part\.cut\(tool_1\)/);
  assert.match(py, /part = part\.edges\(">Z"\)\.chamfer\(2\)/);
  assert.match(py, /asm\.save\("model\.step"\)/);
  assert.match(py, /cq\.exporters\.export\(asm\.toCompound\(\), "model\.stl"\)/);
});

test("Unit conversion helpers round-trip accurately across mm, cm, and in", () => {
  assert.equal(mmToDisplay(25.4, "in"), 1);
  assert.equal(displayToMm(1, "in"), 25.4);
  assert.equal(mmToDisplay(140, "cm"), 14);
  assert.equal(displayToMm(14, "cm"), 140);
  assert.equal(formatDimension(140, "mm"), "140.0 mm");
  assert.equal(formatDimension(140, "cm"), "14.00 cm");
  assert.equal(formatDimension(25.4, "in"), "1.000 in");
});

test("Sliding-window rate limiter enforces caps per user and resets cleanly after window", () => {
  resetRateLimitStoreForTests();
  const cfg = { bucket: "ai:test", limit: 2, windowMs: 10_000 };

  const r1 = checkRateLimit("user-1", cfg, 1000);
  assert.equal(r1.allowed, true);
  assert.equal(r1.remaining, 1);

  const r2 = checkRateLimit("user-1", cfg, 2000);
  assert.equal(r2.allowed, true);
  assert.equal(r2.remaining, 0);

  // Third call within window is blocked with Retry-After header
  const r3 = checkRateLimit("user-1", cfg, 3000);
  assert.equal(r3.allowed, false);
  assert.equal(r3.retryAfterSeconds, 8);
  const headers = rateLimitHeaders(r3);
  assert.equal(headers["Retry-After"], "8");
  assert.equal(headers["X-RateLimit-Remaining"], "0");

  // Independent user is unaffected
  const other = checkRateLimit("user-2", cfg, 3000);
  assert.equal(other.allowed, true);

  // Original user recovers once window slides past first request
  const recovered = checkRateLimit("user-1", cfg, 11_500);
  assert.equal(recovered.allowed, true);
});

test("normalizeCadIrRaw repairs missing top-level metadata and parameter labels without relaxing geometry bounds", () => {
  const normalized = normalizeCadIrRaw(
    {
      components: [
        {
          component_key: "Base-Plate",
          material_code: "PETG generic",
          parameters: [
            { key: "wall_thickness", value: 2.4, unit: "millimeters", min: 1.2, max: 6, step: 0.2 },
          ],
          operations: [
            { op: "box", width_mm: 80, depth_mm: 60, height_mm: 10 },
          ],
        },
      ],
    },
    {
      product_name: "Desk Stand",
      category: "desk_hardware",
      summary: "Compact FDM desk stand.",
      manufacturing_process: "fdm",
      profile_code: "fdm_standard_220",
    }
  );

  const parsed = CadIrDocumentSchema.parse(normalized);
  assert.equal(parsed.product_name, "Desk Stand");
  assert.equal(parsed.category, "desk_hardware");
  assert.equal(parsed.summary, "Compact FDM desk stand.");
  assert.equal(parsed.components[0].component_key, "base_plate");
  assert.equal(parsed.components[0].material_code, "petg");
  assert.equal(parsed.components[0].parameters[0].label, "Wall Thickness");
  assert.equal(parsed.components[0].parameters[0].unit, "mm");

  // Still strictly rejects oversized or disallowed operations
  const bad = normalizeCadIrRaw(
    {
      components: [
        {
          component_key: "bad_part",
          operations: [{ op: "box", width_mm: 5000, depth_mm: 10, height_mm: 10 }],
        },
      ],
    },
    { product_name: "Bad", category: "test", summary: "Bad" }
  );
  assert.throws(() => CadIrDocumentSchema.parse(bad));
});

test("CadIrDocumentSchema and CadQuery compiler support smooth loft_sections and extrude_spline NURBS ops", () => {
  const doc = CadIrDocumentSchema.parse({
    schema_version: "1.0.0",
    product_name: "Aerodynamic Scale Coupe Shell",
    category: "automotive_model",
    summary: "Multi-station lofted body shell with spline side aero wing.",
    units: "mm",
    display_units: "mm",
    coordinate_system: "right_handed_z_up",
    manufacturing_process: "fdm",
    profile_code: "fdm_standard_220",
    components: [
      {
        component_key: "aero_body_shell",
        name: "Lofted Aerodynamic Body Shell",
        material_code: "pla",
        color_hex: "#D93B2B",
        operations: [
          {
            op: "loft_sections",
            axis: "X",
            ruled: false,
            sections: [
              { offset_mm: -80, points_2d_mm: [[-30, 8], [30, 8], [26, 22], [-26, 22]], smooth: true },
              { offset_mm: 0, points_2d_mm: [[-42, 8], [42, 8], [34, 46], [-34, 46]], smooth: true },
              { offset_mm: 85, points_2d_mm: [[-36, 10], [36, 10], [30, 32], [-30, 32]], smooth: true },
            ],
          },
        ],
      },
      {
        component_key: "rear_wing",
        name: "Rear Aerofoil Wing",
        material_code: "carbon_fiber_epoxy",
        color_hex: "#1A1D22",
        transform: { position_mm: [78, 0, 44], rotation_deg: [0, 0, 0] },
        operations: [
          {
            op: "extrude_spline",
            plane: "XZ",
            points_2d_mm: [[-12, 0], [0, 3], [14, 1], [0, -1]],
            height_mm: 72,
            centered: true,
          },
        ],
      },
    ],
  });

  const py = compileCadIrToCadQueryPy(doc);
  assert.match(py, /\.loft\(combine=True, ruled=False\)/);
  assert.match(py, /\.spline\(\[\(-12, 0\), \(0, 3\), \(14, 1\), \(0, -1\)\], periodic=True\)\.close\(\)\.extrude\(36, both=True\)/);
});

test("Relational component mate validates cleanly and strips unknown parent references in normalizer", () => {
  const normalized = normalizeCadIrRaw(
    {
      components: [
        {
          component_key: "base_chassis",
          name: "Base Chassis",
          material_code: "al_6061_t6",
          operations: [{ op: "box", width_mm: 120, depth_mm: 80, height_mm: 16 }],
        },
        {
          component_key: "upper_canopy",
          name: "Upper Canopy",
          material_code: "acrylic_pmma",
          mate: {
            parent_key: "base_chassis",
            parent_anchor: "top_center",
            child_anchor: "bottom_center",
            offset_mm: [0, 0, -1],
          },
          operations: [{ op: "box", width_mm: 70, depth_mm: 50, height_mm: 22 }],
        },
        {
          component_key: "orphan_guard",
          name: "Orphan Guard",
          material_code: "pla",
          mate: {
            parent_key: "nonexistent_part",
            parent_anchor: "top_center",
            child_anchor: "bottom_center",
            offset_mm: [0, 0, 0],
          },
          operations: [{ op: "box", width_mm: 20, depth_mm: 20, height_mm: 10 }],
        },
      ],
    },
    { product_name: "Mated Assembly", category: "hardware", summary: "Mated assembly test" }
  );

  const parsed = CadIrDocumentSchema.parse(normalized);
  assert.equal(parsed.components[1].mate?.parent_key, "base_chassis");
  assert.equal(parsed.components[1].mate?.parent_anchor, "top_center");
  assert.equal(parsed.components[2].mate, undefined);
});
