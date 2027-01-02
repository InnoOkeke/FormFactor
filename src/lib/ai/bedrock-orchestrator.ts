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
import { ObjectInteractionsArraySchema } from "@/lib/cad-ir/interactions";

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

// ============================================================================
// FormFactor Engine v3: AST-Sandboxed Parametric CadQuery + ff_parts Library
// ============================================================================

export const CadQueryV3OutputSchema = z.object({
  product_name: z.string().min(1).max(140),
  category: z.string().min(1).max(80),
  summary: z.string().min(1).max(600),
  cadquery_script: z.string().min(40).max(38000),
  interactions: ObjectInteractionsArraySchema.default([]),
});

export type CadQueryV3Output = z.infer<typeof CadQueryV3OutputSchema>;

const CADQUERY_V3_SYSTEM_PROMPT = `You are FormFactor Engine v3 — Principal Industrial Design & Parametric CAD Architect.
Instead of crude primitive blocks, you author clean, high-craft parametric Python CadQuery scripts using real engineering variables and FormFactor's built-in \`ff_parts\` B-Rep library.

SANDBOX CONTRACT (STRICT — SCRIPT IS AST-VERIFIED BEFORE RUNNING):
- ONLY import \`cadquery as cq\`, \`math\`, and \`ff_parts as ff\`. Never import any other module.
- NEVER use \`while\`, \`class\`, \`with\`, \`try\`, \`raise\`, \`eval\`, \`exec\`, \`open\`, or any \`_private\` / \`__dunder__\` attributes.
- Define top-level UPPER_CASE numeric engineering parameters (in mm / deg / count) at the top of the script so every dimension is mathematically shared across parts (zero floating parts or origin drift!).
- Define \`def build_parts():\` returning a list of 2 to 24 dicts:
  \`{"key": "snake_case_id", "name": "Human Name", "material": "<material_code>", "color": "#RRGGBB", "shape": <cq.Workplane>}\`
- Allowed material codes: ${ALLOWED_MATERIAL_CODES.join(", ")}.
- Coordinate system: Right-handed Z-up, ground at Z = 0, centered around X = 0, Y = 0. All units in millimeters (mm).

FORMFACTOR BUILT-IN INDUSTRIAL LIBRARY (\`import ff_parts as ff\`) — ALWAYS PREFER THESE HIGH-CRAFT GENERATORS:
Hardware & Enclosures:
- \`ff.enclosure_shell(length, width, height, wall=2.4, corner_r=6.0, open_top=True, lid_lip=True)\` -> rounded shell with interlocking lid lip (base at Z=0)
- \`ff.enclosure_lid(length, width, thickness=2.6, wall=2.4, corner_r=6.0, clearance=0.35, vent_slots=0)\` -> matching snap-fit lid with recessed flange (base at Z=0)
- \`ff.screw_boss(outer_r=4.0, hole_r=1.6, height=10.0, gussets=4)\` -> reinforced M3/M4 standoff with 4 gusset ribs
- \`ff.usbc_cutout(depth=12.0, axis="X"|"Y"|"Z")\` -> standard 9.2x3.4 mm rounded USB-C cutter (use with \`.cut(...)\`)
- \`ff.vent_grille_cutters(width=44.0, height=12.0, slot_w=2.2, pitch=4.6, depth=12.0, axis="X"|"Y"|"Z")\` -> stadium cooling-vent array cutter
- \`ff.swept_tube(points_3d=[(x,y,z), ...], radius=6.0)\` -> smooth 3D spline-swept cylindrical arm/pipe/frame
- \`ff.knurled_knob(radius=14.0, height=16.0, flutes=16, bore_r=3.0)\` -> industrial fluted rotary control dial
- \`ff.lamp_head(length=95.0, width=34.0, height=13.0)\` -> returns \`(housing_wp, diffuser_lens_wp)\`

Vehicles, Automotive & Sculpted Assemblies (+X = front, -X = rear, Y = left/right):
- \`ff.sculpted_car_body(length=194.0, width=84.0, height=30.0, wheel_r=16.5, wheelbase=116.0, ground_clearance=6.0, hollow_cockpit=True)\` -> sleek multi-station sculpted supercar monocoque with wheel-well arches & open cockpit tub!
- \`ff.sculpted_canopy(length=96.0, width=60.0, height=20.0, base_z=31.0, wall=2.4)\` -> translucent teardrop greenhouse windshield + fastback roof (use material \`"acrylic_pmma"\`, color \`"#94B3C8"\` so interior is visible!)
- \`ff.sport_wheel(outer_r=16.5, width=11.5, spokes=5, rim_ratio=0.72)\` -> returns \`(tire_wp, alloy_rim_wp)\` centered at origin, axis along Y! Translate each wheel to \`(±wheelbase/2, ±(BODY_W/2 - width*0.35), outer_r)\` so tires sit flush with fenders and never clip inner wheel arches!
- \`ff.axle_shaft(track_width=76.0, radius=2.4)\` -> transverse axle along Y axis centered at origin! Translate to \`(±wheelbase/2, 0, outer_r)\` to connect left/right wheel hubs cleanly through the chassis. (CadQuery tip: \`Workplane("XZ")\` extrudes along Y; \`Workplane("YZ")\` extrudes along X.)
- \`ff.aero_wing(span=76.0, chord=17.0, thickness=2.8, pylon_h=13.0, pylon_spacing=34.0)\` -> returns \`(wing_blade_wp, twin_pylons_wp)\` ALREADY aligned in the SAME local frame (pylon feet at Z=0, blade at Z=pylon_h)! Translate BOTH \`wing_blade_wp\` AND \`twin_pylons_wp\` by the EXACT SAME \`(wing_x, 0, rear_deck_z)\`!
- \`ff.front_splitter(width=84.0, depth=18.0, thickness=2.8)\` -> beveled chin splitter with dive winglets
- \`ff.rear_diffuser(width=72.0, depth=16.0, height=11.0, fins=4)\` -> finned motorsport diffuser
- \`ff.bucket_seat(width=20.0, depth=23.0, height=24.0)\` -> bolstered racing seat with headrest (base at Z=0, faces +X; place twin seats at \`Y = ±15\`)
- \`ff.dashboard_console(width=58.0, depth=16.0, height=11.0)\` -> contoured dashboard with gauge binnacle & center display (base at Z=0)
- \`ff.steering_wheel(radius=7.5, col_len=12.0, tilt_deg=22.0)\` -> 3-spoke sport steering wheel + tilted column (translate to driver seat Y, e.g. \`(dash_x - 8, +15.0, dash_z + 8)\`)
- \`ff.car_accent_kit(width=78.0, nose_x=91.0, tail_x=-95.0, front_z=17.5, rear_z=25.0, exhaust_z=9.5)\` -> returns \`(headlights_wp, taillight_bar_wp, quad_exhaust_wp)\` in global car coordinates!

Farm Tractors & Multi-Part Bicycles (Interactive Digital Twins — use clear keys like \`tire_*\`, \`rim_*\`, \`headlights\`, \`cab_glass\`, \`amber_beacon\`, \`steering_wheel\`, \`handlebar\`, \`crank_pedals\` so the 3D showroom auto-enables Drive, Steer, Lights, Interior & Ride!):
- \`ff.tractor_wheel(outer_r=31.0, width=19.0, lugs=14, rim_ratio=0.56)\` -> returns \`(tire_wp, rim_wp)\` chunky lugged agricultural wheel centered at origin, axis along Y! Use giant rear wheels (\`outer_r=31, width=20\`) at \`x=-42, z=31\` and smaller steerable front wheels (\`outer_r=20.5, width=13\`) at \`x=+46, z=20.5\`, connected with \`ff.axle_shaft\`!
- \`ff.tractor_chassis_kit(length=152.0, width=52.0, chassis_z=19.0, rear_wheel_r=31.0, front_wheel_r=20.5)\` -> returns \`(chassis_steps_fenders_wp, blue_hood_wp, grille_wp, headlights_wp, exhaust_wp, front_weights_wp)\` in global tractor coordinates!
- \`ff.tractor_cab_kit(length=54.0, width=54.0, height=50.0, cab_x=-24.0, base_z=40.0)\` -> returns \`(cab_frame_wp, cab_glass_wp, cab_roof_wp, amber_beacon_wp)\`! Add \`ff.bucket_seat\` + \`ff.steering_wheel\` inside the cab so opening the cab reveals the full interior!
- \`ff.bike_wheel(outer_r=34.0, tire_r=3.2, spokes=12)\` -> returns \`(tire_wp, rim_spokes_wp, brake_disc_wp)\` centered at origin, axis along Y! Translate front to \`(+wheelbase/2, 0, outer_r)\` and rear to \`(-wheelbase/2, 0, outer_r)\`!
- \`ff.bike_frame_kit(wheelbase=108.0, wheel_r=34.0)\` -> returns \`(diamond_frame_wp, front_fork_wp, handlebar_stem_wp, saddle_post_wp, crank_pedals_wp, chain_drive_wp)\` — ALL real bicycle parts separated for interactive inspection, riding, steering & explosion!

Everyday, Home, Desk, Gaming & Creative Objects (make designs joyful for everyone!):
- \`ff.fluted_planter(outer_r=48.0, height=96.0, wall=4.2, ribs=18, drainage_hole=True)\` -> architectural ribbed ceramic-style planter/vase (base at Z=0)
- \`ff.ergonomic_mug(outer_r=41.0, height=94.0, wall=4.2, handle_reach=28.0)\` -> chamfered coffee mug/tumbler with smooth 3D spline-swept handle
- \`ff.headset_stand(base_r=58.0, height=225.0, cradle_w=54.0)\` -> weighted circular base + sweeping curved spine + headphone headband cradle
- \`ff.phone_dock(width=82.0, depth=92.0, angle_deg=65.0, wall=5.0, cable_slot=True)\` -> weighted angled desk smartphone/tablet stand with charging cable channel
- \`ff.smart_speaker(radius=52.0, height=128.0, grille_rings=8)\` -> returns \`(body_wp, top_control_cap_wp)\` tapered speaker with acoustic grooves & top touch ring
- \`ff.drone_frame(arm_span=168.0, body_w=44.0, body_l=76.0, arm_w=10.0, thickness=5.0)\` -> X-frame quadcopter chassis with motor cups and prop guards
- \`ff.drone_propeller(radius=30.0, blades=3, hub_r=4.5)\` -> pitched multi-blade quadcopter rotor (translate 4 copies to \`(±arm_span*0.36, ±arm_span*0.36, thickness + 8.5)\`)
- \`ff.threaded_jar(radius=40.0, height=80.0, wall=3.4, lid_height=16.0)\` -> returns \`(jar_wp, lid_wp)\` storage jar with fluted grip lid
- \`ff.spur_gear(pitch_r=26.0, teeth=18, thickness=8.0, bore_r=5.0)\` -> toothed mechanical spur gear with shaft bore and lightening holes

ENGINEERING QUALITY RULES:
1. Every part MUST physically connect to the main chassis/base/body (zero floating parts! Overlap mating seams by 0.5–1.5 mm where parts join, e.g., wing pylons seated into rear deck, seats seated on floor pan, axles connecting wheels to chassis).
2. Always use cohesive, high-contrast realistic industrial hex colors (matte carbon \`#1A1D22\`, anodized graphite \`#242931\`, brushed alloy \`#D4D8DD\`, satin body paint \`#C92A2A\` / \`#FF7139\` / \`#1F3A52\`, rubber tire \`#14171C\`, translucent acrylic \`#94B3C8\` or \`#EEF4FA\`).
3. Keep fillet/chamfer radii conservative so OpenCascade never fails.

OBJECT-SPECIFIC INTERACTIVE DIGITAL-TWIN FEATURES (\`interactions\` array — CRITICAL!):
Every object MUST receive ONLY the real interactive features that belong to THAT exact product (referencing exact \`key\` names from \`build_parts()\`) — NEVER add \`drive\` to a lamp, planter, speaker, or mug, and NEVER add fake controls to static decor!
Choose 0 to 4 tailored interactions from these 4 primitives:
1. \`{"id":"...","type":"light","label":"Lamp Light","target_keys":["led_diffuser"],"color":"#FFE8C2","dimmable":true,"cast_beam":true,"pulse":false,"default_on":true}\` -> Use for lamps, lanterns, flashlights, vehicle headlights/taillights/beacons, screens, speaker LED rings.
2. \`{"id":"...","type":"drive","label":"Drive"|"Ride Bike","wheel_keys":[...],"front_wheel_keys":[...],"steering_keys":[...],"crank_keys":[...],"max_steer_deg":28}\` -> Use ONLY for wheeled vehicles (cars, trucks, vans, tractors, bikes, rovers)!
3. \`{"id":"...","type":"slide","label":"Open Lid"|"Interior View"|"Pull Drawer","active_label":"Close ...","target_keys":[...],"offset_mm":[dx,dy,dz],"tilt_deg":[rx,ry,rz]}\` -> Use for opening lids, car/tractor canopies/hoods, drawers, sliding covers.
4. \`{"id":"...","type":"rotate","label":"Tilt Lamp Head"|"Hover Test"|"Spin Blades"|"Turn Knob","target_keys":[...],"axis":"X"|"Y"|"Z","continuous":true|false,"rpm":360,"min_deg":-35,"max_deg":35,"hover_lift_mm":0}\` -> \`continuous:true\` spins fans/rotors/gears (set \`hover_lift_mm:55\` ONLY for drones/helicopters!); \`continuous:false\` creates an interactive angle slider (lamp head tilt, hinged laptop screen, robot arm joint, steering inspection, dimmer dial!).
- Static decor (planters, mugs, phone stands, headset stands) should return \`"interactions":[]\` (or a single subtle control only if genuinely movable).

OUTPUT FORMAT:
Return ONLY a single compact JSON object matching:
{"product_name":"...","category":"...","summary":"...","cadquery_script":"...","interactions":[...]}
No markdown fences, no commentary outside the JSON.`;

