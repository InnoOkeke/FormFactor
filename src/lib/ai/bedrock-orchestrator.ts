import { generateText } from "ai";
import { z } from "zod";
import {
  BEDROCK_MODELS,
  getAiProviderMode,
  getBedrockProvider,
  getDeepSeekConfig,
} from "@/lib/amplify-server";
import {
  ALLOWED_MATERIAL_CODES,
  CAD_IR_SCHEMA_VERSION,
  CadIrDocumentSchema,
  ProductInterpretationSchema,
  type CadIrDocument,
  type ProductInterpretation,
  type ValidationReportPayload,
} from "@/lib/cad-ir/schema";

const BEDROCK_FALLBACK_COOLDOWN_MS = 60_000;
let _bedrockUnavailableUntil = 0;

function isBedrockQuotaOrAccessError(err: unknown): boolean {
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
  return (
    msg.includes("operation not allowed") ||
    msg.includes("accessdenied") ||
    msg.includes("access denied") ||
    msg.includes("not authorized") ||
    msg.includes("throttl") ||
    msg.includes("quota") ||
    msg.includes("service unavailable") ||
    msg.includes("unable to locate credentials") ||
    msg.includes("could not load credentials") ||
    msg.includes("aws sigv4 authentication requires") ||
    msg.includes("token is expired") ||
    msg.includes("expiredtoken")
  );
}

