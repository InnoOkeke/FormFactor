<p align="center">
  <img src="brand/social/github-banner.svg" alt="FormFactor — AI-Powered Product Engineering & Manufacturing Platform" width="100%" />
</p>

# FormFactor

**Describe it. Design it. Validate it. Manufacture it.**

FormFactor is an AI-native parametric product engineering and manufacturing platform built on **AWS Amplify Gen 3**, **Amazon Bedrock**, and **CadQuery / OpenCascade**. Instead of generating uneditable AI triangle meshes, FormFactor translates natural-language product ideas (and optional reference photographs) into clarified engineering specifications, strict parametric CAD Intermediate Representations (IR), genuine OpenCascade B-Rep solids, deterministic DFM validation reports, and downloadable **STEP, STL, 3MF, GLB, DXF, and native CadQuery `.py`** files.

---

## Core Capabilities

- **Natural-Language & Reference-Photo Interpretation (Amazon Bedrock):**
  - Uses **`deepseek.v3.2`** for requirement extraction, structured CAD planning, conversational part modifications, and bounded error-correction loops.
  - Uses **`eu.amazon.nova-pro-v1:0`** for genuine multimodal reference-image inspection (never faking vision on text-only models).
  - Explicitly separates **confirmed requirements** from **engineering assumptions requiring user approval** and asks targeted clarification questions before building.
- **Secure Parametric CAD Intermediate Representation (IR v1.0.0):**
  - Untrusted LLM-generated Python is **never** executed directly.
  - Both TypeScript (`src/lib/cad-ir/schema.ts`, Zod) and Python (`cad-worker/cad_ir/schema.py`, Pydantic v2) enforce an allowlisted B-Rep operation schema (`box`, `cylinder`, `cone`, `sphere`, `extrude_polygon`, `revolve_profile`, `union_*`, `cut_*`, `shell`, `fillet`, `chamfer`) with explicit millimeter units and stable `component_key` identifiers.
- **Isolated OpenCascade / CadQuery Worker (`cad-worker/`):**
  - Compiles every `CadIrDocument` into clean, human-editable CadQuery `.py` source and executes deterministic OpenCascade B-Rep solid operations.
  - Performs **STEP round-trip re-import verification** (`cq.importers.importStep` + volume parity check) and exports component-tagged `.glb`, `.step`, `.stl`, `.3mf`, and optional `.dxf` files to private Amazon S3 prefixes.
- **Deterministic Geometry & DFM Validation (`cad-worker/engine/validator.py`):**
  - Runs real OpenCascade `BRepCheck_Analyzer` solid checks, STEP round-trip checks, Trimesh watertightness/manifold checks, configurable FDM/SLA build-volume checks, OCCT boolean assembly collision detection, overhang angle analysis, inward ray-cast minimum wall thickness estimation, and material-process compatibility checks.
  - Supports **Stage 7 bounded AI self-correction** (max 2 retries) using real failure diagnostics.
- **Interactive 3D Engineering Studio (`src/components/workspace/`):**
  - Built with Next.js 16, React Three Fiber, Three.js, and Zustand following the solid-colour FormFactor industrial design system (`brand/BRAND_GUIDELINES.md`, `brand/tokens.css`).
  - Independent dark-default 3D viewport (`#171A1F`), Industrial Orange (`#FF7139`) component selection outlines, camera presets (`ISO`, `FRONT`, `SIDE`, `TOP`, `FIT`), Solid/Wireframe toggle, component isolation, Z-plane section inspection, dimension annotations, Undo/Redo, and persistent version snapshots.

---

## Architecture on AWS Amplify Gen 3

```text
Browser (Next.js 16 + React Three Fiber + Three.js + Zustand)
   │
   ├── Auth & Data API (/auth, /rest) ──► AWS Amplify Gen 3 Backend
   │                                       ├── Managed Serverless PostgreSQL (16 tables + strict RLS)
   │                                       └── Built-in Email/Password Auth
   │
   └── Next.js Server Route Handlers (Verified via createServerAuth)
        ├── /api/ai/interpret & /api/ai/plan ──► Amazon Bedrock (deepseek.v3.2 + nova-pro-v1:0)
        ├── /api/cad/generate ─────────────────► Isolated Python CadQuery/OpenCascade Worker
        │                                         (AWS Lambda Container Image / ECS Fargate)
        └── /api/files/presign ────────────────► Amazon S3 (Private per-user prefix + 5-min URLs)
```

