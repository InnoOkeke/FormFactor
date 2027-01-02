import { NextResponse } from "next/server";
import { z } from "zod";
import {
  correctCadIrFromValidation,
  correctCadQueryScript,
  generateCadPlan,
  generateCadQueryScript,
  modifyCadIr,
  modifyCadQueryScript,
} from "@/lib/ai/bedrock-orchestrator";
import {
  CadIrDocumentSchema,
  ProductInterpretationSchema,
  ValidationReportPayloadSchema,
} from "@/lib/cad-ir/schema";
import {
  guardApiRequest,
  logStructuredEvent,
} from "@/lib/security/api-guard";
import { respondJsonOrNdjson } from "@/lib/streaming-json";

const SpatialComponentSchema = z.object({
  stable_component_key: z.string(),
  dimensions_mm: z.object({ x: z.number(), y: z.number(), z: z.number() }),
  bbox_min_mm: z.tuple([z.number(), z.number(), z.number()]).optional(),
  bbox_max_mm: z.tuple([z.number(), z.number(), z.number()]).optional(),
});

const PlanRequestSchema = z.discriminatedUnion("mode", [
  z.object({
    mode: z.literal("generate_v3"),
    specification: ProductInterpretationSchema,
    approvedAssumptions: z.record(z.string(), z.string()).optional(),
    userAnswers: z.record(z.string(), z.string()).optional(),
    profileCode: z.string().optional(),
  }),
  z.object({
    mode: z.literal("modify_v3"),
    currentScript: z.string().min(20).max(40000),
    productName: z.string().min(1).max(140),
    category: z.string().min(1).max(80),
    instruction: z.string().min(3).max(2000),
    selectedComponentKey: z.string().nullable().optional(),
    builtComponents: z.array(SpatialComponentSchema).optional(),
  }),
  z.object({
    mode: z.literal("correct_v3"),
    currentScript: z.string().min(20).max(40000),
    productName: z.string().min(1).max(140),
    category: z.string().min(1).max(80),
    validationReport: ValidationReportPayloadSchema.nullable().optional(),
    cadEngineError: z.string().nullable().optional(),
    builtComponents: z.array(SpatialComponentSchema).optional(),
    attemptNumber: z.number().int().min(1).max(3).default(1),
  }),
  z.object({
    mode: z.literal("generate"),
    specification: ProductInterpretationSchema,
    approvedAssumptions: z.record(z.string(), z.string()).optional(),
    userAnswers: z.record(z.string(), z.string()).optional(),
    profileCode: z.string().optional(),
  }),
  z.object({
    mode: z.literal("modify"),
    currentCadIr: CadIrDocumentSchema,
    instruction: z.string().min(3).max(2000),
    selectedComponentKey: z.string().nullable().optional(),
    builtComponents: z.array(SpatialComponentSchema).optional(),
  }),
  z.object({
    mode: z.literal("correct"),
    currentCadIr: CadIrDocumentSchema,
    validationReport: ValidationReportPayloadSchema.nullable().optional(),
    cadEngineError: z.string().nullable().optional(),
    builtComponents: z.array(SpatialComponentSchema).optional(),
    attemptNumber: z.number().int().min(1).max(3).default(1),
  }),
]);

