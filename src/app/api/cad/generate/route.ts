import { NextResponse } from "next/server";
import { InvokeCommand, LambdaClient } from "@aws-sdk/client-lambda";
import { fromNodeProviderChain } from "@aws-sdk/credential-providers";
import { z } from "zod";
import { correctCadIrFromValidation } from "@/lib/ai/bedrock-orchestrator";
import {
  CadIrDocumentSchema,
  ValidationReportPayloadSchema,
  type CadIrDocument,
  type ValidationReportPayload,
} from "@/lib/cad-ir/schema";
import {
  guardApiRequest,
  logStructuredEvent,
} from "@/lib/security/api-guard";
import { respondJsonOrNdjson } from "@/lib/streaming-json";

// With NDJSON heartbeat streaming active, Amplify Gen 3 allows up to 60s SSR compute.
const OVERALL_REQUEST_BUDGET_MS = 48_000;
const MIN_RETRY_HEADROOM_MS = 14_000;

const GenerateCadRequestSchema = z
  .object({
    cadIr: CadIrDocumentSchema.optional(),
    cadqueryScript: z.string().min(40).max(40000).optional(),
    productName: z.string().min(1).max(140).optional(),
    category: z.string().min(1).max(80).optional(),
    manufacturingProcess: z
      .enum(["fdm", "sla", "cnc", "injection_moulding"])
      .optional(),
    profileCode: z.string().optional(),
    displayUnits: z.enum(["mm", "cm", "in"]).optional(),
    designId: z.string().uuid().optional(),
    cadJobId: z.string().uuid().optional(),
    versionNumber: z.number().int().positive().default(1),
    stlTolerance: z.number().positive().min(0.005).max(1.0).default(0.05),
    includeDxf: z.boolean().default(false),
    enableAutoCorrection: z.boolean().default(true),
    maxCorrectionAttempts: z.number().int().min(0).max(2).default(2),
  })
  .refine((d) => Boolean(d.cadIr || d.cadqueryScript), {
    message: "Either cadIr or cadqueryScript must be provided.",
  });

interface WorkerResponse {
  ok: boolean;
  engine_mode?: string;
  cad_ir?: CadIrDocument;
  error?: string;
  bounding_box_mm?: { x: number; y: number; z: number };
  estimated_volume_cm3?: number;
  estimated_mass_g?: number;
  step_roundtrip_verified?: boolean;
  components?: Array<{
    stable_component_key: string;
    name: string;
    material_code: string;
    color_hex: string;
    dimensions_mm: { x: number; y: number; z: number };
    volume_cm3: number;
    mass_g: number;
    warnings: string[];
  }>;
  validation_report?: ValidationReportPayload;
  files?: Array<{
    format: string;
    filename: string;
    s3_bucket: string | null;
    s3_key: string | null;
    content_type: string;
    byte_size: number;
    sha256_checksum: string;
    roundtrip_verified: boolean;
    base64_data?: string;
  }>;
}