async function callDeepSeekText(options: {
  system: string;
  prompt: string;
  temperature?: number;
  jsonMode?: boolean;
}): Promise<{ text: string; modelId: string }> {
  const ds = getDeepSeekConfig();
  if (!ds.configured || !ds.apiKey) {
    throw new Error("DeepSeek fallback is not configured (missing DEEPSEEK_API_KEY).");
  }

  const endpoint = ds.baseUrl.endsWith("/chat/completions")
    ? ds.baseUrl
    : `${ds.baseUrl}/chat/completions`;
  const isReasoner = ds.model.toLowerCase().includes("reasoner");

  const payload: Record<string, unknown> = {
    model: ds.model,
    messages: [
      { role: "system", content: options.system },
      { role: "user", content: options.prompt },
    ],
    max_tokens: 8192,
  };

  if (!isReasoner) {
    payload.temperature = options.temperature ?? 0.2;
    if (options.jsonMode) {
      payload.response_format = { type: "json_object" };
    }
  }

  const response = await fetch(endpoint, {
    method: "POST",
    signal: AbortSignal.timeout(45_000),
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${ds.apiKey}`,
    },
    body: JSON.stringify(payload),
  });

  const rawBody = await response.text();
  if (!response.ok) {
    throw new Error(
      `DeepSeek API error (HTTP ${response.status}): ${rawBody.slice(0, 240)}`
    );
  }

  let parsed: {
    choices?: Array<{
      finish_reason?: string | null;
      message?: { content?: string | null };
    }>;
  };
  try {
    parsed = JSON.parse(rawBody);
  } catch {
    throw new Error("DeepSeek API returned non-JSON response body.");
  }

  const choice = parsed.choices?.[0];
  const content = choice?.message?.content;
  if (!content || typeof content !== "string") {
    throw new Error("DeepSeek API returned an empty message.");
  }
  if (choice?.finish_reason === "length") {
    throw new Error(
      "AI output hit the 8192-token limit before finishing JSON. Keep the assembly concise (<= 14 components) and output compact minified JSON."
    );
  }

  return { text: content, modelId: `deepseek:${ds.model}` };
}

async function generateModelTextWithFallback(options: {
  bedrockModelId: string;
  system: string;
  prompt: string;
  temperature?: number;
  jsonMode?: boolean;
}): Promise<{ text: string; modelId: string }> {
  const mode = getAiProviderMode();
  const ds = getDeepSeekConfig();

  if (mode === "deepseek") {
    return callDeepSeekText({
      system: options.system,
      prompt: options.prompt,
      temperature: options.temperature,
      jsonMode: options.jsonMode,
    });
  }

  const now = Date.now();
  const skipBedrockTemporarily =
    mode === "auto" && ds.configured && now < _bedrockUnavailableUntil;

  if (!skipBedrockTemporarily) {
    try {
      const bedrock = getBedrockProvider();
      const model = bedrock(options.bedrockModelId);
      const { text } = await generateText({
        model,
        system: options.system,
        prompt: options.prompt,
        temperature: options.temperature ?? 0.2,
        maxOutputTokens: 8192,
      });
      _bedrockUnavailableUntil = 0;
      return { text, modelId: options.bedrockModelId };
    } catch (err) {
      if (mode === "bedrock" || !ds.configured) {
        throw err;
      }
      if (isBedrockQuotaOrAccessError(err)) {
        _bedrockUnavailableUntil = Date.now() + BEDROCK_FALLBACK_COOLDOWN_MS;
      }
      console.warn(
        JSON.stringify({
          timestamp: new Date().toISOString(),
          level: "warn",
          event: "ai.bedrock_fallback_to_deepseek",
          bedrockModelId: options.bedrockModelId,
          deepseekModel: ds.model,
          reason: err instanceof Error ? err.message.slice(0, 180) : String(err),
        })
      );
      return callDeepSeekText({
        system: options.system,
        prompt: options.prompt,
        temperature: options.temperature,
        jsonMode: options.jsonMode,
      });
    }
  }

  return callDeepSeekText({
    system: options.system,
    prompt: options.prompt,
    temperature: options.temperature,
    jsonMode: options.jsonMode,
  });
}

/**
 * Extracts a JSON object from model output, handling fenced code blocks
 * or surrounding commentary from reasoning models.
 */
export function extractJsonObject(raw: string): unknown {
  const trimmed = raw.trim();
  // 1. Direct parse
  try {
    return JSON.parse(trimmed);
  } catch {
    // continue
  }
  // 2. Markdown ```json ... ``` fence
  const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch?.[1]) {
    try {
      return JSON.parse(fenceMatch[1].trim());
    } catch {
      // continue
    }
  }
  // 3. First outermost { ... } block
  const start = trimmed.indexOf("{");
  const end = trimmed.lastIndexOf("}");
  if (start !== -1 && end > start) {
    return JSON.parse(trimmed.slice(start, end + 1));
  }
  throw new Error("Model output did not contain a valid JSON object.");
}

function toSnakeCaseKey(raw: string, fallback: string, maxLen: number): string {
  const cleaned = raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  const prefixed = /^[a-z]/.test(cleaned) ? cleaned : `p_${cleaned || fallback}`;
  const trimmed = prefixed.slice(0, maxLen).replace(/_+$/g, "");
  return trimmed.length >= 2 ? trimmed : fallback;
}

function humanizeSnakeKey(key: string): string {
  return key
    .split("_")
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ")
    .slice(0, 80);
}

const ALLOWED_MATERIAL_SET = new Set<string>(ALLOWED_MATERIAL_CODES);

function normalizeMaterialCode(raw: unknown): string {
  if (typeof raw !== "string") return "pla";
  const norm = raw.trim().toLowerCase().replace(/[\s-]+/g, "_");
  if (ALLOWED_MATERIAL_SET.has(norm)) return norm;
  if (norm.includes("petg")) return "petg";
  if (norm.includes("abs")) return "abs";
  if (norm.includes("asa")) return "asa";
  if (norm.includes("nylon") || norm.includes("pa12")) return "nylon_pa12";
  if (norm.includes("tpu")) return "tpu_95a";
  if (norm.includes("resin") || norm.includes("sla")) return "sla_resin_standard";
  if (norm.includes("alum") || norm.includes("6061")) return "al_6061_t6";
  if (norm.includes("stainless") || norm.includes("304")) return "ss_304";
  if (norm.includes("steel")) return "mild_steel_a36";
  if (norm.includes("brass")) return "brass_c360";
  if (norm.includes("copper")) return "copper_c110";
  if (norm.includes("wood") || norm.includes("ply")) return "wood_birch_ply";
  if (norm.includes("acrylic") || norm.includes("pmma") || norm.includes("polycarb")) {
    return "acrylic_pmma";
  }
  if (norm.includes("carbon")) return "carbon_fiber_epoxy";
  return "pla";
}

function normalizeParameterList(rawList: unknown): unknown {
  if (!Array.isArray(rawList)) return [];
  return rawList.map((item, idx) => {
    if (!item || typeof item !== "object") return item;
    const rec = { ...(item as Record<string, unknown>) };
    const rawKey =
      typeof rec.key === "string"
        ? rec.key
        : typeof rec.name === "string"
        ? rec.name
        : `param_${idx + 1}`;
    const key = toSnakeCaseKey(rawKey, `param_${idx + 1}`, 40);
    const label =
      typeof rec.label === "string" && rec.label.trim().length > 0
        ? rec.label.trim().slice(0, 80)
        : typeof rec.name === "string" && rec.name.trim().length > 0
        ? rec.name.trim().slice(0, 80)
        : humanizeSnakeKey(key);

    const rawUnit = typeof rec.unit === "string" ? rec.unit.trim().toLowerCase() : "mm";
    const unit =
      rawUnit === "deg" || rawUnit.includes("deg") || rawUnit === "°"
        ? "deg"
        : rawUnit === "count" || rawUnit === "pcs" || rawUnit === "qty" || rawUnit === "int"
        ? "count"
        : "mm";

    const value = typeof rec.value === "number" && Number.isFinite(rec.value) ? rec.value : 10;
    const min =
      typeof rec.min === "number" && Number.isFinite(rec.min)
        ? Math.min(rec.min, value)
        : Math.max(0, Number((value * 0.5).toFixed(2)));
    const max =
      typeof rec.max === "number" && Number.isFinite(rec.max)
        ? Math.max(rec.max, value)
        : Number((value * 1.5 + 1).toFixed(2));
    const step =
      typeof rec.step === "number" && Number.isFinite(rec.step) && rec.step > 0
        ? rec.step
        : unit === "count"
        ? 1
        : 0.5;

    return {
      ...rec,
      key,
      label,
      value,
      unit,
      min,
      max,
      step,
    };
  });
}

/**
 * Normalizes harmless LLM metadata naming drift (e.g. `name` vs `label` on parameters,
 * or omitted top-level `product_name`/`category`/`summary` when already known from spec)
 * BEFORE strict Zod validation. Never alters or relaxes geometry operations or safety bounds.
 */
export function normalizeCadIrRaw(
  raw: unknown,
  fallbackMeta?: {
    product_name?: string;
    category?: string;
    summary?: string;
    manufacturing_process?: "fdm" | "sla" | "cnc" | "injection_moulding";
    profile_code?: string;
    display_units?: "mm" | "cm" | "in";
  }
): unknown {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return raw;
  const doc = { ...(raw as Record<string, unknown>) };

  doc.schema_version = CAD_IR_SCHEMA_VERSION;
  doc.units = "mm";
  doc.coordinate_system = "right_handed_z_up";

  if (typeof doc.product_name !== "string" || !doc.product_name.trim()) {
    const candidate =
      (typeof doc.name === "string" && doc.name.trim()) ||
      fallbackMeta?.product_name ||
      "Parametric Assembly";
    doc.product_name = candidate.slice(0, 140);
  }
  if (typeof doc.category !== "string" || !doc.category.trim()) {
    doc.category = (fallbackMeta?.category || "general_product").slice(0, 80);
  }
  if (typeof doc.summary !== "string" || !doc.summary.trim()) {
    const candidate =
      (typeof doc.description === "string" && doc.description.trim()) ||
      fallbackMeta?.summary ||
      `${doc.product_name} parametric CAD assembly.`;
    doc.summary = candidate.slice(0, 600);
  }
  if (!doc.manufacturing_process && fallbackMeta?.manufacturing_process) {
    doc.manufacturing_process = fallbackMeta.manufacturing_process;
  }
  if (!doc.profile_code && fallbackMeta?.profile_code) {
    doc.profile_code = fallbackMeta.profile_code;
  }
  if (!doc.display_units && fallbackMeta?.display_units) {
    doc.display_units = fallbackMeta.display_units;
  }

  doc.parameters = normalizeParameterList(doc.parameters);

  if (Array.isArray(doc.components)) {
    const validAnchors = new Set([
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
    const seenKeys = new Set<string>();

    doc.components = doc.components.map((comp, idx) => {
      if (!comp || typeof comp !== "object") return comp;
      const c = { ...(comp as Record<string, unknown>) };
      const rawKey =
        typeof c.component_key === "string"
          ? c.component_key
          : typeof c.key === "string"
          ? c.key
          : typeof c.name === "string"
          ? c.name
          : `component_${idx + 1}`;
      const compKey = toSnakeCaseKey(rawKey, `component_${idx + 1}`, 48);
      c.component_key = compKey;
      if (typeof c.name !== "string" || !c.name.trim()) {
        c.name = humanizeSnakeKey(compKey);
      }
      c.material_code = normalizeMaterialCode(c.material_code);
      if (typeof c.color_hex !== "string" || !/^#[0-9A-Fa-f]{6}$/.test(c.color_hex)) {
        c.color_hex = "#292E36";
      }
      c.parameters = normalizeParameterList(c.parameters);

      // Sanitize optional relational mate so it only references an already-declared parent_key
      if (c.mate && typeof c.mate === "object" && !Array.isArray(c.mate)) {
        const m = { ...(c.mate as Record<string, unknown>) };
        const pKey =
          typeof m.parent_key === "string"
            ? toSnakeCaseKey(m.parent_key, "", 48)
            : "";
        if (pKey && seenKeys.has(pKey)) {
          c.mate = {
            parent_key: pKey,
            parent_anchor:
              typeof m.parent_anchor === "string" && validAnchors.has(m.parent_anchor)
                ? m.parent_anchor
                : "top_center",
            child_anchor:
              typeof m.child_anchor === "string" && validAnchors.has(m.child_anchor)
                ? m.child_anchor
                : "bottom_center",
            offset_mm:
              Array.isArray(m.offset_mm) &&
              m.offset_mm.length === 3 &&
              m.offset_mm.every((n) => typeof n === "number" && Number.isFinite(n))
                ? m.offset_mm
                : [0, 0, 0],
          };
        } else {
          delete c.mate;
        }
      } else {
        delete c.mate;
      }

      seenKeys.add(compKey);
      return c;
    });
  }

  return doc;
}

async function generateValidatedJson<T>(options: {
  modelId: string;
  system: string;
  prompt: string;
  schema: z.ZodType<T>;
  preprocess?: (raw: unknown) => unknown;
  maxRepairAttempts?: number;
  temperature?: number;
}): Promise<{ data: T; modelId: string }> {
  const maxAttempts = 1 + (options.maxRepairAttempts ?? 1);
  const startedAt = Date.now();

  let currentPrompt = options.prompt;
  let lastError = "Unknown schema validation error";
  let usedModelId = options.modelId;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    // Keep safely inside Amplify Gen 3's 60s SSR compute ceiling (NDJSON heartbeat prevents 30s gateway timeout)
    if (attempt > 1 && Date.now() - startedAt > 34_000) {
      break;
    }
    const response = await generateModelTextWithFallback({
      bedrockModelId: options.modelId,
      system: options.system,
      prompt: currentPrompt,
      temperature: options.temperature ?? 0.2,
      jsonMode: true,
    });
    usedModelId = response.modelId;

    try {
      const parsed = extractJsonObject(response.text);
      const prepared = options.preprocess ? options.preprocess(parsed) : parsed;
      const validated = options.schema.parse(prepared);
      return { data: validated, modelId: usedModelId };
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
      if (attempt < maxAttempts) {
        currentPrompt = `${options.prompt}\n\nYour previous JSON response failed strict schema validation:\n${lastError}\n\nReturn ONLY a single valid JSON object matching the exact schema. No markdown fences, no commentary.`;
      }
    }
  }

  throw new Error(
    `AI output failed schema validation after ${maxAttempts} attempts: ${lastError}`
  );
}

/**
 * Multimodal reference image analysis using a real vision-capable Amazon Bedrock model
 * (default: eu.amazon.nova-pro-v1:0). Never fakes image understanding on text-only DeepSeek.
 */
export async function analyzeReferenceImage(params: {
  imageBytes: Uint8Array;
  mimeType: "image/png" | "image/jpeg" | "image/webp";
  userNotes?: string;
}): Promise<{ observations: string; modelId: string }> {
  const modelId = BEDROCK_MODELS.vision();
  const bedrock = getBedrockProvider();
  const model = bedrock(modelId);

  try {
    const { text } = await generateText({
      model,
      system:
        "You are an industrial design engineer analyzing a reference photograph for CAD specification. " +
        "Describe ONLY visually observable geometry: overall form factor, distinct physical components, " +
        "relative proportions, openings/ports/vents, joints, and apparent surface finish. " +
        "Explicitly state that visual dimensions are unmeasured estimates and must be confirmed by the user.",
      messages: [
        {
          role: "user",
          content: [
            {
              type: "image",
              image: params.imageBytes,
              mediaType: params.mimeType,
            },
            {
              type: "text",
              text: params.userNotes
                ? `Analyze this reference product image alongside the user's notes: "${params.userNotes}"`
                : "Analyze this reference product image for physical components, proportions, and engineering features.",
            },
          ],
        },
      ],
      temperature: 0.2,
      maxOutputTokens: 1200,
    });

    return { observations: text.trim(), modelId };
  } catch (err) {
    if (getDeepSeekConfig().configured && isBedrockQuotaOrAccessError(err)) {
      throw new Error(
        "Reference image analysis requires Amazon Bedrock Nova Pro vision, which is currently pending AWS account quota activation. Text-to-CAD design generation is available immediately via DeepSeek fallback."
      );
    }
    throw err;
  }
}

