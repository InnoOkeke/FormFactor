import { NextResponse } from "next/server";
import { BEDROCK_MODELS } from "@/lib/amplify-server";

export async function GET() {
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
      bedrockRegion: process.env.BEDROCK_REGION || process.env.AWS_REGION || "eu-north-1",
      models: {
        engineering: BEDROCK_MODELS.engineering(),
        reasoning: BEDROCK_MODELS.reasoning(),
        vision: BEDROCK_MODELS.vision(),
      },
    },
  });
}
