import { NextResponse } from "next/server";
import { InvokeCommand, LambdaClient } from "@aws-sdk/client-lambda";
import { fromNodeProviderChain } from "@aws-sdk/credential-providers";
import { z } from "zod";
import { getServerSession } from "@/lib/amplify-server";
import { correctCadIrFromValidation } from "@/lib/ai/bedrock-orchestrator";
import {
  CadIrDocumentSchema,
  ValidationReportPayloadSchema,
  type CadIrDocument,
  type ValidationReportPayload,
} from "@/lib/cad-ir/schema";

const GenerateCadRequestSchema = z.object({
  cadIr: CadIrDocumentSchema,
  designId: z.string().uuid().optional(),
  versionNumber: z.number().int().positive().default(1),
  stlTolerance: z.number().positive().min(0.005).max(1.0).default(0.05),
  includeDxf: z.boolean().default(false),
  enableAutoCorrection: z.boolean().default(true),
  maxCorrectionAttempts: z.number().int().min(0).max(2).default(2),
});

interface WorkerResponse {
  ok: boolean;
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

async function invokeCadWorker(payload: Record<string, unknown>): Promise<WorkerResponse> {
  const workerUrl = process.env.CAD_WORKER_URL;
  const lambdaName = process.env.CAD_WORKER_LAMBDA_NAME;

  if (workerUrl) {
    const response = await fetch(workerUrl, {
      method: "POST",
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
      throw new Error(`CAD worker returned non-JSON response (HTTP ${response.status}): ${text.slice(0, 240)}`);
    }
    if (!response.ok && !parsed.error) {
      return { ok: false, error: `CAD worker failed with HTTP ${response.status}` };
    }
    return parsed;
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
  try {
    const authState = await getServerSession();
    if (authState.configured && !authState.user) {
      return NextResponse.json(
        { error: "Authentication required." },
        { status: 401 }
      );
    }

    const body = await request.json();
    const parsed = GenerateCadRequestSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid CAD generation payload.", details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    let currentIr: CadIrDocument = parsed.data.cadIr;
    const maxRetries = parsed.data.enableAutoCorrection
      ? parsed.data.maxCorrectionAttempts
      : 0;
    const correctionHistory: Array<{ attempt: number; reason: string; modelId: string }> = [];

    let workerResult: WorkerResponse | null = null;

    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      try {
        workerResult = await invokeCadWorker({
          cad_ir: currentIr,
          owner_id: authState.user?.id ?? null,
          design_id: parsed.data.designId ?? null,
          version_number: parsed.data.versionNumber,
          stl_tolerance: parsed.data.stlTolerance,
          include_dxf: parsed.data.includeDxf,
          s3_bucket: process.env.BUCKET_NAME ?? null,
          s3_region: process.env.BUCKET_REGION || process.env.AWS_REGION || "eu-north-1",
          inline_preview: !process.env.BUCKET_NAME,
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (msg.startsWith("CAD_WORKER_UNCONFIGURED")) {
          return NextResponse.json(
            {
              error: msg,
              code: "CAD_WORKER_UNCONFIGURED",
            },
            { status: 503 }
          );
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

      // Stage 7: Bounded AI-assisted correction using real OpenCascade/Trimesh diagnostics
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
      return NextResponse.json(
        {
          error: workerResult?.error || "CAD geometry construction failed.",
          cadIr: currentIr,
          correctionHistory,
        },
        { status: 422 }
      );
    }

    return NextResponse.json({
      cadIr: currentIr,
      boundingBoxMm: workerResult.bounding_box_mm,
      estimatedVolumeCm3: workerResult.estimated_volume_cm3,
      estimatedMassG: workerResult.estimated_mass_g,
      stepRoundtripVerified: workerResult.step_roundtrip_verified,
      components: workerResult.components ?? [],
      validationReport: workerResult.validation_report ?? null,
      files: workerResult.files ?? [],
      correctionHistory,
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "CAD generation failed unexpectedly.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
