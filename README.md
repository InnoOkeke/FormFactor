<p align="center">
  <img src="brand/social/github-banner.svg" alt="FormFactor — Describe it. Play with it. Validate it. Manufacture it." width="100%" />
</p>

# FormFactor

**Describe it. Play with it. Validate it. Manufacture it.**

Built for the **AWS Builder Center "Amplify Your Ideas" Hackathon** on **AWS Amplify Gen 3**, **Amazon Bedrock**, **AWS Lambda Container Images**, **Amazon S3**, and **OpenCascade / CadQuery**.

FormFactor turns plain-language ideas into **live, interactive 3D digital twins** backed by **genuine manufacturable B-Rep CAD**. Most text-to-3D tools output hollow, uneditable triangle soups you can neither modify nor 3D-print reliably; traditional CAD suites take months to learn and shut out non-engineers. FormFactor bridges both worlds: **Creator Mode** lets *anyone* describe an object, turn lamps on and off, drive and steer cars or tractors, ride bikes, repaint parts with one click, resize with visual sliders, and check print time/cost—while **Engineer Mode** exposes full **OpenCascade B-Rep solids**, **9 deterministic DFM checks**, **STEP round-trip verification**, and editable parametric **CadQuery Python (`.py`)** source.

[Open Live Studio](https://preview-tjvm--formfactor.amplify.app) · [Visual Showcase](#visual-showcase) · [Interactive Digital Twins](#interactive-3d-digital-twins) · [FormFactor Engine v3](#formfactor-engine-v3--ast-sandbox--ff_parts-library) · [System Architecture](#system-architecture-on-aws) · [Deterministic DFM](#deterministic-geometry--dfm-validation) · [Security & Integrity](#security--engineering-integrity) · [Run Locally & Deploy](#run-locally--deploy-to-aws) · [Automated Checks](#automated-tests--verification)

---

## Visual Showcase

Every image below is a real 4-view orthographic render (Isometric 3/4, Side, Front, Top) generated directly from **OpenCascade B-Rep solids** produced by **FormFactor Engine v3** and verified with STEP re-import parity:

| 1:24 GT Sports Coupe (20 parts · STEP verified) | Interactive Farm Tractor (22 parts · STEP verified) |
| :---: | :---: |
| ![20-part sculpted GT Sports Coupe with recessed wheel arches, 5-spoke alloy wheels, GT wing, and visible bucket seats and steering wheel inside tinted canopy](docs/screenshots/gt-coupe-4view.png) | ![22-part agricultural Farm Tractor with chunky lugged tyres, cobalt hood, LED headlights, vertical exhaust stack, panoramic glazed cab, amber roof beacon, and visible driver interior](docs/screenshots/tractor-4view.png) |
| *Drive & Steer (WASD) · Headlights · Open Canopy Interior · Explode* | *Drive & Steer · Headlights & Pulsing Beacon · Open Cab Interior · Explode* |

| Multi-Part Sport Bicycle (12 parts · STEP verified) | Architectural Desk Lamp (5 parts · STEP verified) |
| :---: | :---: |
| ![12-part Sport Bicycle with tubular diamond frame, steerable fork, 12-spoke wheels, disc brake rotors, handlebars, saddle, crankset, pedals, and chain drive](docs/screenshots/bike-4view.png) | ![Architectural Dieter Rams style Desk Lamp with circular base, knurled dimmer dial, 3D spline-swept arm, and chamfered LED lamp head](docs/screenshots/desk-lamp-4view.png) |
| *Ride Bike (Spinning Wheels & Pedals) · Steer Fork · Explode All 12 Parts* | *Lamp ON / OFF (Real Desk Beam) · Dimmer Slider · Tilt Lamp Head* |

---

## Interactive 3D Digital Twins

A 3D design shouldn't feel like a dead statue. Inspired by modern tactile 3D studios, FormFactor replaces cluttered CAD toolbars with an unobstructed **90%+ showroom canvas**, a single slim right-edge camera rail (`+`, `−`, Recenter, Angle Cycle, Grid, Dark/Daylight Studio), hover part names, and an **AI-authored per-object interaction engine** ([`src/lib/cad-ir/interactions.ts`](src/lib/cad-ir/interactions.ts)).

When Engine v3 authors a design, it emits a strictly-typed `interactions[]` manifest bound directly to that specific object's real part keys—so every product gets **only** the live behaviors that physically belong to it (and static decor stays completely clean):

| Primitive | What It Drives Live in Three.js | Example Products |
| --- | --- | --- |
| **`light`** | Emissive glow on target lens/LED parts + real additive Three.js light & warm desk pool + optional Dimmer slider or pulsing beacon | Desk lamps (`Lamp Light: ON/OFF` + Dimmer), car/tractor headlights & beacons, laptop backlights, speaker LED rings |
| **`drive`** | Real WASD / Arrow-key or Cruise driving, physically accurate wheel roll (`v / r`), front-wheel & steering-wheel rotation, and crank/pedal spin | Sports cars, farm tractors, delivery vans, trucks, bicycles (`Ride Bike`), rovers |
| **`slide`** | Smooth animated translation + tilt along a local axis to reveal hidden internals | Car canopies & tractor cabs (`Interior View`), enclosure & jar lids (`Open Lid`), drawers |
| **`rotate`** | Continuous high-RPM spin (with optional aerodynamic hover lift) **or** a live interactive angle slider around any axis | Drone rotors (`Hover Test`), fan blades, lamp head tilt (`Tilt Lamp Head`), laptop screen hinge, gears |

### Built for Everyone: Creator Mode vs. Engineer Mode

Switch seamlessly in the studio top bar at any time:

- **Creator Mode (Default):** Clean everyday labels (*Customize*, *Check*, *Get 3D*, *Code*), **one-click Paint & Material Swatches** right in the viewport (9 curated finishes—*Racing Red*, *Safety Orange*, *Tractor Blue*, *Sage Ceramic*, *Matte Carbon*, *Brushed Alloy*, *Warm Brass*, *Chalk White*, *Smoked Glass*—synced live back into the parametric script), **Live Size & Shape Sliders** automatically parsed from the model's engineering parameters, **Exploded Assembly View**, **Turntable Spin**, **Studio Snapshot PNG**, and a real **FDM Print Time & Filament Cost Estimator** computed from OpenCascade volume and mass.
- **Engineer Mode:** Full B-Rep assembly telemetry, all 9 deterministic DFM checks with measured vs. threshold diagnostics, STEP round-trip verification status, selectable STL mesh linear tolerance (`0.02 / 0.05 / 0.12 mm`), 2D mid-plane DXF cross-sections, exact coordinate transforms, and live downloadable CadQuery `.py` source.

---

## FormFactor Engine v3 — AST Sandbox & `ff_parts` Library

Early iterations of text-to-CAD systems tried to serialize complex assemblies into massive flat JSON primitive arrays—which frequently truncated, drifted apart, or produced blocky approximations. **FormFactor Engine v3** solves this with two tightly coupled layers:

1. **Strict AST-Sandboxed Parametric CadQuery ([`cad-worker/engine/sandbox.py`](cad-worker/engine/sandbox.py)):**
   - The AI authors compact, variable-driven parametric Python (`~3–6 KB`, ~8s generation) where top-level `UPPER_CASE` engineering constants (`WHEELBASE`, `TRACK_HALF`, `BODY_W`, `CANOPY_BASE_Z`) mathematically guarantee part alignment across the entire assembly.
   - Before a single instruction executes, Python's `ast` module enforces a strict allowlist: only `cadquery`, `math`, and `ff_parts` may be imported; `while`, `class`, `with`, `try/except`, `eval`, `exec`, `open`, file/network/OS access, reflection, and all `_private` / `__dunder__` attributes are statically rejected; loop bounds are capped (`<= 120`).
   - Top-level constants are automatically surfaced to the UI as interactive **Size & Shape Sliders**, and the assembly is auto-centered on X/Y and grounded cleanly to `Z_min = 0`.
2. **Curated Industrial & Everyday B-Rep Library ([`cad-worker/engine/ff_parts.py`](cad-worker/engine/ff_parts.py)):**
   - **30 reusable OpenCascade B-Rep part generators** giving both engineers and everyday creators crisp, chamfered, watertight geometry out of the box:

| Domain | Built-In `ff_parts` OpenCascade Generators |
| --- | --- |
| **Hardware & Enclosures** | `enclosure_shell` (with interlocking lid lip), `enclosure_lid` (snap-fit clearance + vents), `screw_boss` (gusseted M3/M4 standoff), `usbc_cutout` (9.2×3.4 mm stadium cutter), `vent_grille_cutters`, `swept_tube` (3D spline sweep), `knurled_knob`, `lamp_head`, `spur_gear` |
| **Vehicles, Tractors & Bikes** | `sculpted_car_body` (multi-station loft + recessed wheel arches + open cockpit tub), `sculpted_canopy`, `sport_wheel` (5-spoke alloy + brake rotor + rubber tyre), `axle_shaft`, `aero_wing`, `front_splitter`, `rear_diffuser`, `bucket_seat`, `dashboard_console`, `steering_wheel`, `car_accent_kit` (LED headlights, taillight bar, quad exhausts), `tractor_wheel` (chunky lugged treads), `tractor_chassis_kit`, `tractor_cab_kit`, `bike_wheel` (12-spoke + disc rotor), `bike_frame_kit` (diamond frame, fork, handlebars, saddle, crankset/pedals, chain) |
| **Home, Desk, Gaming & Drones** | `fluted_planter` (18-rib architectural planter + drainage hole), `ergonomic_mug` (3D swept handle), `headset_stand`, `phone_dock` (charging cable channel), `smart_speaker` (recessed acoustic grille + touch cap), `drone_frame` (X-frame + motor cups + prop guards), `drone_propeller`, `threaded_jar` (jar + knurled lid) |

---

## System Architecture on AWS

```mermaid
flowchart LR
    U["Browser Studio<br/>(Next.js 16 · Three.js / R3F · Zustand)"]
    AUTH["Amplify Gen 3 Auth & Data API<br/>(Serverless PostgreSQL · 12 Tables · RLS)"]
    SSR["Amplify Gen 3 SSR Compute<br/>(NDJSON Heartbeat Streaming)"]
    AI["Amazon Bedrock Nova Pro<br/>(eu.amazon.nova-pro-v1:0<br/>+ Automatic DeepSeek Fallback)"]
    LAMBDA["AWS Lambda Container Image<br/>(formfactor-cad-worker · 3 GB · 120s)<br/>AST Sandbox · OpenCascade/CadQuery 2.4<br/>ff_parts · Trimesh · 9-Check DFM"]
    S3["Amazon S3 (cad_exports)<br/>(SSE-S3 Private Per-User Prefixes<br/>+ 5-Min Presigned URLs)"]

    U -->|"Session & Persisted Projects"| AUTH
    U -->|"Streaming /api/ai/* & /api/cad/generate"| SSR
    SSR -->|"Stage 1–3 Intent, Plan & Auto-Repair"| AI
    SSR -->|"HMAC Bearer Auth"| LAMBDA
    LAMBDA -->|"STEP · STL · 3MF · GLB · PY · DXF"| S3
    S3 -->|"Presigned Inline GLB & Downloads"| U
    SSR -->|"Audit & Job Telemetry"| AUTH
```

### End-to-End Engineering Pipeline

1. **Stage 1 & 2 — Intent Interpretation & Spec Review (`/api/ai/interpret`):** Extracts confirmed user requirements separately from proposed engineering assumptions requiring explicit approval, asks targeted clarification questions, and supports multimodal reference photographs via Amazon Bedrock Nova Pro vision.
2. **Stage 3 — Engine v3 Parametric Authoring (`/api/ai/plan`):** Generates the validated parametric CadQuery script (`mode: "generate_v3"`), conversational edits (`mode: "modify_v3"`), and object-specific `interactions[]` manifest.
3. **Stage 4 — Isolated OpenCascade B-Rep Execution (`/api/cad/generate` → Lambda):** Runs the AST validator and OpenCascade kernel inside the containerized Lambda worker, exports all 5 engineering formats (`.step`, `.stl`, `.3mf`, `.glb`, `.py`, plus optional `.dxf`), performs **STEP round-trip re-import verification**, and uploads private versioned artifacts to S3.
4. **Stage 5 — Deterministic DFM & Bounded Auto-Repair:** Runs all 9 real geometry/DFM checks; if a geometry build or critical DFM rule fails, runs up to 2 bounded `correct_v3` AI repair passes while preserving the last valid build if a repair degrades geometry.
5. **NDJSON Heartbeat Streaming (`src/lib/streaming-json.ts`, `src/lib/client-stream.ts`):** All long-running AI and CAD endpoints flush byte 1 immediately and stream lightweight 4-second keepalive heartbeats, permanently eliminating CloudFront origin first-byte timeouts on complex multi-part assemblies.

---

## Deterministic Geometry & DFM Validation

FormFactor **never** fabricates validation passes. Every check in [`cad-worker/engine/validator.py`](cad-worker/engine/validator.py) runs directly on the constructed OpenCascade B-Rep solids and Trimesh meshes:

| # | Check | Method & Requirement |
| --- | --- | --- |
| 1 | **B-Rep Solid Validity** | OpenCascade `BRepCheck_Analyzer` across 100% of assembly solids |
| 2 | **STEP Round-Trip Parity** | Re-imports exported `.step` via `cq.importers.importStep` and verifies volume parity within `<= 2%` |
| 3 | **Mesh Watertightness** | Trimesh closed-manifold inspection across every exported component mesh |
| 4 | **Build Volume Envelope** | Compares real assembly bounding box against selected printer profile (e.g., `fdm_large_300`: `300×300×350 mm`, `sla_desktop_145`) |
| 5 | **Assembly Collision Detection** | Pairwise OpenCascade boolean intersection volume analysis across separate components |
| 6 | **Assembly Connectivity** | Verifies every component physically mates with the main assembly (`<= 4.0 mm` gap, flagging floating parts) |
| 7 | **Minimum Wall Thickness** | Inward ray-cast 5th-percentile wall thickness sampling against process threshold (`>= 1.60 mm` FDM) |
| 8 | **Overhang Support Analysis** | Downward face-normal analysis exceeding `45°` from vertical |
| 9 | **Material-Process Compatibility** | Verifies assigned material codes against the target manufacturing process (CNC & Injection Moulding are explicitly marked as *not yet validated in MVP*) |

---

## Security & Engineering Integrity

- **PostgreSQL Row-Level Security (RLS):** Every user table in [`migrations/`](migrations/) enables strict RLS scoped to `(select auth.uid()) = owner_id` (enforced and verified via automated schema & isolation checks).
- **Zero Unsandboxed Execution:** Engine v3 scripts pass strict static Python AST allowlisting (`ALLOWED_AST_NODES`, `ALLOWED_IMPORTS`, `FORBIDDEN_CALL_NAMES`) inside a minimal geometry-only namespace (`cadquery`, `math`, `ff_parts`) inside an ephemeral AWS Lambda container.
- **Least-Privilege AWS IAM & Authenticated Worker:** Lambda `formfactor-cad-worker` runs with a scoped role limited to CloudWatch Logs and the `cad_exports` S3 bucket, protected by constant-time `hmac.compare_digest` Bearer authentication (`CAD_WORKER_AUTH_TOKEN` stored as an Amplify secret).
- **Private-by-Default S3 Artifacts:** Encrypted at rest (SSE-S3), Block Public Access enabled, TLS-only bucket policy, scoped per-user prefixes (`users/{owner_id}/designs/{design_id}/v{n}/...`), served only via short-lived presigned URLs after server-side session verification.
- **Per-User Sliding-Window Rate Limiting & Input Validation:** All API routes enforce session auth, Zod schema validation, and sliding-window request caps ([`src/lib/security/api-guard.ts`](src/lib/security/api-guard.ts)).

---

## Repository Structure

```text
├── amplify.jsonc                          # AWS Amplify Gen 3 full-stack config (Next.js + Postgres + Auth)
├── migrations/                            # Ordered PostgreSQL migrations (schema + RLS + reference seeds)
├── docs/screenshots/                      # Verified OpenCascade 4-view renders embedded above
├── brand/ & public/brand/                 # Concept C ("Axis Frame") logos, icons, banners & solid tokens.css
├── src/
│   ├── app/                               # Landing, Auth, Dashboard, 3D Studio (/projects/[projectId]), API routes
│   │   └── api/                           # /ai/interpret, /ai/plan, /cad/generate, /files/presign, /health
│   ├── components/workspace/              # CadViewport (3D Showroom + Digital Twins), AiAssistantPanel, PropertiesPanel
│   ├── lib/
│   │   ├── ai/bedrock-orchestrator.ts     # Bedrock Nova Pro + DeepSeek auto-fallback & Engine v3 prompts
│   │   ├── cad-ir/                        # Zod CAD IR schema, CadQuery codegen, ObjectInteraction schema
│   │   ├── security/api-guard.ts          # Session verification, rate limiting, structured logging
│   │   └── streaming-json.ts              # NDJSON heartbeat streaming server & client utilities
│   └── store/workspace-store.ts           # Zustand studio state (Creator/Engineer mode, sliders, swatches, undo/redo)
├── cad-worker/                            # Isolated Python OpenCascade + CadQuery 2.4 + Trimesh Lambda container
│   ├── Dockerfile                         # linux/amd64 micromamba container for AWS Lambda RIC
│   ├── handler.py                         # Authenticated Lambda Function URL & local HTTP server entrypoint
│   └── engine/
│       ├── sandbox.py                     # Strict AST-verified Engine v3 executor + multi-format exporter
│       ├── ff_parts.py                    # 30 curated industrial, vehicle & everyday OpenCascade B-Rep generators
│       ├── builder.py                     # Legacy CAD IR B-Rep compiler & OCCT safe tessellation
│       ├── validator.py                   # 9 deterministic OpenCascade / Trimesh DFM checks
│       └── preview_render.py              # Zero-dependency NumPy/Trimesh 4-view studio PNG renderer
└── tests/                                 # Automated Node/TS unit, schema, security & interaction test suites (21 tests)
```

---

## Run Locally & Deploy to AWS

### 1. Local Development

```bash
# Install dependencies
npm install

# Run TypeScript checks, all 21 automated tests, and production build
npm run typecheck
npm run test
npm run build

# Start Next.js locally
npm run dev
```

### 2. Local OpenCascade CAD Worker (Docker)

```bash
docker build --platform linux/amd64 --provenance=false -t formfactor-cad-worker:local ./cad-worker
docker run --rm -p 8080:8080 --entrypoint python formfactor-cad-worker:local handler.py --serve --port 8080
```

Set `CAD_WORKER_URL=http://localhost:8080` in your local `.env` (never commit `.env` or secrets).

### 3. Deploy Full Stack to AWS Amplify Gen 3 (`eu-north-1`)

```bash
# 1. Connect passwordless AWS integrations (Amazon Bedrock + encrypted S3 bucket)
aws amplifygen3 integration connect bedrock --name bedrock_ai -e preview --region eu-north-1
aws amplifygen3 integration connect s3 --name cad_exports --id <your-s3-bucket> -e preview --region eu-north-1

# 2. Configure CAD worker & optional AI fallback secrets
aws amplifygen3 var set CAD_WORKER_URL <your-lambda-function-url> -e preview --region eu-north-1
aws amplifygen3 var set CAD_WORKER_AUTH_TOKEN <random-secret> --secret -e preview --region eu-north-1
aws amplifygen3 var set AI_PROVIDER auto -e preview --region eu-north-1

# 3. Deploy Next.js + Managed PostgreSQL migrations to preview
aws amplifygen3 deploy --env preview --region eu-north-1
```

---

## Automated Tests & Verification

FormFactor maintains a continuous verification suite covering Amplify config, PostgreSQL RLS, design-system guardrails (zero gradients), CAD IR parity between TypeScript & Python, AST sandbox enforcement, and per-object digital-twin interaction isolation:

```bash
npm run typecheck   # 0 errors
npm run test        # 21 / 21 passing
npm run build       # Clean Next.js 16 Turbopack production build
python -m py_compile cad-worker/engine/ff_parts.py cad-worker/engine/sandbox.py cad-worker/engine/preview_render.py cad-worker/handler.py
```

### Health Check

```bash
curl https://preview-tjvm--formfactor.amplify.app/api/health
```

Returns live verification of `amplifyBackendConfigured`, `s3Configured`, `cadWorkerConfigured`, and active AI routing (`eu.amazon.nova-pro-v1:0` with automatic `deepseek-chat` fallback).