async function invokeCadWorker(
  payload: Record<string, unknown>,
  timeoutMs: number
): Promise<WorkerResponse> {
  const workerUrl = process.env.CAD_WORKER_URL;
  const lambdaName = process.env.CAD_WORKER_LAMBDA_NAME;

  if (workerUrl) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), Math.max(5_000, timeoutMs));
    try {
      const response = await fetch(workerUrl, {
        method: "POST",
        signal: controller.signal,
        headers: {
          "Content-Type": "application/json",
          ...(process.env.CAD_WORKER_AUTH_TOKEN
            ? { Authorization: `Bearer ${process.env.CAD_WORKER_AUTH_TOKEN}` }
            : {}),
        },
        body: JSON.stringify(payload),
      });
      const text = await response.text();
      let parsed: WorkerResponse;
      try {
        parsed = JSON.parse(text) as WorkerResponse;
      } catch {
        throw new Error(
          `CAD worker returned non-JSON response (HTTP ${response.status}): ${text.slice(0, 240)}`
        );
      }
      if (!response.ok && !parsed.error) {
        return { ok: false, error: `CAD worker failed with HTTP ${response.status}` };
      }
      return parsed;
    } catch (err) {
      if (err instanceof Error && err.name === "AbortError") {
        throw new Error(
          `CAD worker timed out after ${Math.round(timeoutMs / 1000)}s to stay within SSR compute limits.`
        );
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }

  if (lambdaName) {
    const region = process.env.CAD_WORKER_REGION || process.env.AWS_REGION || "eu-north-1";
    const lambda = new LambdaClient({
      region,
      credentials: fromNodeProviderChain(),
    });
    const res = await lambda.send(
      new InvokeCommand({
        FunctionName: lambdaName,
        InvocationType: "RequestResponse",
        Payload: Buffer.from(JSON.stringify(payload)),
      })
    );
    const raw = res.Payload ? Buffer.from(res.Payload).toString("utf-8") : "{}";
    const parsed = JSON.parse(raw) as WorkerResponse;
    if (res.FunctionError) {
      return { ok: false, error: parsed.error || `Lambda error: ${res.FunctionError}` };
    }
    return parsed;
  }

  throw new Error(
    "CAD_WORKER_UNCONFIGURED: Neither CAD_WORKER_URL nor CAD_WORKER_LAMBDA_NAME is set. " +
      "Deploy cad-worker/ as an AWS Lambda Container Image (or run `python cad-worker/handler.py --serve` locally) " +
      "and configure CAD_WORKER_URL or CAD_WORKER_LAMBDA_NAME."
  );
}

