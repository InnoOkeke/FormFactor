import { NextResponse } from "next/server";
import { GetObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { z } from "zod";
import { getS3Client, getServerSession } from "@/lib/amplify-server";

const PresignRequestSchema = z.object({
  s3Key: z
    .string()
    .min(3)
    .max(512)
    .refine((key) => !key.includes(".."), "Invalid S3 key"),
  filename: z.string().min(1).max(160),
});

export async function POST(request: Request) {
  try {
    const authState = await getServerSession();
    if (!authState.user) {
      return NextResponse.json(
        { error: "Authentication required to download engineering files." },
        { status: 401 }
      );
    }

    const body = await request.json();
    const parsed = PresignRequestSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid download request.", details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    // Strict tenant isolation: users may only presign objects under their own owner prefix.
    const expectedPrefix = `users/${authState.user.id}/`;
    if (!parsed.data.s3Key.startsWith(expectedPrefix)) {
      return NextResponse.json(
        { error: "Forbidden: engineering file does not belong to your account." },
        { status: 403 }
      );
    }

    const { client, bucket } = getS3Client();
    const command = new GetObjectCommand({
      Bucket: bucket,
      Key: parsed.data.s3Key,
      ResponseContentDisposition: `attachment; filename="${parsed.data.filename.replace(/["\\]/g, "_")}"`,
    });

    // Short-lived 5-minute presigned URL per security specification.
    const url = await getSignedUrl(client, command, { expiresIn: 300 });
    return NextResponse.json({ url, expiresInSeconds: 300 });
  } catch (err) {
    const message =
      err instanceof Error
        ? err.message
        : "Failed to generate secure download link.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
