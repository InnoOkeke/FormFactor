import { cookies } from "next/headers";
import { createServerAuth } from "@aws-amplifygen3/auth-js/server";
import { S3Client } from "@aws-sdk/client-s3";
import { createAmazonBedrock } from "@ai-sdk/amazon-bedrock";
import { fromNodeProviderChain } from "@aws-sdk/credential-providers";

/**
 * Verifies the incoming request's Amplify Gen 3 user session server-side.
 * Never trust client-supplied user IDs; always derive ownership from this session.
 */
export async function getServerSession() {
  const backendUrl = process.env.AMPLIFY_BACKEND_URL;
  const publishableKey = process.env.AMPLIFY_BACKEND_PUBLISHABLE_KEY;

  if (!backendUrl || !publishableKey) {
    return {
      configured: false as const,
      session: null,
      user: null,
    };
  }

  const auth = createServerAuth({
    baseUrl: `${backendUrl}/auth`,
    publishableKey,
    cookies: await cookies(),
  });

  const { data, error } = await auth.getSession();
  if (error || !data?.session) {
    return {
      configured: true as const,
      session: null,
      user: null,
    };
  }

  return {
    configured: true as const,
    session: data.session,
    user: data.session.user,
  };
}

let _s3Client: S3Client | undefined;

export function getS3Client(): { client: S3Client; bucket: string } {
  const bucket = process.env.BUCKET_NAME;
  const region = process.env.BUCKET_REGION || process.env.AWS_REGION || "eu-north-1";
  if (!bucket) {
    throw new Error("S3 integration is not configured (missing BUCKET_NAME).");
  }
  if (!_s3Client) {
    _s3Client = new S3Client({
      region,
      credentials: fromNodeProviderChain(),
    });
  }
  return { client: _s3Client, bucket };
}

let _bedrockProvider: ReturnType<typeof createAmazonBedrock> | undefined;

export function getBedrockProvider() {
  const region = process.env.BEDROCK_REGION || process.env.AWS_REGION || "eu-north-1";
  if (!_bedrockProvider) {
    _bedrockProvider = createAmazonBedrock({
      region,
      credentialProvider: fromNodeProviderChain(),
    });
  }
  return _bedrockProvider;
}

/**
 * Configurable Amazon Bedrock model IDs (never hardcoded in business logic).
 * Defaults match verified ACTIVE models in eu-north-1; override via Amplify env vars.
 */
export const BEDROCK_MODELS = {
  engineering: () =>
    process.env.BEDROCK_ENGINEERING_MODEL_ID ||
    process.env.BEDROCK_MODEL_ID ||
    "deepseek.v3.2",
  reasoning: () =>
    process.env.BEDROCK_REASONING_MODEL_ID || "deepseek.v3-v1:0",
  vision: () =>
    process.env.BEDROCK_VISION_MODEL_ID || "eu.amazon.nova-pro-v1:0",
};
