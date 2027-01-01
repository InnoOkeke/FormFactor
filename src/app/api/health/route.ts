import { NextResponse } from "next/server";
import {
  BEDROCK_MODELS,
  getAiProviderMode,
  getDeepSeekConfig,
} from "@/lib/amplify-server";

export async function GET() {
  const deepseek = getDeepSeekConfig();
  return NextResponse.json({
    service: "formfactor",
    status: "ok",
    timestamp: new Date().toISOString(),
    integrations: {
      amplifyBackendConfigured: Boolean(
        process.env.AMPLIFY_BACKEND_URL &&
          process.env.AMPLIFY_BACKEND_PUBLISHABLE_KEY
      ),
      s3Configured: Boolean(process.env.BUCKET_NAME),
      cadWorkerConfigured: Boolean(
        process.env.CAD_WORKER_URL || process.env.CAD_WORKER_LAMBDA_NAME
      ),
      aiProviderMode: getAiProviderMode(),
      bedrockRegion:
        process.env.BEDROCK_REGION || process.env.AWS_REGION || "eu-north-1",
      deepseekFallbackConfigured: deepseek.configured,
      models: {
        engineering: BEDROCK_MODELS.engineering(),
        reasoning: BEDROCK_MODELS.reasoning(),
        vision: BEDROCK_MODELS.vision(),
        deepseekFallback: deepseek.configured ? deepseek.model : null,
      },
    },
  });
}