/**
 * Stage 1 & 2: Natural-language intent interpretation + clarification questioning.
 * Strictly distinguishes confirmed requirements from assumptions needing approval.
 */
export async function interpretProductIntent(params: {
  description: string;
  conversationHistory?: Array<{ role: "user" | "assistant"; content: string }>;
  preferredUnits?: "mm" | "cm" | "in";
  preferredProcess?: "fdm" | "sla" | "cnc" | "injection_moulding";
  referenceImageAnalysis?: string;
}): Promise<{ interpretation: ProductInterpretation; modelId: string }> {
  const modelId = BEDROCK_MODELS.engineering();

  const system = `You are FormFactor's Principal Mechanical & Product Engineer.
Your job is to interpret natural-language product descriptions into structured engineering requirements.

CRITICAL ENGINEERING RULES:
1. NEVER silently invent critical dimensions or constraints as confirmed requirements.
2. Strictly separate "confirmed_requirements" (ONLY facts explicitly stated by the user) from "engineering_assumptions" (proposed values that REQUIRE user approval).
3. Ask targeted "clarification_questions" whenever essential dimensions, load/functional requirements, material, detachability, or manufacturing constraints are missing.
4. Set "ready_for_cad_plan": true ONLY if the user has provided enough core dimensions/intent (or explicitly approved assumptions) to construct a coherent first parametric CAD assembly.
5. Output ONLY a single valid JSON object matching this exact shape:
{
  "product_name": string,
  "category": string,
  "intended_purpose": string,
  "units": "mm" | "cm" | "in",
  "manufacturing_process": "fdm" | "sla" | "cnc" | "injection_moulding",
  "confirmed_requirements": {
    "dimensions": string[],
    "components": string[],
    "materials": string[],
    "functional_requirements": string[],
    "mechanical_requirements": string[],
    "electrical_requirements": string[],
    "aesthetic_preferences": string[],
    "assembly_requirements": string[],
    "constraints": string[]
  },
  "engineering_assumptions": [
    { "id": string, "topic": string, "proposed_value": string, "unit": string, "rationale": string, "requires_approval": true }
  ],
  "proposed_suggestions": string[],
  "clarification_questions": [
    { "id": string, "question": string, "why_it_matters": string, "suggested_options": string[], "critical": boolean }
  ],
  "ready_for_cad_plan": boolean,
  "assistant_reply": string
}`;

  const historyText = params.conversationHistory?.length
    ? `\nPrevious conversation:\n${params.conversationHistory
        .map((m) => `${m.role.toUpperCase()}: ${m.content}`)
        .join("\n")}\n`
    : "";

  const imageBlock = params.referenceImageAnalysis
    ? `\nReference image visual analysis (unmeasured observations):\n${params.referenceImageAnalysis}\n`
    : "";

  const prompt = `User product request: "${params.description}"
Preferred display units: ${params.preferredUnits ?? "mm"}
Preferred manufacturing process: ${params.preferredProcess ?? "fdm"}${historyText}${imageBlock}

Return the strict JSON ProductInterpretation object.`;

  const result = await generateValidatedJson({
    modelId,
    system,
    prompt,
    schema: ProductInterpretationSchema,
    maxRepairAttempts: 2,
    temperature: 0.2,
  });

  return { interpretation: result.data, modelId: result.modelId };
}

