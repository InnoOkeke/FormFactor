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
    const bearerToken = process.env.AWS_BEARER_TOKEN_BEDROCK;
    _bedrockProvider = bearerToken
      ? createAmazonBedrock({
          region,
          apiKey: bearerToken,
        })
      : createAmazonBedrock({
          region,
          credentialProvider: fromNodeProviderChain(),
        });
  }
  return _bedrockProvider;
}

/**
 * Optional DeepSeek API fallback configuration (used automatically when
 * Amazon Bedrock is blocked by account quota or when AI_PROVIDER=deepseek).
 * Never exposes API keys to client components.
 */
export function getDeepSeekConfig() {
  const apiKey = process.env.DEEPSEEK_API_KEY?.trim() || "";
  const baseUrl = (
    process.env.DEEPSEEK_API_BASE_URL ||
    process.env.DEEPSEEK_BASE_URL ||
    "https://api.deepseek.com"
  )
    .trim()
    .replace(/\/+$/, "");
  const model = (process.env.DEEPSEEK_MODEL || "deepseek-chat").trim();

  return {
    configured: Boolean(apiKey),
    apiKey: apiKey || null,
    baseUrl,
    model,
  };
}

export function getAiProviderMode(): "auto" | "bedrock" | "deepseek" {
  const raw = (process.env.AI_PROVIDER || "auto").trim().toLowerCase();
  if (raw === "bedrock" || raw === "deepseek") {
    return raw;
  }
  return "auto";
}

/**
 * Configurable Amazon Bedrock model IDs (never hardcoded in business logic).
 * Automatically picks the right regional inference profile prefix (us.* vs eu.*)
 * based on BEDROCK_REGION / AWS_REGION, with full env-var override support.
 */
export const BEDROCK_MODELS = {
  engineering: () => {
    if (process.env.BEDROCK_ENGINEERING_MODEL_ID) {
      return process.env.BEDROCK_ENGINEERING_MODEL_ID;
    }
    if (process.env.BEDROCK_MODEL_ID) {
      return process.env.BEDROCK_MODEL_ID;
    }
    const region = resolveAwsRegion();
    return region.startsWith("eu-")
      ? "eu.amazon.nova-pro-v1:0"
      : "us.amazon.nova-pro-v1:0";
  },
  reasoning: () => {
    if (process.env.BEDROCK_REASONING_MODEL_ID) {
      return process.env.BEDROCK_REASONING_MODEL_ID;
    }
    const region = resolveAwsRegion();
    return region.startsWith("eu-")
      ? "eu.amazon.nova-pro-v1:0"
      : "us.amazon.nova-pro-v1:0";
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