export async function POST(request: Request) {
  const startedAt = Date.now();
  const guard = await guardApiRequest(
    request,
    {
      bucket: "cad:generate",
      limit: 10,
      windowMs: 60_000,
    },
    {
      allowGuest: true,
      guestRateLimit: {
        bucket: "guest:cad:generate",
        limit: 8,
        windowMs: 15 * 60_000,
      },
    }
  );
  if (!guard.ok) return guard.response;

  try {
    const body = await request.json();
    const parsed = GenerateCadRequestSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error: "Invalid CAD generation payload.",
          details: parsed.error.flatten(),
          requestId: guard.requestId,
        },
        { status: 400, headers: guard.headers }
      );
    }

    // Optional true async dispatch mode for heavy assemblies (>50s Lambda runs)
    if (
      process.env.CAD_WORKER_ASYNC === "true" &&
      process.env.CAD_WORKER_LAMBDA_NAME
    ) {
      const region =
        process.env.CAD_WORKER_REGION || process.env.AWS_REGION || "eu-north-1";
      const lambda = new LambdaClient({
        region,
        credentials: fromNodeProviderChain(),
      });
      await lambda.send(
        new InvokeCommand({
          FunctionName: process.env.CAD_WORKER_LAMBDA_NAME,
          InvocationType: "Event",
          Payload: Buffer.from(
            JSON.stringify({
              cad_ir: parsed.data.cadIr,
              owner_id: guard.userId,
              design_id: parsed.data.designId ?? null,
              cad_job_id: parsed.data.cadJobId ?? null,
              version_number: parsed.data.versionNumber,
              stl_tolerance: parsed.data.stlTolerance,
              include_dxf: parsed.data.includeDxf,
              s3_bucket: process.env.BUCKET_NAME ?? null,
              s3_region:
                process.env.BUCKET_REGION || process.env.AWS_REGION || "eu-north-1",
            })
          ),
        })
      );
      logStructuredEvent("info", "cad.generate.dispatched_async", {
        requestId: guard.requestId,
        userId: guard.userId,
        cadJobId: parsed.data.cadJobId ?? null,
      });
      return NextResponse.json(
        {
          mode: "async",
          status: "queued",
          cadJobId: parsed.data.cadJobId ?? null,
          requestId: guard.requestId,
        },
        { status: 202, headers: guard.headers }
      );
    }

    return respondJsonOrNdjson(request, guard.headers, async () => {
      try {
        // Engine v3: AST-sandboxed CadQuery script execution path
        if (parsed.data.cadqueryScript) {
          let workerResult: WorkerResponse;
          try {
            const useInlineGuest = guard.isGuest || !process.env.BUCKET_NAME;
            workerResult = await invokeCadWorker(
              {
                cadquery_script: parsed.data.cadqueryScript,
                product_name: parsed.data.productName ?? "FormFactor Assembly",
                category: parsed.data.category ?? "parametric_product",
                manufacturing_process: parsed.data.manufacturingProcess ?? "fdm",
                profile_code: parsed.data.profileCode ?? "fdm_large_300",
                display_units: parsed.data.displayUnits ?? "mm",
                owner_id: guard.isGuest ? null : guard.userId,
                design_id: guard.isGuest ? null : (parsed.data.designId ?? null),
                version_number: parsed.data.versionNumber,
                stl_tolerance: parsed.data.stlTolerance,
                include_dxf: parsed.data.includeDxf,
                s3_bucket: guard.isGuest ? null : (process.env.BUCKET_NAME ?? null),
                s3_region:
                  process.env.BUCKET_REGION || process.env.AWS_REGION || "eu-north-1",
                inline_preview: useInlineGuest,
              },
              42_000
            );
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            if (msg.startsWith("CAD_WORKER_UNCONFIGURED")) {
              return {
                status: 503,
                body: {
                  error: msg,
                  code: "CAD_WORKER_UNCONFIGURED",
                  requestId: guard.requestId,
                },
              };
            }
            throw err;
          }

          if (!workerResult.ok) {
            logStructuredEvent("warn", "cad.generate.failed_geometry", {
              requestId: guard.requestId,
              userId: guard.userId,
              engineMode: "cadquery_v3",
              durationMs: Date.now() - startedAt,
              error: workerResult.error || "unknown",
            });
            return {
              status: 422,
              body: {
                error: workerResult.error || "CAD v3 script construction failed.",
                cadqueryScript: parsed.data.cadqueryScript,
                requestId: guard.requestId,
              },
            };
          }

          logStructuredEvent("info", "cad.generate.succeeded", {
            requestId: guard.requestId,
            userId: guard.userId,
            engineMode: "cadquery_v3",
            durationMs: Date.now() - startedAt,
            files: workerResult.files?.length ?? 0,
            stepVerified: Boolean(workerResult.step_roundtrip_verified),
          });

          return {
            status: 200,
            body: {
              engineMode: "cadquery_v3",
              cadqueryScript: parsed.data.cadqueryScript,
              cadIr: workerResult.cad_ir ?? parsed.data.cadIr ?? null,
              boundingBoxMm: workerResult.bounding_box_mm,
              estimatedVolumeCm3: workerResult.estimated_volume_cm3,
              estimatedMassG: workerResult.estimated_mass_g,
              stepRoundtripVerified: workerResult.step_roundtrip_verified,
              components: workerResult.components ?? [],
              validationReport: workerResult.validation_report ?? null,
              files: workerResult.files ?? [],
              correctionHistory: [],
              budgetTruncated: false,
              requestId: guard.requestId,
            },
          };
        }

        let currentIr: CadIrDocument = parsed.data.cadIr!;
        const maxRetries = parsed.data.enableAutoCorrection
          ? parsed.data.maxCorrectionAttempts
          : 0;
        const correctionHistory: Array<{
          attempt: number;
          reason: string;
          modelId: string;
        }> = [];

        let workerResult: WorkerResponse | null = null;
        let budgetTruncated = false;

        for (let attempt = 0; attempt <= maxRetries; attempt++) {
          const remainingMs = OVERALL_REQUEST_BUDGET_MS - (Date.now() - startedAt);
          if (remainingMs < 6_000) {
            budgetTruncated = true;
            break;
          }

          try {
            const useInlineGuest = guard.isGuest || !process.env.BUCKET_NAME;
            workerResult = await invokeCadWorker(
              {
                cad_ir: currentIr,
                owner_id: guard.isGuest ? null : guard.userId,
                design_id: guard.isGuest ? null : (parsed.data.designId ?? null),
                version_number: parsed.data.versionNumber,
                stl_tolerance: parsed.data.stlTolerance,
                include_dxf: parsed.data.includeDxf,
                s3_bucket: guard.isGuest ? null : (process.env.BUCKET_NAME ?? null),
                s3_region:
                  process.env.BUCKET_REGION || process.env.AWS_REGION || "eu-north-1",
                inline_preview: useInlineGuest,
              },
              Math.min(42_000, remainingMs - 1_000)
            );
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            if (msg.startsWith("CAD_WORKER_UNCONFIGURED")) {
              return {
                status: 503,
                body: {
                  error: msg,
                  code: "CAD_WORKER_UNCONFIGURED",
                  requestId: guard.requestId,
                },
              };
            }
            throw err;
          }

          const reportParsed = workerResult.validation_report
            ? ValidationReportPayloadSchema.safeParse(workerResult.validation_report)
            : null;
          const report = reportParsed?.success ? reportParsed.data : null;

          const needsCorrection =
            !workerResult.ok || (report && report.overall_status === "failed");

          if (!needsCorrection || attempt === maxRetries) {
            break;
          }

          const remainingBeforeCorrect =
            OVERALL_REQUEST_BUDGET_MS - (Date.now() - startedAt);
          if (remainingBeforeCorrect < MIN_RETRY_HEADROOM_MS) {
            budgetTruncated = true;
            break;
          }

          const correction = await correctCadIrFromValidation({
            currentCadIr: currentIr,
            validationReport: report,
            cadEngineError: workerResult.error ?? null,
            attemptNumber: attempt + 1,
          });
          correctionHistory.push({
            attempt: attempt + 1,
            reason: workerResult.error || report?.summary || "Validation failure",
            modelId: correction.modelId,
          });
          currentIr = correction.cadIr;
        }

        if (!workerResult || !workerResult.ok) {
          logStructuredEvent("warn", "cad.generate.failed_geometry", {
            requestId: guard.requestId,
            userId: guard.userId,
            durationMs: Date.now() - startedAt,
            attempts: correctionHistory.length + 1,
            budgetTruncated,
            error: workerResult?.error || "unknown",
          });
          return {
            status: 422,
            body: {
              error: workerResult?.error || "CAD geometry construction failed.",
              cadIr: currentIr,
              correctionHistory,
              budgetTruncated,
              requestId: guard.requestId,
            },
          };
        }

        logStructuredEvent("info", "cad.generate.succeeded", {
          requestId: guard.requestId,
          userId: guard.userId,
          durationMs: Date.now() - startedAt,
          files: workerResult.files?.length ?? 0,
          stepVerified: Boolean(workerResult.step_roundtrip_verified),
          correctionAttempts: correctionHistory.length,
        });

        return {
          status: 200,
          body: {
            cadIr: currentIr,
            boundingBoxMm: workerResult.bounding_box_mm,
            estimatedVolumeCm3: workerResult.estimated_volume_cm3,
            estimatedMassG: workerResult.estimated_mass_g,
            stepRoundtripVerified: workerResult.step_roundtrip_verified,
            components: workerResult.components ?? [],
            validationReport: workerResult.validation_report ?? null,
            files: workerResult.files ?? [],
            correctionHistory,
            budgetTruncated,
            requestId: guard.requestId,
          },
        };
      } catch (err) {
        const message =
          err instanceof Error ? err.message : "CAD generation failed unexpectedly.";
        logStructuredEvent("error", "cad.generate.error", {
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