export async function POST(request: Request) {
  const startedAt = Date.now();
  const guard = await guardApiRequest(
    request,
    {
      bucket: "ai:plan",
      limit: 15,
      windowMs: 60_000,
    },
    {
      allowGuest: true,
      guestRateLimit: {
        bucket: "guest:ai:plan",
        limit: 10,
        windowMs: 15 * 60_000,
      },
    }
  );
  if (!guard.ok) return guard.response;

  try {
    const body = await request.json();
    const parsed = PlanRequestSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error: "Invalid CAD plan request.",
          details: parsed.error.flatten(),
          requestId: guard.requestId,
        },
        { status: 400, headers: guard.headers }
      );
    }

    return respondJsonOrNdjson(request, guard.headers, async () => {
      try {
        if (
          parsed.data.mode === "generate_v3" ||
          parsed.data.mode === "modify_v3" ||
          parsed.data.mode === "correct_v3"
        ) {
          const v3Res =
            parsed.data.mode === "generate_v3"
              ? await generateCadQueryScript({
                  specification: parsed.data.specification,
                  approvedAssumptions: parsed.data.approvedAssumptions,
                  userAnswers: parsed.data.userAnswers,
                  profileCode: parsed.data.profileCode,
                })
              : parsed.data.mode === "modify_v3"
                ? await modifyCadQueryScript({
                    currentScript: parsed.data.currentScript,
                    productName: parsed.data.productName,
                    category: parsed.data.category,
                    instruction: parsed.data.instruction,
                    selectedComponentKey: parsed.data.selectedComponentKey,
                    builtComponents: parsed.data.builtComponents,
                  })
                : await correctCadQueryScript({
                    currentScript: parsed.data.currentScript,
                    productName: parsed.data.productName,
                    category: parsed.data.category,
                    validationReport: parsed.data.validationReport ?? null,
                    cadEngineError: parsed.data.cadEngineError ?? null,
                    builtComponents: parsed.data.builtComponents,
                    attemptNumber: parsed.data.attemptNumber,
                  });

          logStructuredEvent("info", "ai.plan.succeeded", {
            requestId: guard.requestId,
            userId: guard.userId,
            mode: parsed.data.mode,
            modelId: v3Res.modelId,
            scriptChars: v3Res.output.cadquery_script.length,
            durationMs: Date.now() - startedAt,
          });

          return {
            status: 200,
            body: {
              engineMode: "cadquery_v3",
              productName: v3Res.output.product_name,
              category: v3Res.output.category,
              summary: v3Res.output.summary,
              cadqueryScript: v3Res.output.cadquery_script,
              interactions: v3Res.output.interactions,
              modelId: v3Res.modelId,
              requestId: guard.requestId,
            },
          };
        }

        const result =
          parsed.data.mode === "generate"
            ? await generateCadPlan({
                specification: parsed.data.specification,
                approvedAssumptions: parsed.data.approvedAssumptions,
                userAnswers: parsed.data.userAnswers,
                profileCode: parsed.data.profileCode,
              })
            : parsed.data.mode === "modify"
              ? await modifyCadIr({
                  currentCadIr: parsed.data.currentCadIr,
                  instruction: parsed.data.instruction,
                  selectedComponentKey: parsed.data.selectedComponentKey,
                  builtComponents: parsed.data.builtComponents,
                })
              : await correctCadIrFromValidation({
                  currentCadIr: parsed.data.currentCadIr,
                  validationReport: parsed.data.validationReport ?? null,
                  cadEngineError: parsed.data.cadEngineError ?? null,
                  builtComponents: parsed.data.builtComponents,
                  attemptNumber: parsed.data.attemptNumber,
                });

        logStructuredEvent("info", "ai.plan.succeeded", {
          requestId: guard.requestId,
          userId: guard.userId,
          mode: parsed.data.mode,
          modelId: result.modelId,
          components: result.cadIr.components.length,
          durationMs: Date.now() - startedAt,
        });

        return {
          status: 200,
          body: { ...result, requestId: guard.requestId },
        };
      } catch (err) {
        const message =
          err instanceof Error ? err.message : "Failed to generate CAD plan.";
        logStructuredEvent("error", "ai.plan.failed", {
          requestId: guard.requestId,
          userId: guard.userId,
          durationMs: Date.now() - startedAt,
          error: message,
        });
        return {
          status: 500,
          body: { error: message, requestId: guard.requestId },
        };
      }
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Invalid JSON request body.";
    return NextResponse.json(
      { error: message, requestId: guard.requestId },
      { status: 400, headers: guard.headers }
    );
  }
}