const CAD_IR_SYSTEM_PROMPT = `You are FormFactor's Principal Industrial Design & Parametric CAD Architect.
You compile approved engineering specifications into a strict, deterministic CAD Intermediate Representation (IR v${CAD_IR_SCHEMA_VERSION}) that our OpenCascade / CadQuery worker builds into genuine, watertight NURBS & B-Rep solids.

COORDINATE SYSTEM & GEOMETRY CRAFT RULES:
- Right-handed Z-up coordinate system. Ground build plate is Z = 0. Every component rests at Z >= 0.
- ALL dimensions in operations and transforms MUST be in millimeters ("mm").
- Break every multi-part product into distinct, individually editable components with stable snake_case "component_key" identifiers (e.g., "chassis_monocoque", "aerodynamic_body_shell", "front_splitter", "rear_diffuser", "rear_wing", "wheel_fl", "wheel_fr", "wheel_rl", "wheel_rr" — or for a lamp: "base_housing", "lower_arm", "hinge_joint", "upper_arm", "led_head", "diffuser_lens").
- INDUSTRIAL DESIGN REALISM (CRITICAL):
  1. NEVER build aerodynamic, sculpted, tapered, or ergonomic products (vehicles, car shells, mice, drone fuselages, handles, sculpted enclosures, shades) out of crude stacked boxes!
  2. USE "loft_sections" (multi-station NURBS loft along X, Y, or Z with 3–8 carefully shaped cross-sections) and "extrude_spline" (smooth closed cubic B-spline profile extruded symmetrically with centered=true) for sculpted/curved/tapered forms!
     - Example for a streamlined vehicle/supercar body: loft 5–7 cross-sections along axis "X" (front splitter/nose → low sloped hood → flared front fenders → teardrop glasshouse canopy → haunched rear fenders → Kammback tail) with matching point counts (6–10 counter-clockwise points per section in the YZ plane: [y, z]), PLUS separate sculpted components for wheel assemblies (cylinder tire + recessed rim cutout), front splitter, rear wing + pylons, side intakes, and rear diffuser!
     - Example for an ergonomic housing/lamp/enclosure: combine clean "loft_sections" or "extrude_spline" outer forms with "shell", "cut_box"/"cut_cylinder" ports/vents, and conservative fillets.
  3. RELATIONAL ASSEMBLY MATING (CRITICAL — PREVENTS FLOATING PARTS & ORIGIN DRIFT):
     - ALWAYS put the primary base/chassis/body component FIRST in "components" centered around X=0, Y=0.
     - For EVERY attached secondary component (canopy, arms, lids, diffusers, splitters, rear wing, pylons, wheels, handles, ports), ALWAYS set the "mate" field instead of guessing fragile absolute "position_mm" coordinates!
     - OpenCascade measures the parent's EXACT real bounding box and aligns "child_anchor" onto "parent_anchor" + "offset_mm" to sub-millimeter accuracy:
       "mate": {
         "parent_key": "earlier_component_key",
         "parent_anchor": "center"|"top_center"|"bottom_center"|"front_center"|"rear_center"|"left_center"|"right_center"|"top_front"|"top_rear"|"bottom_front_left"|"bottom_front_right"|"bottom_rear_left"|"bottom_rear_right",
         "child_anchor": "center"|"top_center"|"bottom_center"|"front_center"|"rear_center"|"left_center"|"right_center",
         "offset_mm": [dx, dy, dz]
       }
     - Examples:
       * Lamp lower_arm on base_housing: {"parent_key":"base_housing","parent_anchor":"top_center","child_anchor":"bottom_center","offset_mm":[0,0,-1]}
       * Rear wing pylon on body_shell: {"parent_key":"body_shell","parent_anchor":"top_rear","child_anchor":"bottom_center","offset_mm":[8,0,-2]}
       * Rear wing blade on pylon: {"parent_key":"wing_pylon_left","parent_anchor":"top_center","child_anchor":"bottom_center","offset_mm":[0,0,-1]}
       * Front-left wheel on chassis: {"parent_key":"chassis_body","parent_anchor":"bottom_front_left","child_anchor":"center","offset_mm":[-28,2,10]}
     - Keep every loft_sections centered symmetrically around 0 along its loft axis (e.g., -90 to +90 mm, NOT 0 to 180 mm) and use strictly increasing offset_mm values (>= 1 mm apart) with matching point counts per section.
     - NEVER repeat the first point at the end of points_2d_mm.
     - NEVER make a boolean cut_box/cut_cylinder so deep that it slices a component into two disconnected floating pieces!
  4. REALISTIC INDUSTRIAL MATERIAL PALETTE:
     - Use cohesive, realistic color_hex values matching real materials: matte graphite "#20242B", anodized aluminum "#C8CCD0", carbon fiber "#1A1D22", satin body paint (e.g. "#D93B2B", "#E6E8EB", "#FF7139", "#1F3A52"), rubber tire "#14171C", clear/frosted acrylic "#DCE6F0", brass "#C9A24B".
- Every primitive/operation creates real solid geometry. The FIRST operation of every component MUST be a solid creator ("box", "cylinder", "cone", "sphere", "extrude_polygon", "extrude_spline", "loft_sections", or "revolve_profile").
- Subsequent operations may modify the component: "union_box", "union_cylinder", "cut_box", "cut_cylinder", "shell", "fillet", "chamfer".
- Keep fillet radius_mm conservative (<= 20% of smallest wall/feature thickness, typically 1.0–4.0 mm) and shell thickness_mm >= 1.6 mm for FDM (or >= 1.0 mm for SLA) so OpenCascade B-Rep operations succeed reliably.
- Allowed material_code values: ${ALLOWED_MATERIAL_CODES.join(", ")}.
- Provide meaningful editable "parameters" at both product and component levels with realistic min, max, step, and unit ("mm" | "deg" | "count"). Keep per-component parameters concise (1–2 key parameters per part, omit verbose parameter descriptions) and keep complex assemblies focused (<= 14 components, 4–6 sections with 6–8 points per loft) so the entire JSON fits well within output token limits.
- CRITICAL OUTPUT FORMAT: Output COMPACT single-line minified JSON (NO pretty-print indentation, NO blank lines, NO markdown fences, NO prose) conforming strictly to CadIrDocumentSchema!

REQUIRED TOP-LEVEL CadIrDocument JSON SHAPE:
{
  "schema_version": "${CAD_IR_SCHEMA_VERSION}",
  "product_name": string (required, 1-140 chars),
  "category": string (required, 1-80 chars),
  "summary": string (required, 1-600 chars),
  "units": "mm",
  "display_units": "mm" | "cm" | "in",
  "coordinate_system": "right_handed_z_up",
  "manufacturing_process": "fdm" | "sla" | "cnc" | "injection_moulding",
  "profile_code": string,
  "parameters": [
    { "key": "snake_case_key", "label": "Human Label", "value": number, "unit": "mm" | "deg" | "count", "min": number, "max": number, "step": number }
  ],
  "components": [
    {
      "component_key": "snake_case_id",
      "name": "Component Display Name",
      "description": "Optional brief description",
      "material_code": "${ALLOWED_MATERIAL_CODES[0]}",
      "color_hex": "#292E36",
      "transform": { "position_mm": [0, 0, 0], "rotation_deg": [0, 0, 0] },
      "mate": { "parent_key": "earlier_component_key", "parent_anchor": "top_center", "child_anchor": "bottom_center", "offset_mm": [0, 0, 0] },
      "parameters": [
        { "key": "snake_case_key", "label": "Human Label", "value": number, "unit": "mm" | "deg" | "count", "min": number, "max": number, "step": number }
      ],
      "operations": [ ... ]
    }
  ],
  "engineering_notes": [string],
  "potential_issues": [string]
}

ALLOWED OPERATIONS SCHEMA:
- {"op":"box","width_mm":number,"depth_mm":number,"height_mm":number,"centered":boolean,"offset_mm":[x,y,z]}
- {"op":"cylinder","radius_mm":number,"height_mm":number,"axis":"X"|"Y"|"Z","centered":boolean,"offset_mm":[x,y,z]}
- {"op":"cone","bottom_radius_mm":number,"top_radius_mm":number,"height_mm":number,"offset_mm":[x,y,z]}
- {"op":"sphere","radius_mm":number,"offset_mm":[x,y,z]}
- {"op":"extrude_polygon","plane":"XY"|"XZ"|"YZ","points_2d_mm":[[x,y],...],"height_mm":number,"centered":boolean,"offset_mm":[x,y,z]}
- {"op":"extrude_spline","plane":"XY"|"XZ"|"YZ","points_2d_mm":[[x,y],...],"height_mm":number,"centered":boolean,"offset_mm":[x,y,z]}
- {"op":"loft_sections","axis":"X"|"Y"|"Z","ruled":boolean,"sections":[{"offset_mm":number,"points_2d_mm":[[u,v],...],"smooth":boolean},...],"offset_mm":[x,y,z]}
- {"op":"revolve_profile","points_2d_mm":[[r,z],...],"angle_deg":number,"offset_mm":[x,y,z]}
- {"op":"union_box","width_mm":number,"depth_mm":number,"height_mm":number,"offset_mm":[x,y,z],"rotation_deg":[rx,ry,rz]}
- {"op":"union_cylinder","radius_mm":number,"height_mm":number,"axis":"X"|"Y"|"Z","offset_mm":[x,y,z],"rotation_deg":[rx,ry,rz]}
- {"op":"cut_box","width_mm":number,"depth_mm":number,"height_mm":number,"offset_mm":[x,y,z],"rotation_deg":[rx,ry,rz]}
- {"op":"cut_cylinder","radius_mm":number,"height_mm":number,"axis":"X"|"Y"|"Z","offset_mm":[x,y,z],"rotation_deg":[rx,ry,rz]}
- {"op":"shell","thickness_mm":number,"open_face":"+Z"|"-Z"|"+X"|"-X"|"+Y"|"-Y"|"none"}
- {"op":"fillet","radius_mm":number,"selector":"all"|"vertical"|"top"|"bottom"}
- {"op":"chamfer","distance_mm":number,"selector":"all"|"vertical"|"top"|"bottom"}

Output ONLY a single compact minified JSON object conforming strictly to CadIrDocumentSchema. No indentation, no newlines, no markdown fences, no prose.`;

