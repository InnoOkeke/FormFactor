import { NextResponse } from "next/server";
import { GetObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { z } from "zod";
import { getS3Client } from "@/lib/amplify-server";
import {
  guardApiRequest,
  logStructuredEvent,
} from "@/lib/security/api-guard";

const PresignRequestSchema = z.object({
  s3Key: z
    .string()
    .min(3)
    .max(512)
    .refine((key) => !key.includes(".."), "Invalid S3 key"),
  filename: z.string().min(1).max(160),
  inline: z.boolean().default(false),
});

export async function POST(request: Request) {
  const guard = await guardApiRequest(request, {
    bucket: "files:presign",
    limit: 60,
    windowMs: 60_000,
  });
  if (!guard.ok) return guard.response;

  try {
    const body = await request.json();
    const parsed = PresignRequestSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error: "Invalid download request.",
          details: parsed.error.flatten(),
          requestId: guard.requestId,
        },
        { status: 400, headers: guard.headers }
      );
    }

    // Strict tenant isolation: users may only presign objects under their own owner prefix.
    const expectedPrefix = `users/${guard.userId}/`;
    if (!parsed.data.s3Key.startsWith(expectedPrefix)) {
      logStructuredEvent("warn", "files.presign.forbidden_prefix", {
        requestId: guard.requestId,
        userId: guard.userId,
      });
      return NextResponse.json(
        {
          error: "Forbidden: engineering file does not belong to your account.",
          requestId: guard.requestId,
        },
        { status: 403, headers: guard.headers }
      );
    }

    const { client, bucket } = getS3Client();
    const safeName = parsed.data.filename.replace(/["\\]/g, "_");
    const command = new GetObjectCommand({
      Bucket: bucket,
      Key: parsed.data.s3Key,
      ResponseContentDisposition: parsed.data.inline
        ? `inline; filename="${safeName}"`
        : `attachment; filename="${safeName}"`,
    });

    const url = await getSignedUrl(client, command, { expiresIn: 300 });
    return NextResponse.json(
      { url, expiresInSeconds: 300, requestId: guard.requestId },
      { headers: guard.headers }
    );
  } catch (err) {
    const message =
      err instanceof Error
        ? err.message
        : "Failed to generate secure download link.";
    logStructuredEvent("error", "files.presign.error", {
      requestId: guard.requestId,
      userId: guard.userId,
      error: message,
    });
    return NextResponse.json(
      { error: message, requestId: guard.requestId },
      { status: 500, headers: guard.headers }
    );
  }
}
