"use client";

import React, { Suspense, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { ArrowLeft, Cloud, Redo2, Undo2 } from "lucide-react";
import { FormFactorLogo } from "@/components/brand/FormFactorLogo";
import { ThemeToggle } from "@/components/theme/ThemeToggle";
import { AiAssistantPanel } from "@/components/workspace/AiAssistantPanel";
import { CadViewport } from "@/components/workspace/CadViewport";
import { EngineeringPropertiesPanel } from "@/components/workspace/EngineeringPropertiesPanel";
import { postStreamingJson } from "@/lib/client-stream";
import { useWorkspaceStore } from "@/store/workspace-store";

type MobilePane = "assistant" | "viewport" | "properties";

const PRESET_BRIEFS: Record<string, { name: string; prompt: string }> = {
  tractor: {
    name: "Farm Tractor",
    prompt:
      "AcreOS-style interactive blue agricultural farm tractor (155 mm long) with giant chunky lugged rear tyres, smaller steerable front tyres, cobalt-blue beveled engine hood, slatted front grille, glowing LED headlights, vertical side exhaust stack, front ballast weights, side boarding steps, panoramic tinted glass cab with white roof, glowing amber roof beacon, and visible driver seat & 3-spoke steering wheel inside.",
  },
  bike: {
    name: "Sport Bike",
    prompt:
      "Detailed multi-part road and gravel bicycle (175 mm long) with tubular diamond frame, steerable front fork, front and rear spoked wheels with rubber tires and disc brake rotors, swept handlebars with stem, contoured saddle and seatpost, crankset with dual pedals, and chain drive.",
  },
  lamp: {
    name: "Architectural Desk Lamp",
    prompt:
      "Modern Dieter Rams architectural desk lamp with circular brushed aluminium base (130 mm diameter), anodized orange knurled dimmer knob, smooth 3D swept tubular arm, chamfered LED lamp head with glowing diffuser lens, and USB-C charging port cutout. Total height around 240 mm.",
  },
  car: {
    name: "GT Sports Coupe",
    prompt:
      "1:24 scale mid-engine GT sports coupe (195 mm long x 86 mm wide x 54 mm tall) with sculpted red aerodynamic body, recessed wheel arches, 4 five-spoke alloy wheels with rubber tires, LED headlights, rear taillight bar, quad exhausts, carbon front splitter, twin-pylon GT rear wing, rear diffuser, and transparent tinted acrylic canopy revealing twin bucket seats, center console, dashboard, and 3-spoke steering wheel.",
  },
  drone: {
    name: "Quadcopter Drone",
    prompt:
      "Compact 170 mm matte carbon X-frame quadcopter drone with chamfered avionics canopy, protective prop guards, and 4 safety-orange three-blade rotors.",
  },
  planter: {
    name: "Fluted Planter",
    prompt:
      "Modern sage-ceramic style fluted architectural desk planter (96 mm diameter x 98 mm tall) with 18 sculpted vertical ribs, clean drainage hole, and a matching saucer base for 3D printing.",
  },
};

function PlaygroundStudioInner() {
  const searchParams = useSearchParams();
  const presetKey = (searchParams.get("preset") || "").toLowerCase();
  const activePreset = PRESET_BRIEFS[presetKey] ?? null;

  const [mobilePane, setMobilePane] = useState<MobilePane>("assistant");
  const [stlTolerance, setStlTolerance] = useState(0.05);
  const [includeDxf, setIncludeDxf] = useState(false);

  const cadIr = useWorkspaceStore((s) => s.cadIr);
  const cadqueryScript = useWorkspaceStore((s) => s.cadqueryScript);
  const studioMode = useWorkspaceStore((s) => s.studioMode);
  const setStudioMode = useWorkspaceStore((s) => s.setStudioMode);
  const undoStack = useWorkspaceStore((s) => s.undoStack);
  const redoStack = useWorkspaceStore((s) => s.redoStack);
  const activeVersionNumber = useWorkspaceStore((s) => s.activeVersionNumber);
  const undo = useWorkspaceStore((s) => s.undo);
  const redo = useWorkspaceStore((s) => s.redo);
  const setJobStatus = useWorkspaceStore((s) => s.setJobStatus);
  const setBuildOutput = useWorkspaceStore((s) => s.setBuildOutput);
  const addMessage = useWorkspaceStore((s) => s.addMessage);
  const setCadqueryScript = useWorkspaceStore((s) => s.setCadqueryScript);
  const saveVersionSnapshot = useWorkspaceStore((s) => s.saveVersionSnapshot);
  const resetWorkspace = useWorkspaceStore((s) => s.resetWorkspace);

  useEffect(() => {
    resetWorkspace();
  }, [presetKey, resetWorkspace]);

  const handleResetChat = useCallback(async () => {
    resetWorkspace();
  }, [resetWorkspace]);

  const handleRunCadBuild = useCallback(
    async (overrideArg?: unknown) => {
      const storeState = useWorkspaceStore.getState();

      const isExplicitV3Override =
        Boolean(overrideArg) &&
        typeof overrideArg === "object" &&
        "cadqueryScript" in (overrideArg as Record<string, unknown>) &&
        typeof (overrideArg as { cadqueryScript?: unknown }).cadqueryScript === "string";

      const isExplicitLegacyIrOverride =
        Boolean(overrideArg) &&
        typeof overrideArg === "object" &&
        "components" in (overrideArg as Record<string, unknown>) &&
        !isExplicitV3Override;

      const v3Override = isExplicitV3Override
        ? (overrideArg as {
            cadqueryScript: string;
            productName?: string;
            category?: string;
            manufacturingProcess?: "fdm" | "sla" | "cnc" | "injection_moulding";
            profileCode?: string;
            displayUnits?: "mm" | "cm" | "in";
          })
        : null;

      const activeV3Script =
        v3Override?.cadqueryScript ?? (!isExplicitLegacyIrOverride ? storeState.cadqueryScript : null);

      if (activeV3Script) {
        const productName =
          v3Override?.productName ||
          storeState.cadIr?.product_name ||
          activePreset?.name ||
          "FormFactor Playground";
        const category =
          v3Override?.category || storeState.cadIr?.category || "parametric_product";
        const manufacturingProcess =
          v3Override?.manufacturingProcess || storeState.cadIr?.manufacturing_process || "fdm";
        const profileCode =
          v3Override?.profileCode || storeState.cadIr?.profile_code || "fdm_large_300";
        const displayUnits =
          v3Override?.displayUnits || storeState.cadIr?.display_units || "mm";

        setJobStatus("generating", null);
        try {
          let currentScript = activeV3Script;
          const maxCorrectionPasses = 2;
          const correctionHistory: Array<{ attempt: number; reason: string; modelId: string }> = [];
          let finalData: Record<string, unknown> | null = null;
          let lastValidData: Record<string, unknown> | null = null;
          let lastValidScript: string | null = null;

          for (let attempt = 0; attempt <= maxCorrectionPasses; attempt++) {
            setJobStatus(attempt === 0 ? "generating" : "validating", null);

            const res = await postStreamingJson("/api/cad/generate", {
              cadqueryScript: currentScript,
              productName,
              category,
              manufacturingProcess,
              profileCode,
              displayUnits,
              versionNumber: activeVersionNumber,
              stlTolerance,
              includeDxf,
              enableAutoCorrection: false,
              maxCorrectionAttempts: 0,
            });
            const data = res.data;

            if (res.ok && data.cadIr) {
              lastValidData = data;
              lastValidScript = currentScript;
            }

            const validationReport = (data.validationReport ?? null) as ReturnType<
              typeof useWorkspaceStore.getState
            >["validationReport"];
            const needsRepair =
              !res.ok ||
              (validationReport && validationReport.overall_status === "failed");

            if (!needsRepair) {
              finalData = data;
              break;
            }

            const errMessage =
              typeof data.error === "string"
                ? data.error
                : validationReport?.summary || `CAD build failed (HTTP ${res.status})`;

            if (
              res.status === 401 ||
              res.status === 429 ||
              res.status === 503 ||
              attempt === maxCorrectionPasses
            ) {
              if (lastValidData) {
                finalData = lastValidData;
                currentScript = lastValidScript ?? currentScript;
                break;
              }
              throw new Error(errMessage);
            }

            setJobStatus("correcting", null);
            addMessage({
              role: "assistant",
              content: `Geometry/DFM check flagged an issue (${errMessage.slice(0, 120)}). Auto-repairing script (attempt ${attempt + 1}/${maxCorrectionPasses})…`,
            });

            const repairRes = await postStreamingJson("/api/ai/plan", {
              mode: "correct_v3",
              currentScript,
              productName,
              category,
              validationReport,
              cadEngineError: !res.ok ? errMessage : null,
              builtComponents: Array.isArray(data.components)
                ? data.components
                : useWorkspaceStore.getState().builtComponents,
              attemptNumber: attempt + 1,
            });
            const repairData = repairRes.data;
            if (!repairRes.ok || typeof repairData.cadqueryScript !== "string") {
              if (lastValidData) {
                finalData = lastValidData;
                currentScript = lastValidScript ?? currentScript;
                break;
              }
              throw new Error(
                typeof repairData.error === "string" ? repairData.error : errMessage
              );
            }

            currentScript = repairData.cadqueryScript;
            setCadqueryScript(currentScript);
            correctionHistory.push({
              attempt: attempt + 1,
              reason: errMessage,
              modelId: String(repairData.modelId ?? "ai"),
            });
          }

          if (!finalData || !finalData.cadIr) {
            throw new Error("CAD build did not return geometry output.");
          }

          const builtFiles =
            (finalData.files as ReturnType<typeof useWorkspaceStore.getState>["files"]) ?? [];
          const finalReport =
            (finalData.validationReport as ReturnType<
              typeof useWorkspaceStore.getState
            >["validationReport"]) ?? null;
          const builtIr = finalData.cadIr as NonNullable<typeof cadIr>;

          setBuildOutput({
            cadIr: builtIr,
            cadqueryScript: currentScript,
            boundingBoxMm:
              (finalData.boundingBoxMm as { x: number; y: number; z: number } | null) ?? null,
            estimatedVolumeCm3: (finalData.estimatedVolumeCm3 as number | null) ?? null,
            estimatedMassG: (finalData.estimatedMassG as number | null) ?? null,
            stepRoundtripVerified: Boolean(finalData.stepRoundtripVerified),
            builtComponents:
              (finalData.components as ReturnType<
                typeof useWorkspaceStore.getState
              >["builtComponents"]) ?? [],
            validationReport: finalReport,
            files: builtFiles,
            correctionHistory,
          });
          saveVersionSnapshot(`Built ${builtIr.product_name}`);
          setMobilePane("viewport");

          addMessage({
            role: "assistant",
            content: `OpenCascade B-Rep build ready (${builtFiles.length} downloadable formats). Interact with your 3D model in the showroom!`,
          });
        } catch (err) {
          const msg = err instanceof Error ? err.message : "CAD worker error.";
          setJobStatus("failed", msg);
          addMessage({ role: "system", content: msg });
        }
        return;
      }

      const targetIr = (overrideArg ?? storeState.cadIr) as typeof cadIr;
      if (!targetIr) return;
      setJobStatus("generating", null);
      try {
        const res = await postStreamingJson("/api/cad/generate", {
          cadIr: targetIr,
          versionNumber: activeVersionNumber,
          stlTolerance,
          includeDxf,
          enableAutoCorrection: false,
          maxCorrectionAttempts: 0,
        });
        const data = res.data;
        if (!res.ok || !data.cadIr) {
          throw new Error(String(data.error || `CAD build failed (HTTP ${res.status})`));
        }
        setBuildOutput({
          cadIr: data.cadIr as NonNullable<typeof cadIr>,
          boundingBoxMm: (data.boundingBoxMm as { x: number; y: number; z: number } | null) ?? null,
          estimatedVolumeCm3: (data.estimatedVolumeCm3 as number | null) ?? null,
          estimatedMassG: (data.estimatedMassG as number | null) ?? null,
          stepRoundtripVerified: Boolean(data.stepRoundtripVerified),
          builtComponents:
            (data.components as ReturnType<
              typeof useWorkspaceStore.getState
            >["builtComponents"]) ?? [],
          validationReport:
            (data.validationReport as ReturnType<
              typeof useWorkspaceStore.getState
            >["validationReport"]) ?? null,
          files: (data.files as ReturnType<typeof useWorkspaceStore.getState>["files"]) ?? [],
          correctionHistory: [],
        });
        setMobilePane("viewport");
      } catch (err) {
        const msg = err instanceof Error ? err.message : "CAD worker error.";
        setJobStatus("failed", msg);
        addMessage({ role: "system", content: msg });
      }
    },
    [
      activePreset?.name,
      activeVersionNumber,
      addMessage,
      includeDxf,
      saveVersionSnapshot,
      setBuildOutput,
      setCadqueryScript,
      setJobStatus,
      stlTolerance,
    ]
  );

  return (
    <div className="h-screen flex flex-col overflow-hidden bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      {/* Studio Top Bar */}
      <header className="h-12 shrink-0 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <Link
            href="/"
            title="Back to home"
            className="p-1.5 border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)]"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
          </Link>
          <FormFactorLogo size={20} showWordmark={false} />
          <span className="font-heading text-sm font-bold truncate">
            {cadIr?.product_name ?? activePreset?.name ?? "FormFactor Playground"}
          </span>
          <span className="hidden sm:inline px-1.5 py-0.5 text-[10px] font-tech border border-[#267A61] bg-[var(--bg-canvas)] text-[#267A61] font-semibold">
            NO SIGN-UP
          </span>
          {cadqueryScript && (
            <span className="hidden md:inline px-1.5 py-0.5 text-[10px] font-tech border border-[#FF7139] bg-[var(--bg-canvas)] text-[#FF7139]">
              ENGINE v3
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          {/* Creator vs Engineer Mode Switcher */}
          <div
            role="group"
            aria-label="Studio experience mode"
            className="hidden sm:inline-flex border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[10px] font-tech mr-1"
          >
            <button
              type="button"
              onClick={() => setStudioMode("creator")}
              className="px-2 py-1 font-semibold transition-colors cursor-pointer"
              style={{
                backgroundColor: studioMode === "creator" ? "#FF7139" : "transparent",
                color: studioMode === "creator" ? "#171A1F" : "var(--text-secondary)",
              }}
            >
              CREATOR
            </button>
            <button
              type="button"
              onClick={() => setStudioMode("engineer")}
              className="px-2 py-1 font-semibold border-l border-[var(--border-subtle)] transition-colors cursor-pointer"
              style={{
                backgroundColor: studioMode === "engineer" ? "#FF7139" : "transparent",
                color: studioMode === "engineer" ? "#171A1F" : "var(--text-secondary)",
              }}
            >
              ENGINEER
            </button>
          </div>

          <button
            type="button"
            title="Undo"
            disabled={undoStack.length === 0}
            onClick={undo}
            className="p-1.5 border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-35 cursor-pointer disabled:cursor-not-allowed"
          >
            <Undo2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            title="Redo"
            disabled={redoStack.length === 0}
            onClick={redo}
            className="p-1.5 border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-35 cursor-pointer disabled:cursor-not-allowed"
          >
            <Redo2 className="w-3.5 h-3.5" />
          </button>

          <Link
            href="/auth?mode=signup"
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-tech font-semibold border border-[var(--border-strong)] bg-[var(--bg-canvas)] hover:border-[#FF7139] hover:text-[#FF7139] transition-colors"
          >
            <Cloud className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">SIGN IN TO SAVE</span>
          </Link>
          <ThemeToggle />
        </div>
      </header>

      {/* Mobile / Tablet Panel Switcher */}
      <div className="lg:hidden grid grid-cols-3 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] text-xs font-tech">
        {(["assistant", "viewport", "properties"] as MobilePane[]).map((pane) => (
          <button
            key={pane}
            type="button"
            onClick={() => setMobilePane(pane)}
            className={`py-2 uppercase font-semibold cursor-pointer ${
              mobilePane === pane
                ? "text-[#FF7139] border-b-2 border-b-[#FF7139]"
                : "text-[var(--text-muted)]"
            }`}
          >
            {pane}
          </button>
        ))}
      </div>

      {/* Main 3-Panel Studio Grid */}
      <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-[330px_1fr_340px]">
        <div className={`${mobilePane === "assistant" ? "block" : "hidden"} lg:block min-h-0 h-full`}>
          <AiAssistantPanel
            projectName={activePreset?.name ?? "Guest Playground"}
            projectDescription={activePreset?.prompt ?? null}
            projectUnits="mm"
            projectProcess="fdm"
            onRunCadBuild={handleRunCadBuild}
            onResetChat={handleResetChat}
          />
        </div>

        <div className={`${mobilePane === "viewport" ? "block" : "hidden"} lg:block min-h-0 h-full`}>
          <CadViewport />
        </div>

        <div className={`${mobilePane === "properties" ? "block" : "hidden"} lg:block min-h-0 h-full`}>
          <EngineeringPropertiesPanel
            onRunCadBuild={handleRunCadBuild}
            stlTolerance={stlTolerance}
            setStlTolerance={setStlTolerance}
            includeDxf={includeDxf}
            setIncludeDxf={setIncludeDxf}
          />
        </div>
      </div>
    </div>
  );
}

export default function PlaygroundPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen flex items-center justify-center bg-[var(--bg-canvas)] text-xs font-tech text-[var(--text-muted)]">
          Loading FormFactor Playground…
        </div>
      }
    >
      <PlaygroundStudioInner />
    </Suspense>
  );
}