/**
 * Stage 3 & 4: Generate a validated parametric CAD IR plan from approved specifications.
 */
export async function generateCadPlan(params: {
  specification: ProductInterpretation;
  approvedAssumptions?: Record<string, string>;
  userAnswers?: Record<string, string>;
  profileCode?: string;
}): Promise<{ cadIr: CadIrDocument; modelId: string }> {
  const modelId = BEDROCK_MODELS.engineering();

  const prompt = `Generate a complete, realistic multi-component CadIrDocument (schema_version "${CAD_IR_SCHEMA_VERSION}") for this approved engineering specification:

Product Interpretation:
${JSON.stringify(params.specification, null, 2)}

User Answers to Clarifications:
${JSON.stringify(params.userAnswers ?? {}, null, 2)}

Approved Engineering Assumptions:
${JSON.stringify(params.approvedAssumptions ?? {}, null, 2)}

Target Manufacturing Profile Code: ${params.profileCode ?? "fdm_standard_220"}

Ensure every component has realistic proportions, proper Z >= 0 assembly alignment (position_mm places each component's center or base accurately so parts connect cleanly), valid material_code, and conservative fillets/shells.`;

  const result = await generateValidatedJson({
    modelId,
    system: CAD_IR_SYSTEM_PROMPT,
    prompt,
    schema: CadIrDocumentSchema,
    preprocess: (raw) =>
      normalizeCadIrRaw(raw, {
        product_name: params.specification.product_name,
        category: params.specification.category,
        summary: params.specification.intended_purpose,
        manufacturing_process: params.specification.manufacturing_process,
        profile_code: params.profileCode ?? "fdm_standard_220",
        display_units: params.specification.units,
      }),
    maxRepairAttempts: 1,
    temperature: 0.15,
  });

  return { cadIr: result.data, modelId: result.modelId };
}

