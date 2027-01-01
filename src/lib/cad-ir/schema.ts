import { z } from "zod";

/**
 * FormFactor CAD Intermediate Representation (IR) v1.0.0
 *
 * Security & Engineering Contract:
 * - Untrusted LLM-generated Python is NEVER executed directly.
 * - All geometry is expressed through this strict, allowlisted operation schema.
 * - Both TypeScript (Next.js / Bedrock orchestration) and Python (CadQuery / OpenCascade worker)
 *   validate against this exact contract.
 * - All internal geometry dimensions are explicitly in millimeters (mm) and angles in degrees (deg).
 */

export const CAD_IR_SCHEMA_VERSION = "1.0.0" as const;

export const ALLOWED_MATERIAL_CODES = [
  "pla",
  "petg",
  "abs",
  "asa",
  "nylon_pa12",
  "tpu_95a",
  "sla_resin_standard",
  "al_6061_t6",
  "ss_304",
  "mild_steel_a36",
  "brass_c360",
  "copper_c110",
  "wood_birch_ply",
  "acrylic_pmma",
  "carbon_fiber_epoxy",
] as const;

export const MaterialCodeSchema = z.enum(ALLOWED_MATERIAL_CODES);

export const AxisSchema = z.enum(["X", "Y", "Z"]);
export const PlaneSchema = z.enum(["XY", "XZ", "YZ"]);
export const FaceSelectorSchema = z.enum(["+Z", "-Z", "+X", "-X", "+Y", "-Y", "none"]);
export const EdgeSelectorSchema = z.enum(["all", "vertical", "top", "bottom"]);

export const Vec3Schema = z.tuple([
  z.number().finite(),
  z.number().finite(),
  z.number().finite(),
]);

export const Point2DSchema = z.tuple([z.number().finite(), z.number().finite()]);

export const NumericParameterSchema = z.object({
  key: z
    .string()
    .regex(/^[a-z][a-z0-9_]{1,40}$/, "Parameter key must be snake_case"),
  label: z.string().min(1).max(80),
  value: z.number().finite(),
  unit: z.enum(["mm", "deg", "count"]),
  min: z.number().finite(),
  max: z.number().finite(),
  step: z.number().positive(),
  description: z.string().max(240).optional(),
});

// Allowlisted B-Rep Operations
export const BoxOpSchema = z.object({
  op: z.literal("box"),
  width_mm: z.number().positive().max(2000),
  depth_mm: z.number().positive().max(2000),
  height_mm: z.number().positive().max(2000),
  centered: z.boolean().default(true),
  offset_mm: Vec3Schema.default([0, 0, 0]),
});

export const CylinderOpSchema = z.object({
  op: z.literal("cylinder"),
  radius_mm: z.number().positive().max(1000),
  height_mm: z.number().positive().max(2000),
  axis: AxisSchema.default("Z"),
  centered: z.boolean().default(true),
  offset_mm: Vec3Schema.default([0, 0, 0]),
});

export const ConeOpSchema = z.object({
  op: z.literal("cone"),
  bottom_radius_mm: z.number().positive().max(1000),
  top_radius_mm: z.number().nonnegative().max(1000),
  height_mm: z.number().positive().max(2000),
  offset_mm: Vec3Schema.default([0, 0, 0]),
});

export const SphereOpSchema = z.object({
  op: z.literal("sphere"),
  radius_mm: z.number().positive().max(1000),
  offset_mm: Vec3Schema.default([0, 0, 0]),
});

export const ExtrudePolygonOpSchema = z.object({
  op: z.literal("extrude_polygon"),
  plane: PlaneSchema.default("XY"),
  points_2d_mm: z.array(Point2DSchema).min(3).max(64),
  height_mm: z.number().positive().max(2000),
  centered: z.boolean().default(false),
  offset_mm: Vec3Schema.default([0, 0, 0]),
});

export const ExtrudeSplineOpSchema = z.object({
  op: z.literal("extrude_spline"),
  plane: PlaneSchema.default("XY"),
  points_2d_mm: z.array(Point2DSchema).min(3).max(64),
  height_mm: z.number().positive().max(2000),
  centered: z.boolean().default(true),
  offset_mm: Vec3Schema.default([0, 0, 0]),
});

export const LoftSectionSchema = z.object({
  offset_mm: z.number().finite().min(-1000).max(1000),
  points_2d_mm: z.array(Point2DSchema).min(3).max(48),
  smooth: z.boolean().default(true),
});