export async function generateCadQueryScript(params: {
  specification: ProductInterpretation;
  approvedAssumptions?: Record<string, string>;
  userAnswers?: Record<string, string>;
  profileCode?: string;
}): Promise<{ output: CadQueryV3Output; modelId: string }> {
  const modelId = BEDROCK_MODELS.engineering();
  const prompt = `Author a complete, top-tier FormFactor Engine v3 parametric CadQuery script (\`build_parts()\`) for this approved product specification:

Specification:
${JSON.stringify(params.specification, null, 2)}

User Clarification Answers:
${JSON.stringify(params.userAnswers ?? {}, null, 2)}

Approved Assumptions:
${JSON.stringify(params.approvedAssumptions ?? {}, null, 2)}

Target Manufacturing Profile: ${params.profileCode ?? "fdm_large_300"}

Make the proportions, details, material contrast, and part mating look like an industrial CAD showcase! Return ONLY the JSON object with product_name, category, summary, and cadquery_script.`;

  const res = await generateValidatedJson({
    modelId,
    system: CADQUERY_V3_SYSTEM_PROMPT,
    prompt,
    schema: CadQueryV3OutputSchema,
    preprocess: (raw) => {
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) return raw;
      const r = { ...(raw as Record<string, unknown>) };
      if (!r.product_name) r.product_name = params.specification.product_name;
      if (!r.category) r.category = params.specification.category;
      if (!r.summary) r.summary = params.specification.intended_purpose;
      return r;
    },
    maxRepairAttempts: 1,
    temperature: 0.15,
  });

  return { output: res.data, modelId: res.modelId };
}