export interface SpatialComponentSnapshot {
  stable_component_key: string;
  dimensions_mm: { x: number; y: number; z: number };
  bbox_min_mm?: [number, number, number];
  bbox_max_mm?: [number, number, number];
}

/**
 * Conversational component-level modification:
 * Preserves stable component_keys and untouched components while applying the requested change.
 */
export async function modifyCadIr(params: {
  currentCadIr: CadIrDocument;
  instruction: string;
  selectedComponentKey?: string | null;
  builtComponents?: SpatialComponentSnapshot[];
}): Promise<{ cadIr: CadIrDocument; modelId: string }> {
  const modelId = BEDROCK_MODELS.engineering();

  const spatialBlock = params.builtComponents?.length
    ? `\nMeasured OpenCascade 3D Bounding Boxes (Ground Truth in mm):\n${JSON.stringify(
        params.builtComponents,
        null,
        2
      )}\n`
    : "";

  const prompt = `Modify the following existing CadIrDocument according to the user's engineering instruction.

CRITICAL MODIFICATION RULES:
- Preserve ALL existing stable "component_key" identifiers unless the user explicitly asks to delete or replace a component.
- Use "mate" (parent_key, parent_anchor, child_anchor, offset_mm) so attached components align flush with zero floating gaps.
- Do NOT alter unrelated components unnecessarily.
- Return the complete updated CadIrDocument JSON.

Selected Component Context: ${params.selectedComponentKey ?? "entire assembly"}
User Instruction: "${params.instruction}"${spatialBlock}

Current CadIrDocument:
${JSON.stringify(params.currentCadIr, null, 2)}`;

  const result = await generateValidatedJson({
    modelId,
    system: CAD_IR_SYSTEM_PROMPT,
    prompt,
    schema: CadIrDocumentSchema,
    preprocess: (raw) =>
      normalizeCadIrRaw(raw, {
        product_name: params.currentCadIr.product_name,
        category: params.currentCadIr.category,
        summary: params.currentCadIr.summary,
        manufacturing_process: params.currentCadIr.manufacturing_process,
        profile_code: params.currentCadIr.profile_code,
        display_units: params.currentCadIr.display_units,
      }),
    maxRepairAttempts: 1,
    temperature: 0.15,
  });

  return { cadIr: result.data, modelId: result.modelId };
}

