import { NextResponse } from "next/server";
import { z } from "zod";
import { getServerSession } from "@/lib/amplify-server";
import {
  generateCadPlan,
  modifyCadIr,
} from "@/lib/ai/bedrock-orchestrator";
import {
  CadIrDocumentSchema,
  ProductInterpretationSchema,
} from "@/lib/cad-ir/schema";

const PlanRequestSchema = z.discriminatedUnion("mode", [
  z.object({
    mode: z.literal("generate"),
    specification: ProductInterpretationSchema,
    approvedAssumptions: z.record(z.string(), z.string()).optional(),
    userAnswers: z.record(z.string(), z.string()).optional(),
    profileCode: z.string().optional(),
  }),
  z.object({
    mode: z.literal("modify"),
    currentCadIr: CadIrDocumentSchema,
    instruction: z.string().min(3).max(2000),
    selectedComponentKey: z.string().nullable().optional(),
  }),
]);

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
    const parsed = PlanRequestSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid CAD plan request.", details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    if (parsed.data.mode === "generate") {
      const { cadIr, modelId } = await generateCadPlan({
        specification: parsed.data.specification,
        approvedAssumptions: parsed.data.approvedAssumptions,
        userAnswers: parsed.data.userAnswers,
        profileCode: parsed.data.profileCode,
      });
      return NextResponse.json({ cadIr, modelId });
    }

    const { cadIr, modelId } = await modifyCadIr({
      currentCadIr: parsed.data.currentCadIr,
      instruction: parsed.data.instruction,
      selectedComponentKey: parsed.data.selectedComponentKey,
    });
    return NextResponse.json({ cadIr, modelId });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to generate CAD plan.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
