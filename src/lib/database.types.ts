export type UnitSystem = "mm" | "cm" | "in";

export type ManufacturingProcess = "fdm" | "sla" | "cnc" | "injection_moulding";

export type CadJobStatus =
  | "queued"
  | "interpreting"
  | "awaiting_clarification"
  | "planning"
  | "generating"
  | "validating"
  | "correcting"
  | "completed"
  | "failed"
  | "cancelled";

export type ValidationCheckStatus =
  | "passed"
  | "failed"
  | "warning"
  | "not_checked"
  | "not_applicable";

export type ExportFormat = "step" | "stl" | "3mf" | "glb" | "dxf" | "py";

export interface ProjectRecord {
  id: string;
  owner_id: string;
  organization_id: string | null;
  name: string;
  description: string | null;
  folder: string | null;
  default_units: UnitSystem;
  default_process: ManufacturingProcess;
  created_at: string;
  updated_at: string;
}

export interface DesignRecord {
  id: string;
  owner_id: string;
  project_id: string;
  name: string;
  category: string | null;
  active_version_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface DesignVersionRecord {
  id: string;
  owner_id: string;
  design_id: string;
  version_number: number;
  summary: string | null;
  units: UnitSystem;
  manufacturing_process: ManufacturingProcess;
  cad_ir_schema_version: string;
  cad_ir: Record<string, unknown> | null;
  bounding_box_mm: { x: number; y: number; z: number } | null;
  estimated_volume_cm3: number | null;
  estimated_mass_g: number | null;
  created_at: string;
}

export interface ComponentRecord {
  id: string;
  owner_id: string;
  design_version_id: string;
  stable_component_key: string;
  name: string;
  material_code: string | null;
  parameters: Record<string, unknown>;
  dimensions_mm: { x: number; y: number; z: number } | null;
  volume_cm3: number | null;
  mass_g: number | null;
  created_at: string;
  updated_at: string;
}

export interface MaterialRecord {
  code: string;
  name: string;
  category: "plastic" | "metal" | "other";
  density_g_cm3: number;
  tensile_strength_mpa: number | null;
  yield_strength_mpa: number | null;
  elastic_modulus_gpa: number | null;
  max_service_temp_c: number | null;
  compatible_processes: ManufacturingProcess[];
  source_reference: string;
  is_generic_reference: boolean;
  limitations: string | null;
}

export interface ManufacturingProfileRecord {
  code: string;
  name: string;
  process: ManufacturingProcess;
  build_volume_x_mm: number;
  build_volume_y_mm: number;
  build_volume_z_mm: number;
  min_wall_thickness_mm: number;
  max_overhang_deg: number;
  min_clearance_mm: number;
  is_validated_in_mvp: boolean;
  notes: string | null;
}
