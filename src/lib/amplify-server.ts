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

function resolveAwsRegion(): string {
  return (
    process.env.BEDROCK_REGION ||
    process.env.BUCKET_REGION ||
    process.env.AWS_REGION ||
    "eu-north-1"
  );
}

export function getS3Client(): { client: S3Client; bucket: string } {
  const bucket = process.env.BUCKET_NAME;
  const region = process.env.BUCKET_REGION || resolveAwsRegion();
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
  const region = process.env.BEDROCK_REGION || resolveAwsRegion();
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
 * Automatically picks the right regional inference profile prefix (us.* vs eu.*)
 * based on BEDROCK_REGION / AWS_REGION, with full env-var override support.
 */
export const BEDROCK_MODELS = {
  engineering: () =>
    process.env.BEDROCK_ENGINEERING_MODEL_ID ||
    process.env.BEDROCK_MODEL_ID ||
    "deepseek.v3.2",
  reasoning: () => {
    if (process.env.BEDROCK_REASONING_MODEL_ID) {
      return process.env.BEDROCK_REASONING_MODEL_ID;
    }
    const region = resolveAwsRegion();
    return region.startsWith("eu-") ? "deepseek.v3-v1:0" : "us.deepseek.r1-v1:0";
  },
  vision: () => {
    if (process.env.BEDROCK_VISION_MODEL_ID) {
      return process.env.BEDROCK_VISION_MODEL_ID;
    }
    const region = resolveAwsRegion();
    return region.startsWith("eu-")
      ? "eu.amazon.nova-pro-v1:0"
      : "us.amazon.nova-pro-v1:0";
  },
};