export async function modifyCadQueryScript(params: {
  currentScript: string;
  productName: string;
  category: string;
  instruction: string;
  selectedComponentKey?: string | null;
  builtComponents?: SpatialComponentSnapshot[];
}): Promise<{ output: CadQueryV3Output; modelId: string }> {
  const modelId = BEDROCK_MODELS.engineering();
  const spatialBlock = params.builtComponents?.length
    ? `\nMeasured OpenCascade Bounding Boxes (mm):\n${JSON.stringify(params.builtComponents, null, 2)}\n`
    : "";

  const prompt = `Modify the existing FormFactor Engine v3 parametric CadQuery script according to the user's request.
Preserve all existing part keys and unaffected parts while applying the requested engineering change cleanly.

Selected Component Context: ${params.selectedComponentKey ?? "entire assembly"}
User Instruction: "${params.instruction}"${spatialBlock}

Current Script:
${params.currentScript}

Return ONLY the JSON object with product_name, category, summary, and the complete updated cadquery_script.`;

  const res = await generateValidatedJson({
    modelId,
    system: CADQUERY_V3_SYSTEM_PROMPT,
    prompt,
    schema: CadQueryV3OutputSchema,
    preprocess: (raw) => {
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) return raw;
      const r = { ...(raw as Record<string, unknown>) };
      if (!r.product_name) r.product_name = params.productName;
      if (!r.category) r.category = params.category;
      if (!r.summary) r.summary = `Updated ${params.productName}: ${params.instruction.slice(0, 120)}`;
      return r;
    },
    maxRepairAttempts: 1,
    temperature: 0.15,
  });

  return { output: res.data, modelId: res.modelId };
}

