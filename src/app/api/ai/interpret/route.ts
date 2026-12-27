import { NextResponse } from "next/server";
import { z } from "zod";
import { getServerSession } from "@/lib/amplify-server";
import {
  analyzeReferenceImage,
  interpretProductIntent,
} from "@/lib/ai/bedrock-orchestrator";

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
  try {
    const authState = await getServerSession();
    if (authState.configured && !authState.user) {
      return NextResponse.json(
        { error: "Authentication required." },
        { status: 401 }
      );
    }

    const body = await request.json();
    const parsed = InterpretRequestSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid request payload.", details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    let referenceImageAnalysis: string | undefined;
    let visionModelId: string | undefined;

    if (parsed.data.referenceImageBase64 && parsed.data.referenceImageMimeType) {
      const imageBytes = Buffer.from(parsed.data.referenceImageBase64, "base64");
      if (imageBytes.byteLength > 5 * 1024 * 1024) {
        return NextResponse.json(
          { error: "Reference image exceeds 5 MB limit." },
          { status: 413 }
        );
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

    return NextResponse.json({
      interpretation,
      modelId,
      visionModelId: visionModelId ?? null,
      referenceImageAnalysis: referenceImageAnalysis ?? null,
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to interpret product intent.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