---

## Repository Structure

```text
├── amplify.jsonc                          # AWS Amplify Gen 3 full-stack config (Next.js + Postgres + Auth)
├── migrations/                            # Ordered PostgreSQL migrations (schema + RLS + reference seeds)
│   ├── 20261227212357_create_formfactor_core_schema.sql
│   └── 20261227212400_seed_materials_and_manufacturing_profiles.sql
├── brand/                                 # Locked Concept C ("Axis Frame") logos, icons, banners & tokens.css
├── src/
│   ├── app/                               # Landing, Auth, Dashboard, 3D Studio (/projects/[projectId]), API routes
│   ├── components/                        # Brand mark, Theme toggle, Three.js CadViewport, AI & Properties panels
│   ├── lib/                               # Amplify client/server helpers, CAD IR Zod schema, Bedrock orchestrator
│   └── store/                             # Zustand studio store (Undo/Redo, selection, versions, validation)
├── cad-worker/                            # Isolated Python CadQuery + OpenCascade + Trimesh engine & Dockerfile
│   ├── cad_ir/schema.py                   # Pydantic v2 mirror of CAD IR v1.0.0
│   ├── engine/                            # codegen.py, builder.py, validator.py
│   ├── handler.py                         # AWS Lambda Container & local HTTP worker entrypoint
│   └── tests/test_cad_engine.py           # Automated pytest suite
└── tests/                                 # Node/TS automated tests for CAD IR validation & JSON extraction
```

---

## Deploying to AWS Amplify Gen 3

### 1. Install the AWS Amplify Skill (AWS Agent Toolkit)
```bash
aws agent-toolkit add-skill --skill-name aws-amplify
```

### 2. Connect Repository & Deploy
1. Connect `https://github.com/InnoOkeke/FormFactor.git` in the AWS Amplify Gen 3 console (or deploy via `aws amplifygen3 deploy`).
2. Amplify Gen 3 reads `amplify.jsonc`, provisions the managed PostgreSQL database and built-in Auth, applies both SQL migrations in `migrations/`, and builds the Next.js app using `@aws-amplifygen3/adapter-nextjs`.
3. Connect the first-party passwordless AWS integrations to your environment:
   ```bash
   aws amplifygen3 integration connect bedrock --name bedrock_ai -e preview
   aws amplifygen3 integration connect s3 --name cad_exports --id <your-encrypted-s3-bucket> -e preview
   ```
4. Configure optional environment variables for model overrides and the Python CAD worker:
   - `BEDROCK_REGION` (e.g., `eu-north-1`)
   - `BEDROCK_ENGINEERING_MODEL_ID` (default: `deepseek.v3.2`)
   - `BEDROCK_VISION_MODEL_ID` (default: `eu.amazon.nova-pro-v1:0`)
   - `CAD_WORKER_URL` or `CAD_WORKER_LAMBDA_NAME` (deployed from `cad-worker/Dockerfile`)

---

## Local Development & Automated Tests

```bash
# 1. Install dependencies
npm install

# 2. Run TypeScript check, automated tests, and production build
npm run typecheck
npm run test
npm run build

# 3. Run Python CAD IR & codegen tests
python -m pytest cad-worker/tests/test_cad_engine.py
```

### Deploying the Isolated Python CAD Worker (`cad-worker/`)
Build and push `cad-worker/Dockerfile` to Amazon ECR and create an AWS Lambda Container Image function (recommended: 3008 MB RAM, 120 s timeout, `$0` idle cost) with write permissions to your encrypted S3 bucket, then set `CAD_WORKER_LAMBDA_NAME` or `CAD_WORKER_URL` in your Amplify environment.

---

## Security & Engineering Integrity

- **Row-Level Security (RLS):** Every user table in `migrations/` enables PostgreSQL RLS with explicit `SELECT`, `INSERT`, `UPDATE`, and `DELETE` policies scoped to `(select auth.uid()) = owner_id`.
- **Zero Untrusted Code Execution:** AI models emit validated JSON CAD IR operations only—never arbitrary Python executed on the host.
- **Private-by-Default Artifacts:** All engineering files are stored under `users/{owner_id}/designs/{design_id}/v{n}/...` and served via 5-minute presigned S3 URLs after server-side session verification.
- **No Fabricated Results:** Validation statuses, STEP round-trip checks, and errors reflect actual engine execution.
