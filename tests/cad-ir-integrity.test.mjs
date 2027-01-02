import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const root = resolve(process.cwd());

test("TypeScript and Python CAD IR schemas enforce identical allowlisted operations", () => {
  const tsSchema = readFileSync(resolve(root, "src/lib/cad-ir/schema.ts"), "utf-8");
  const pySchema = readFileSync(resolve(root, "cad-worker/cad_ir/schema.py"), "utf-8");

  const expectedOps = [
    "box",
    "cylinder",
    "cone",
    "sphere",
    "extrude_polygon",
    "extrude_spline",
    "loft_sections",
    "revolve_profile",
    "cut_box",
    "cut_cylinder",
    "union_box",
    "union_cylinder",
    "shell",
    "fillet",
    "chamfer",
  ];

  for (const op of expectedOps) {
    assert.match(tsSchema, new RegExp(`z\\.literal\\("${op}"\\)`), `Missing ${op} in TS schema`);
    assert.match(pySchema, new RegExp(`Literal\\["${op}"\\]`), `Missing ${op} in Python schema`);
  }
});

test("Material catalog in TS matches SQL seed migration material codes", () => {
  const seedSql = readFileSync(
    resolve(root, "migrations/20261227212400_seed_materials_and_manufacturing_profiles.sql"),
    "utf-8"
  );
  const tsCatalog = readFileSync(resolve(root, "src/lib/materials-catalog.ts"), "utf-8");
  const pyBuilder = readFileSync(resolve(root, "cad-worker/engine/builder.py"), "utf-8");

  const requiredMaterials = [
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
  ];

  for (const code of requiredMaterials) {
    assert.match(seedSql, new RegExp(`'${code}'`), `Missing ${code} in SQL seed`);
    assert.match(tsCatalog, new RegExp(`code:\\s*"${code}"`), `Missing ${code} in TS catalog`);
    assert.match(pyBuilder, new RegExp(`"${code}":`), `Missing ${code} density in Python builder`);
  }
});

test("Seed migration explicitly marks CNC and Injection Moulding as not validated in MVP", () => {
  const seedSql = readFileSync(
    resolve(root, "migrations/20261227212400_seed_materials_and_manufacturing_profiles.sql"),
    "utf-8"
  );
  assert.match(seedSql, /'cnc_3axis_framework'[\s\S]*?false,/);
  assert.match(seedSql, /'injection_moulding_framework'[\s\S]*?false,/);
});

test("CAD worker never uses unvalidated eval() or exec() and AST sandbox enforces strict allowlist", () => {
  const nonSandboxFiles = [
    "cad-worker/cad_ir/schema.py",
    "cad-worker/engine/codegen.py",
    "cad-worker/engine/builder.py",
    "cad-worker/engine/ff_parts.py",
    "cad-worker/engine/validator.py",
    "cad-worker/handler.py",
  ];
  for (const rel of nonSandboxFiles) {
    const content = readFileSync(resolve(root, rel), "utf-8");
    assert.doesNotMatch(content, /\b(eval|exec)\s*\(/, `Disallowed eval/exec in ${rel}`);
  }
  const sandboxSrc = readFileSync(resolve(root, "cad-worker/engine/sandbox.py"), "utf-8");
  assert.match(sandboxSrc, /def validate_cadquery_ast\(/);
  assert.match(sandboxSrc, /ALLOWED_IMPORTS\s*=\s*\{"cadquery",\s*"math",\s*"ff_parts"\}/);
  assert.match(sandboxSrc, /FORBIDDEN_CALL_NAMES/);
});