/**
 * Stage 7: Bounded AI-assisted correction when real OpenCascade / Trimesh validation fails.
 */
export async function correctCadIrFromValidation(params: {
  currentCadIr: CadIrDocument;
  validationReport?: ValidationReportPayload | null;
  cadEngineError?: string | null;
  builtComponents?: SpatialComponentSnapshot[];
  attemptNumber: number;
}): Promise<{ cadIr: CadIrDocument; modelId: string }> {
  const modelId = BEDROCK_MODELS.engineering();

  const diagnostics = {
    attempt: params.attemptNumber,
    cad_engine_error: params.cadEngineError ?? null,
    measured_component_bboxes: params.builtComponents ?? [],
    failed_or_warning_checks:
      params.validationReport?.checks.filter(
        (c) => c.status === "failed" || c.status === "warning"
      ) ?? [],
  };

  const prompt = `Real OpenCascade / Trimesh geometry construction or DFM validation reported issues on attempt ${params.attemptNumber}.
Fix ONLY the affected components/operations to resolve every critical failure while preserving the product's design intent and component_keys.
For any floating or detached component, attach it using the relational "mate" field referencing its parent component!

Real Diagnostics & Measured OpenCascade Coordinates:
${JSON.stringify(diagnostics, null, 2)}

Current CadIrDocument:
${JSON.stringify(params.currentCadIr, null, 2)}

Return the corrected CadIrDocument JSON.`;

  const result = await generateValidatedJson({
    modelId,
    system: CAD_IR_SYSTEM_PROMPT,
    prompt,
    schema: CadIrDocumentSchema,
    preprocess: (raw) =>
      normalizeCadIrRaw(raw, {
        product_name: params.currentCadIr.product_name,
        category: params.currentCadIr.category,
        summary: params.currentCadIr.summary,
        manufacturing_process: params.currentCadIr.manufacturing_process,
        profile_code: params.currentCadIr.profile_code,
        display_units: params.currentCadIr.display_units,
      }),
    maxRepairAttempts: 1,
    temperature: 0.1,
  });

  return { cadIr: result.data, modelId: result.modelId };
}
