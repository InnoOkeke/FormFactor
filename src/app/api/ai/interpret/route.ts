import { NextResponse } from "next/server";
import { z } from "zod";
import {
  analyzeReferenceImage,
  interpretProductIntent,
} from "@/lib/ai/bedrock-orchestrator";
import {
  guardApiRequest,
  logStructuredEvent,
} from "@/lib/security/api-guard";
import { respondJsonOrNdjson } from "@/lib/streaming-json";

const InterpretRequestSchema = z.object({
  description: z.string().min(4).max(4000),
  preferredUnits: z.enum(["mm", "cm", "in"]).optional(),
  preferredProcess: z
    .enum(["fdm", "sla", "cnc", "injection_moulding"])
    .optional(),
  conversationHistory: z
    .array(
      z.object({
        role: z.enum(["user", "assistant"]),
        content: z.string().max(4000),
      })
    )
    .max(30)
    .optional(),
  referenceImageBase64: z.string().max(7_000_000).optional(),
  referenceImageMimeType: z
    .enum(["image/png", "image/jpeg", "image/webp"])
    .optional(),
});

export async function POST(request: Request) {
  const startedAt = Date.now();
  const guard = await guardApiRequest(
    request,
    {
      bucket: "ai:interpret",
      limit: 20,
      windowMs: 60_000,
    },
    {
      allowGuest: true,
      guestRateLimit: {
        bucket: "guest:ai:interpret",
        limit: 12,
        windowMs: 15 * 60_000,
      },
    }
  );
  if (!guard.ok) return guard.response;

  try {
    const body = await request.json();
    const parsed = InterpretRequestSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error: "Invalid request payload.",
          details: parsed.error.flatten(),
          requestId: guard.requestId,
        },
        { status: 400, headers: guard.headers }
      );
    }

    return respondJsonOrNdjson(request, guard.headers, async () => {
      try {
        let referenceImageAnalysis: string | undefined;
        let visionModelId: string | undefined;

        if (parsed.data.referenceImageBase64 && parsed.data.referenceImageMimeType) {
          const imageBytes = Buffer.from(parsed.data.referenceImageBase64, "base64");
          if (imageBytes.byteLength > 5 * 1024 * 1024) {
            return {
              status: 413,
              body: {
                error: "Reference image exceeds 5 MB limit.",
                requestId: guard.requestId,
              },
            };
          }
          const vision = await analyzeReferenceImage({
            imageBytes: new Uint8Array(imageBytes),
            mimeType: parsed.data.referenceImageMimeType,
            userNotes: parsed.data.description,
          });
          referenceImageAnalysis = vision.observations;
          visionModelId = vision.modelId;
        }

        const { interpretation, modelId } = await interpretProductIntent({
          description: parsed.data.description,
          conversationHistory: parsed.data.conversationHistory,
          preferredUnits: parsed.data.preferredUnits,
          preferredProcess: parsed.data.preferredProcess,
          referenceImageAnalysis,
        });

        logStructuredEvent("info", "ai.interpret.succeeded", {
          requestId: guard.requestId,
          userId: guard.userId,
          modelId,
          visionModelId: visionModelId ?? null,
          durationMs: Date.now() - startedAt,
        });

        return {
          status: 200,
          body: {
            interpretation,
            modelId,
            visionModelId: visionModelId ?? null,
            referenceImageAnalysis: referenceImageAnalysis ?? null,
            requestId: guard.requestId,
          },
        };
      } catch (err) {
        const message =
          err instanceof Error ? err.message : "Failed to interpret product intent.";
        logStructuredEvent("error", "ai.interpret.failed", {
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
      err instanceof Error ? err.message : "Failed to parse interpret request.";
    return NextResponse.json(
      { error: message, requestId: guard.requestId },
      { status: 400, headers: guard.headers }
    );
  }
}