export const LoftSectionsOpSchema = z.object({
  op: z.literal("loft_sections"),
  axis: AxisSchema.default("Z"),
  ruled: z.boolean().default(false),
  sections: z.array(LoftSectionSchema).min(2).max(12),
  offset_mm: Vec3Schema.default([0, 0, 0]),
});

export const RevolveProfileOpSchema = z.object({
  op: z.literal("revolve_profile"),
  points_2d_mm: z.array(Point2DSchema).min(3).max(64),
  angle_deg: z.number().positive().max(360).default(360),
  offset_mm: Vec3Schema.default([0, 0, 0]),
});

export const CutBoxOpSchema = z.object({
  op: z.literal("cut_box"),
  width_mm: z.number().positive().max(2000),
  depth_mm: z.number().positive().max(2000),
  height_mm: z.number().positive().max(2000),
  offset_mm: Vec3Schema.default([0, 0, 0]),
  rotation_deg: Vec3Schema.default([0, 0, 0]),
});

export const CutCylinderOpSchema = z.object({
  op: z.literal("cut_cylinder"),
  radius_mm: z.number().positive().max(1000),
  height_mm: z.number().positive().max(2000),
  axis: AxisSchema.default("Z"),
  offset_mm: Vec3Schema.default([0, 0, 0]),
  rotation_deg: Vec3Schema.default([0, 0, 0]),
});

export const UnionBoxOpSchema = z.object({
  op: z.literal("union_box"),
  width_mm: z.number().positive().max(2000),
  depth_mm: z.number().positive().max(2000),
  height_mm: z.number().positive().max(2000),
  offset_mm: Vec3Schema.default([0, 0, 0]),
  rotation_deg: Vec3Schema.default([0, 0, 0]),
});

export const UnionCylinderOpSchema = z.object({
  op: z.literal("union_cylinder"),
  radius_mm: z.number().positive().max(1000),
  height_mm: z.number().positive().max(2000),
  axis: AxisSchema.default("Z"),
  offset_mm: Vec3Schema.default([0, 0, 0]),
  rotation_deg: Vec3Schema.default([0, 0, 0]),
});

export const ShellOpSchema = z.object({
  op: z.literal("shell"),
  thickness_mm: z.number().positive().max(50),
  open_face: FaceSelectorSchema.default("+Z"),
});

export const FilletOpSchema = z.object({
  op: z.literal("fillet"),
  radius_mm: z.number().positive().max(100),
  selector: EdgeSelectorSchema.default("all"),
});

export const ChamferOpSchema = z.object({
  op: z.literal("chamfer"),
  distance_mm: z.number().positive().max(100),
  selector: EdgeSelectorSchema.default("top"),
});

export const CadOperationSchema = z.discriminatedUnion("op", [
  BoxOpSchema,
  CylinderOpSchema,
  ConeOpSchema,
  SphereOpSchema,
  ExtrudePolygonOpSchema,
  ExtrudeSplineOpSchema,
  LoftSectionsOpSchema,
  RevolveProfileOpSchema,
  CutBoxOpSchema,
  CutCylinderOpSchema,
  UnionBoxOpSchema,
  UnionCylinderOpSchema,
  ShellOpSchema,
  FilletOpSchema,
  ChamferOpSchema,
]);

export const AnchorPointSchema = z.enum([
  "center",
  "top_center",
  "bottom_center",
  "front_center",
  "rear_center",
  "left_center",
  "right_center",
  "top_front",
  "top_rear",
  "bottom_front_left",
  "bottom_front_right",
  "bottom_rear_left",
  "bottom_rear_right",
]);

export const ComponentMateSchema = z.object({
  parent_key: z.string().regex(/^[a-z][a-z0-9_]{1,48}$/),
  parent_anchor: AnchorPointSchema.default("top_center"),
  child_anchor: AnchorPointSchema.default("bottom_center"),
  offset_mm: Vec3Schema.default([0, 0, 0]),
});