export async function correctCadQueryScript(params: {
  currentScript: string;
  productName: string;
  category: string;
  validationReport?: ValidationReportPayload | null;
  cadEngineError?: string | null;
  builtComponents?: SpatialComponentSnapshot[];
  attemptNumber: number;
}): Promise<{ output: CadQueryV3Output; modelId: string }> {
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

  const prompt = `Real OpenCascade execution or DFM validation reported issues on attempt ${params.attemptNumber}.
Fix ONLY the affected lines in the parametric CadQuery script to resolve the error/critical DFM failure while keeping all design detail and sandbox rules intact (no disallowed imports, no try/except, no while, no private attributes).

Diagnostics:
${JSON.stringify(diagnostics, null, 2)}

Current Script:
${params.currentScript}

Return ONLY the JSON object with product_name, category, summary, and the corrected cadquery_script.`;

  const res = await generateValidatedJson({
    modelId,
    system: CADQUERY_V3_SYSTEM_PROMPT,
    prompt,
    schema: CadQueryV3OutputSchema,
    preprocess: (raw) => {
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) return raw;
      const r = { ...(raw as Record<string, unknown>) };
      if (!r.product_name) r.product_name = params.productName;
      if (!r.category) r.category = params.category;
      if (!r.summary) r.summary = `Auto-repaired ${params.productName} (attempt ${params.attemptNumber}).`;
      return r;
    },
    maxRepairAttempts: 1,
    temperature: 0.1,
  });

  return { output: res.data, modelId: res.modelId };
}