export const CadComponentSchema = z.object({
  component_key: z
    .string()
    .regex(/^[a-z][a-z0-9_]{1,48}$/, "Component key must be snake_case"),
  name: z.string().min(1).max(100),
  description: z.string().max(400).optional(),
  material_code: MaterialCodeSchema.default("pla"),
  color_hex: z
    .string()
    .regex(/^#[0-9A-Fa-f]{6}$/)
    .default("#D8D9D5"),
  transform: z
    .object({
      position_mm: Vec3Schema.default([0, 0, 0]),
      rotation_deg: Vec3Schema.default([0, 0, 0]),
    })
    .default({ position_mm: [0, 0, 0], rotation_deg: [0, 0, 0] }),
  mate: ComponentMateSchema.optional(),
  parameters: z.array(NumericParameterSchema).default([]),
  operations: z.array(CadOperationSchema).min(1).max(40),
});

export const CadIrDocumentSchema = z.object({
  schema_version: z.literal(CAD_IR_SCHEMA_VERSION).default(CAD_IR_SCHEMA_VERSION),
  product_name: z.string().min(1).max(140),
  category: z.string().min(1).max(80),
  summary: z.string().min(1).max(600),
  units: z.literal("mm").default("mm"),
  display_units: z.enum(["mm", "cm", "in"]).default("mm"),
  coordinate_system: z.literal("right_handed_z_up").default("right_handed_z_up"),
  manufacturing_process: z
    .enum(["fdm", "sla", "cnc", "injection_moulding"])
    .default("fdm"),
  profile_code: z.string().default("fdm_standard_220"),
  parameters: z.array(NumericParameterSchema).default([]),
  components: z.array(CadComponentSchema).min(1).max(24),
  engineering_notes: z.array(z.string().max(300)).default([]),
  potential_issues: z.array(z.string().max(300)).default([]),
});

export type CadOperation = z.infer<typeof CadOperationSchema>;
export type CadComponent = z.infer<typeof CadComponentSchema>;
export type CadIrDocument = z.infer<typeof CadIrDocumentSchema>;
export type NumericParameter = z.infer<typeof NumericParameterSchema>;

// ============================================================================
// Stage 1 & 2: Requirement Interpretation & Clarification Schema
// ============================================================================

export const EngineeringAssumptionSchema = z.object({
  id: z.string().min(1),
  topic: z.string().min(1),
  proposed_value: z.string().min(1),
  unit: z.string().optional(),
  rationale: z.string().min(1),
  requires_approval: z.boolean().default(true),
});

export const ClarificationQuestionSchema = z.object({
  id: z.string().min(1),
  question: z.string().min(1),
  why_it_matters: z.string().min(1),
  suggested_options: z.array(z.string()).default([]),
  critical: z.boolean().default(true),
});

export const ProductInterpretationSchema = z.object({
  product_name: z.string().min(1).max(140),
  category: z.string().min(1).max(80),
  intended_purpose: z.string().min(1).max(400),
  units: z.enum(["mm", "cm", "in"]).default("mm"),
  manufacturing_process: z
    .enum(["fdm", "sla", "cnc", "injection_moulding"])
    .default("fdm"),
  confirmed_requirements: z.object({
    dimensions: z.array(z.string()).default([]),
    components: z.array(z.string()).default([]),
    materials: z.array(z.string()).default([]),
    functional_requirements: z.array(z.string()).default([]),
    mechanical_requirements: z.array(z.string()).default([]),
    electrical_requirements: z.array(z.string()).default([]),
    aesthetic_preferences: z.array(z.string()).default([]),
    assembly_requirements: z.array(z.string()).default([]),
    constraints: z.array(z.string()).default([]),
  }),
  engineering_assumptions: z.array(EngineeringAssumptionSchema).default([]),
  proposed_suggestions: z.array(z.string()).default([]),
  clarification_questions: z.array(ClarificationQuestionSchema).default([]),
  ready_for_cad_plan: z.boolean(),
  assistant_reply: z.string().min(1),
});

export type ProductInterpretation = z.infer<typeof ProductInterpretationSchema>;

// ============================================================================
// Validation Result Contract (produced by Python OpenCascade/Trimesh engine)
// ============================================================================

export const ValidationCheckSchema = z.object({
  check_id: z.string(),
  name: z.string(),
  status: z.enum(["passed", "failed", "warning", "not_checked", "not_applicable"]),
  actual_measurement: z.string(),
  required_threshold: z.string(),
  severity: z.enum(["critical", "warning", "info"]),
  affected_component: z.string().nullable(),
  explanation: z.string(),
  recommended_correction: z.string().nullable(),
});

export const ValidationReportPayloadSchema = z.object({
  overall_status: z.enum(["passed", "failed", "warning", "not_checked"]),
  manufacturing_process: z.enum(["fdm", "sla", "cnc", "injection_moulding"]),
  profile_code: z.string(),
  engine_name: z.string(),
  engine_version: z.string(),
  summary: z.string(),
  checks: z.array(ValidationCheckSchema),
});

export type ValidationCheck = z.infer<typeof ValidationCheckSchema>;
export type ValidationReportPayload = z.infer<typeof ValidationReportPayloadSchema>;
