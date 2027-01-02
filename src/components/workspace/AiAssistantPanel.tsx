"use client";

import React, { useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  Check,
  Cpu,
  ImagePlus,
  Loader2,
  Play,
  RotateCcw,
  Send,
  Sparkles,
  Wrench,
  X,
} from "lucide-react";
import { MANUFACTURING_PROFILES } from "@/lib/materials-catalog";
import { postStreamingJson } from "@/lib/client-stream";
import type { ProductInterpretation } from "@/lib/cad-ir/schema";
import type { ManufacturingProcess, UnitSystem } from "@/lib/database.types";
import { useWorkspaceStore } from "@/store/workspace-store";

interface AiAssistantPanelProps {
  projectId?: string;
  projectName?: string;
  projectDescription?: string | null;
  projectUnits: UnitSystem;
  projectProcess: ManufacturingProcess;
  onRunCadBuild: (overrideIr?: unknown) => Promise<void>;
  onPersistMessage?: (msg: {
    role: "user" | "assistant" | "system";
    content: string;
    modelId?: string | null;
    structuredData?: Record<string, unknown> | null;
  }) => Promise<void>;
  onSaveCadIrDraft?: (summary?: string) => Promise<void>;
  onResetChat?: () => Promise<void>;
}

const STAGE1_PRESETS = [
  {
    label: "Farm Tractor",
    prompt:
      "AcreOS-style interactive blue agricultural farm tractor (155 mm long) with giant chunky lugged rear tyres, smaller steerable front tyres, cobalt-blue beveled engine hood, slatted front grille, glowing LED headlights, vertical side exhaust stack, front ballast weights, side boarding steps, panoramic tinted glass cab with white roof, glowing amber roof beacon, and visible driver seat & 3-spoke steering wheel inside.",
  },
  {
    label: "Sport Bike",
    prompt:
      "Detailed multi-part road and gravel bicycle (175 mm long) with tubular diamond frame, steerable front fork, front and rear spoked wheels with rubber tires and disc brake rotors, swept handlebars with stem, contoured saddle and seatpost, crankset with dual pedals, and chain drive.",
  },
  {
    label: "Desk Lamp",
    prompt:
      "Modern Dieter Rams architectural desk lamp with circular brushed aluminium base (130 mm diameter), anodized orange knurled dimmer knob, smooth 3D swept tubular arm, chamfered LED lamp head with glowing diffuser lens, and USB-C charging port cutout. Total height around 240 mm.",
  },
  {
    label: "GT Sports Car",
    prompt:
      "1:24 scale mid-engine GT sports coupe (195 mm long x 86 mm wide x 54 mm tall) with sculpted red aerodynamic body, recessed wheel arches, 4 five-spoke alloy wheels with rubber tires, LED headlights, rear taillight bar, quad exhausts, carbon front splitter, twin-pylon GT rear wing, rear diffuser, and transparent tinted acrylic canopy revealing twin bucket seats, center console, dashboard, and 3-spoke steering wheel.",
  },
  {
    label: "Quad Drone",
    prompt:
      "Compact 170 mm matte carbon X-frame quadcopter drone with chamfered avionics canopy, protective prop guards, and 4 safety-orange three-blade rotors.",
  },
  {
    label: "Fluted Planter",
    prompt:
      "Modern sage-ceramic style fluted architectural desk planter (96 mm diameter x 98 mm tall) with 18 sculpted vertical ribs, clean drainage hole, and a matching saucer base for 3D printing.",
  },
];

const CREATOR_POST_BUILD_CHIPS = [
  { label: "Make 15% larger", prompt: "Scale the overall design up by 15% while keeping all proportions and connections clean." },
  { label: "Cobalt blue finish", prompt: "Change the main body finish to glossy cobalt blue (#1D5FB8) with brushed aluminum accents." },
  { label: "Add more detail", prompt: "Add subtle chamfered accents and extra realistic surface details to make it look like a showroom product." },
];

const POST_BUILD_CHIPS = [
  { label: "+0.5 mm walls", prompt: "Increase wall thickness by 0.5 mm for stronger FDM rigidity." },
  { label: "2 mm top fillets", prompt: "Add smooth 2 mm fillets to the top edges." },
  { label: "Switch to PETG", prompt: "Change material to PETG for improved heat resistance." },
];

export function AiAssistantPanel({
  projectId,
  projectName,
  projectDescription,
  projectUnits,
  projectProcess,
  onRunCadBuild,
  onPersistMessage,
  onSaveCadIrDraft,
  onResetChat,
}: AiAssistantPanelProps) {
  const studioMode = useWorkspaceStore((s) => s.studioMode);
  const cadIr = useWorkspaceStore((s) => s.cadIr);
  const cadqueryScript = useWorkspaceStore((s) => s.cadqueryScript);
  const interpretation = useWorkspaceStore((s) => s.interpretation);
  const approvedAssumptions = useWorkspaceStore((s) => s.approvedAssumptions);
  const clarificationAnswers = useWorkspaceStore((s) => s.clarificationAnswers);
  const referenceImageAnalysis = useWorkspaceStore((s) => s.referenceImageAnalysis);
  const messages = useWorkspaceStore((s) => s.messages);
  const jobStatus = useWorkspaceStore((s) => s.jobStatus);
  const jobError = useWorkspaceStore((s) => s.jobError);
  const selectedComponentKey = useWorkspaceStore((s) => s.selectedComponentKey);

  const setInterpretation = useWorkspaceStore((s) => s.setInterpretation);
  const setApprovedAssumption = useWorkspaceStore((s) => s.setApprovedAssumption);
  const setClarificationAnswer = useWorkspaceStore((s) => s.setClarificationAnswer);
  const selectComponent = useWorkspaceStore((s) => s.selectComponent);
  const addMessage = useWorkspaceStore((s) => s.addMessage);
  const setCadIr = useWorkspaceStore((s) => s.setCadIr);
  const setCadqueryScript = useWorkspaceStore((s) => s.setCadqueryScript);
  const setObjectInteractions = useWorkspaceStore((s) => s.setObjectInteractions);
  const setJobStatus = useWorkspaceStore((s) => s.setJobStatus);

  const draftStorageKey = projectId ? `formfactor:draft:${projectId}` : null;
  const initialDraft = (projectDescription || "").trim();
  const [promptInput, setPromptInput] = useState(initialDraft);
  const prefilledRef = useRef(Boolean(initialDraft));
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const scrollBodyRef = useRef<HTMLDivElement | null>(null);
  const [units, setUnits] = useState<UnitSystem>(projectUnits);
  const [profileCode, setProfileCode] = useState<string>(
    projectProcess === "sla"
      ? "sla_desktop_145"
      : projectProcess === "cnc"
        ? "cnc_3axis_framework"
        : "fdm_large_300"
  );

  // Restore any unsent prompt draft, checked assumptions, or clarification answers on refresh
  useEffect(() => {
    if (!draftStorageKey) return;
    try {
      const raw = window.sessionStorage.getItem(draftStorageKey);
      if (!raw) return;
      const saved = JSON.parse(raw) as {
        promptInput?: string;
        approvedAssumptions?: Record<string, string>;
        clarificationAnswers?: Record<string, string>;
      };
      if (saved.promptInput && saved.promptInput.trim()) {
        setPromptInput(saved.promptInput);
        prefilledRef.current = true;
      }
      if (saved.approvedAssumptions && Object.keys(saved.approvedAssumptions).length > 0) {
        useWorkspaceStore.setState({ approvedAssumptions: saved.approvedAssumptions });
      }
      if (saved.clarificationAnswers && Object.keys(saved.clarificationAnswers).length > 0) {
        useWorkspaceStore.setState({ clarificationAnswers: saved.clarificationAnswers });
      }
    } catch {
      // ignore storage errors
    }
  }, [draftStorageKey]);

  // Persist unsent draft & Stage 2 checkbox/answer inputs locally across accidental refreshes
  useEffect(() => {
    if (!draftStorageKey) return;
    try {
      window.sessionStorage.setItem(
        draftStorageKey,
        JSON.stringify({
          promptInput,
          approvedAssumptions,
          clarificationAnswers,
        })
      );
    } catch {
      // ignore storage errors
    }
  }, [draftStorageKey, promptInput, approvedAssumptions, clarificationAnswers]);

  // Auto-resize composer textarea cleanly up to 180px
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(Math.max(el.scrollHeight, 64), 180)}px`;
  }, [promptInput]);

  // Scroll conversation to bottom when new messages or Stage 2 spec review arrive
  useEffect(() => {
    const el = scrollBodyRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [messages.length, interpretation]);

  // Auto-populate prompt & engineering defaults when project loads on a fresh workspace
  useEffect(() => {
    setUnits(projectUnits);
    setProfileCode(
      projectProcess === "sla"
        ? "sla_desktop_145"
        : projectProcess === "cnc"
          ? "cnc_3axis_framework"
          : "fdm_large_300"
    );
  }, [projectUnits, projectProcess]);

  useEffect(() => {
    const desc = (projectDescription || "").trim();
    if (!prefilledRef.current && desc && messages.length === 0 && !cadIr) {
      setPromptInput(desc);
      prefilledRef.current = true;
    }
  }, [projectDescription, messages.length, cadIr]);
  const [refImageName, setRefImageName] = useState<string | null>(null);
  const [refImageBase64, setRefImageBase64] = useState<string | null>(null);
  const [refImageMime, setRefImageMime] = useState<
    "image/png" | "image/jpeg" | "image/webp" | null
  >(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const isBusy = [
    "interpreting",
    "planning",
    "generating",
    "validating",
    "correcting",
  ].includes(jobStatus);

  function handleImageSelect(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!["image/png", "image/jpeg", "image/webp"].includes(file.type)) {
      setJobStatus("failed", "Reference image must be PNG, JPEG, or WebP.");
      return;
    }
    if (file.size > 4.5 * 1024 * 1024) {
      setJobStatus("failed", "Reference image must be under 4.5 MB.");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || "");
      const base64 = result.includes(",") ? result.split(",")[1] : result;
      setRefImageName(file.name);
      setRefImageBase64(base64);
      setRefImageMime(file.type as "image/png" | "image/jpeg" | "image/webp");
      setJobStatus("idle", null);
    };
    reader.readAsDataURL(file);
  }

  async function handleInterpretOrModify(e: React.FormEvent) {
    e.preventDefault();
    const text = promptInput.trim();
    if (!text || isBusy) return;

    const userContent =
      (cadIr || cadqueryScript) && selectedComponentKey
        ? `[Component: ${selectedComponentKey}] ${text}`
        : text;
    addMessage({ role: "user", content: userContent });
    void onPersistMessage?.({ role: "user", content: userContent });
    setPromptInput("");

    // Engine v3 conversational modification path when a parametric CadQuery script is active
    if (cadqueryScript) {
      setJobStatus("planning", null);
      try {
        const selectedProfile = MANUFACTURING_PROFILES.find((p) => p.code === profileCode);
        const productName = cadIr?.product_name || projectName || "FormFactor Assembly";
        const category = cadIr?.category || "parametric_product";
        const res = await postStreamingJson("/api/ai/plan", {
          mode: "modify_v3",
          currentScript: cadqueryScript,
          productName,
          category,
          instruction: text,
          selectedComponentKey,
          builtComponents: useWorkspaceStore.getState().builtComponents,
        });
        const data = res.data;
        if (!res.ok || typeof data.cadqueryScript !== "string") {
          throw new Error(String(data.error || `Modification failed (HTTP ${res.status})`));
        }
        const nextScript = data.cadqueryScript;
        const nextModelId = typeof data.modelId === "string" ? data.modelId : null;
        setCadqueryScript(nextScript);
        if (Array.isArray(data.interactions)) {
          setObjectInteractions(data.interactions);
        }
        const editMsg = `Updated FormFactor Engine v3 parametric CadQuery script (${typeof data.summary === "string" ? data.summary : "applied engineering changes"}). Rebuilding B-Rep solids & DFM validation…`;
        addMessage({
          role: "assistant",
          modelId: nextModelId,
          content: editMsg,
        });
        void onPersistMessage?.({
          role: "assistant",
          modelId: nextModelId,
          content: editMsg,
        });
        await onRunCadBuild({
          cadqueryScript: nextScript,
          productName: typeof data.productName === "string" ? data.productName : productName,
          category: typeof data.category === "string" ? data.category : category,
          manufacturingProcess:
            cadIr?.manufacturing_process ?? selectedProfile?.process ?? projectProcess,
          profileCode: cadIr?.profile_code ?? profileCode,
          displayUnits: cadIr?.display_units ?? units,
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Failed to modify CAD design.";
        setJobStatus("failed", msg);
        addMessage({ role: "system", content: `Error: ${msg}` });
      }
      return;
    }

    // Legacy CAD IR conversational modification fallback (for older projects without v3 scripts)
    if (cadIr) {
      setJobStatus("planning", null);
      try {
        const res = await postStreamingJson("/api/ai/plan", {
          mode: "modify",
          currentCadIr: cadIr,
          instruction: text,
          selectedComponentKey,
          builtComponents: useWorkspaceStore.getState().builtComponents,
        });
        const data = res.data;
        if (!res.ok) {
          throw new Error(String(data.error || `Modification failed (HTTP ${res.status})`));
        }
        const nextIr = data.cadIr as NonNullable<typeof cadIr>;
        const nextModelId = typeof data.modelId === "string" ? data.modelId : null;
        setCadIr(nextIr, true);
        void onSaveCadIrDraft?.(`AI edit: ${text.slice(0, 60)}`);
        const editMsg = `Updated CAD IR (${nextIr.components.length} components). Triggering OpenCascade B-Rep rebuild & DFM validation…`;
        addMessage({
          role: "assistant",
          modelId: nextModelId,
          content: editMsg,
        });
        void onPersistMessage?.({
          role: "assistant",
          modelId: nextModelId,
          content: editMsg,
        });
        await onRunCadBuild(nextIr);
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Failed to modify CAD design.";
        setJobStatus("failed", msg);
        addMessage({ role: "system", content: `Error: ${msg}` });
      }
      return;
    }

    // Otherwise run Stage 1 & 2 Intent Interpretation (+ real Bedrock vision if reference image uploaded)
    setJobStatus("interpreting", null);
    try {
      const selectedProfile = MANUFACTURING_PROFILES.find((p) => p.code === profileCode);
      const res = await postStreamingJson("/api/ai/interpret", {
        description: text,
        preferredUnits: units,
        preferredProcess: selectedProfile?.process ?? projectProcess,
        conversationHistory: messages
          .filter((m) => m.role === "user" || m.role === "assistant")
          .map((m) => ({ role: m.role as "user" | "assistant", content: m.content })),
        referenceImageBase64: refImageBase64 ?? undefined,
        referenceImageMimeType: refImageMime ?? undefined,
      });
      const data = res.data;
      if (!res.ok) {
        throw new Error(String(data.error || `Interpretation failed (HTTP ${res.status})`));
      }

      const nextInterpretation = data.interpretation as NonNullable<typeof interpretation>;
      const nextRefAnalysis =
        typeof data.referenceImageAnalysis === "string" ? data.referenceImageAnalysis : null;

      setInterpretation(nextInterpretation, nextRefAnalysis);
      setJobStatus(
        nextInterpretation.ready_for_cad_plan ? "idle" : "awaiting_clarification",
        null
      );

      const modelTag = data.visionModelId
        ? `${String(data.modelId)} + ${String(data.visionModelId)}`
        : typeof data.modelId === "string"
          ? data.modelId
          : null;

      addMessage({
        role: "assistant",
        modelId: modelTag,
        content: nextInterpretation.assistant_reply,
      });
      void onPersistMessage?.({
        role: "assistant",
        modelId: modelTag,
        content: nextInterpretation.assistant_reply,
        structuredData: {
          interpretation: nextInterpretation,
          referenceImageAnalysis: nextRefAnalysis,
        },
      });

      // Clear attached reference photo after analysis
      setRefImageName(null);
      setRefImageBase64(null);
      setRefImageMime(null);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Intent interpretation failed.";
      setJobStatus("failed", msg);
      addMessage({ role: "system", content: `Error: ${msg}` });
    }
  }

  async function handleGenerateCadPlan() {
    if (!interpretation || isBusy) return;
    setJobStatus("planning", null);
    try {
      const selectedProfile = MANUFACTURING_PROFILES.find((p) => p.code === profileCode);
      const res = await postStreamingJson("/api/ai/plan", {
        mode: "generate_v3",
        specification: interpretation,
        approvedAssumptions,
        userAnswers: clarificationAnswers,
        profileCode,
      });
      const data = res.data;
      if (!res.ok || typeof data.cadqueryScript !== "string") {
        throw new Error(String(data.error || `CAD planning failed (HTTP ${res.status})`));
      }
      const nextScript = data.cadqueryScript;
      const nextProductName =
        typeof data.productName === "string"
          ? data.productName
          : projectName || "FormFactor Assembly";
      const nextCategory =
        typeof data.category === "string" ? data.category : interpretation.category;
      const nextModelId = typeof data.modelId === "string" ? data.modelId : null;
      setCadqueryScript(nextScript);
      if (Array.isArray(data.interactions)) {
        setObjectInteractions(data.interactions);
      }
      const planMsg = `Authored FormFactor Engine v3 parametric CadQuery assembly for ${nextProductName}. Executing inside AST-verified OpenCascade B-Rep sandbox…`;
      addMessage({
        role: "assistant",
        modelId: nextModelId,
        content: planMsg,
      });
      void onPersistMessage?.({
        role: "assistant",
        modelId: nextModelId,
        content: planMsg,
      });
      await onRunCadBuild({
        cadqueryScript: nextScript,
        productName: nextProductName,
        category: nextCategory,
        manufacturingProcess: selectedProfile?.process ?? projectProcess,
        profileCode,
        displayUnits: units,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to generate CAD plan.";
      setJobStatus("failed", msg);
      addMessage({ role: "system", content: `Error: ${msg}` });
    }
  }

  return (
    <aside className="h-full flex flex-col border-r border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)] overflow-hidden">
      {/* Header + Real Job Status Indicator */}
      <div className="px-3.5 py-2.5 border-b border-[var(--border-subtle)] flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs font-tech font-semibold">
          <Cpu className="w-3.5 h-3.5 text-[#FF7139]" aria-hidden="true" />
          <span>AI DESIGN ASSISTANT</span>
        </div>
        <div className="flex items-center gap-1.5">
          {onResetChat && (messages.length > 0 || interpretation) && (
            <button
              type="button"
              disabled={isBusy}
              title="Restart conversation"
              onClick={async () => {
                await onResetChat();
                if (draftStorageKey) {
                  try {
                    window.sessionStorage.removeItem(draftStorageKey);
                  } catch {
                    // ignore
                  }
                }
                setPromptInput((projectDescription || "").trim());
                prefilledRef.current = Boolean((projectDescription || "").trim());
              }}
              className="p-1 border border-[var(--border-subtle)] text-[var(--text-muted)] hover:text-[#FF7139] hover:border-[#FF7139] disabled:opacity-40 transition-colors cursor-pointer disabled:cursor-not-allowed"
            >
              <RotateCcw className="w-3 h-3" aria-hidden="true" />
            </button>
          )}
          <span
            className="px-1.5 py-0.5 text-[10px] font-tech uppercase font-semibold border"
            style={{
              borderColor:
                jobStatus === "failed"
                  ? "#D94B45"
                  : jobStatus === "completed"
                    ? "#267A61"
                    : isBusy
                      ? "#FF7139"
                      : "var(--border-subtle)",
              color:
                jobStatus === "failed"
                  ? "#D94B45"
                  : jobStatus === "completed"
                    ? "#267A61"
                    : isBusy
                      ? "#FF7139"
                      : "var(--text-muted)",
            }}
          >
            {jobStatus.replace("_", " ")}
          </span>
        </div>
      </div>

      {/* Config Strip (Units + Process Profile) */}
      <div className="px-3 py-2 border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)] grid grid-cols-12 gap-2 text-xs font-tech">
        <select
          aria-label="Display Units"
          value={units}
          onChange={(e) => setUnits(e.target.value as UnitSystem)}
          className="col-span-4 px-2 py-1 border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)]"
        >
          <option value="mm">mm</option>
          <option value="cm">cm</option>
          <option value="in">in</option>
        </select>
        <select
          aria-label="Manufacturing Profile"
          value={profileCode}
          onChange={(e) => setProfileCode(e.target.value)}
          className="col-span-8 px-2 py-1 border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)]"
        >
          {MANUFACTURING_PROFILES.map((p) => (
            <option key={p.code} value={p.code}>
              {p.name}
            </option>
          ))}
        </select>
      </div>

      {/* Scrollable Conversation & Clarification Body */}
      <div ref={scrollBodyRef} className="flex-1 overflow-y-auto p-3.5 space-y-3.5">
        {jobError && (
          <div
            role="alert"
            className="p-2.5 border border-[var(--status-failed-fg)] bg-[var(--status-failed-bg)] text-xs flex items-start gap-2"
          >
            <AlertCircle className="w-4 h-4 text-[var(--status-failed-fg)] shrink-0 mt-0.5" />
            <span className="leading-relaxed break-words">{jobError}</span>
          </div>
        )}

        {messages.length === 0 && (
          <div className="border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3.5 space-y-2.5">
            <div className="text-xs font-tech text-[#FF7139] font-semibold">
              STAGE 1 // DESCRIBE YOUR PRODUCT
            </div>
            {projectDescription ? (
              <div className="p-2.5 border border-[#FF7139] bg-[var(--bg-surface)] text-xs space-y-1">
                <div className="font-tech text-[10px] text-[#FF7139] font-semibold">
                  LOADED FROM PROJECT BRIEF{projectName ? ` (${projectName})` : ""}
                </div>
                <p className="text-[var(--text-primary)] leading-relaxed">
                  {projectDescription}
                </p>
                <p className="text-[11px] text-[var(--text-muted)]">
                  Pre-filled in the prompt box below — click <strong>Analyze Idea</strong> or refine it first.
                </p>
              </div>
            ) : (
              <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                Describe what you want to build in plain language—dimensions, materials, ports,
                joints, or detachability. You can also attach a reference photo (analyzed via
                Amazon Bedrock Nova Pro).
              </p>
            )}
            <button
              type="button"
              onClick={() =>
                setPromptInput(
                  "I want to create a modern adjustable desk lamp with a circular aluminium base (130 mm diameter), a two-joint adjustable arm, an LED head, and a USB-C charging port cutout. Total height around 320 mm."
                )
              }
              className="w-full text-left px-2.5 py-2 text-xs border border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:border-[#FF7139] text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
            >
              <span className="font-tech text-[10px] text-[#FF7139] block mb-0.5">
                LOAD PROMPT TEMPLATE
              </span>
              Adjustable desk lamp with circular base, two-joint arm, LED head &amp; USB-C
            </button>
          </div>
        )}

        {/* Chat Messages */}
        {messages.map((m) => (
          <div
            key={m.id}
            className={`p-3 border text-xs leading-relaxed ${
              m.role === "user"
                ? "border-[var(--border-strong)] bg-[var(--bg-canvas)]"
                : m.role === "system"
                  ? "border-[var(--status-failed-fg)] bg-[var(--status-failed-bg)]"
                  : "border-[var(--border-subtle)] bg-[var(--bg-surface)]"
            }`}
          >
            <div className="flex items-center justify-between gap-2 mb-1 text-[10px] font-tech text-[var(--text-muted)]">
              <span className="uppercase font-semibold">
                {m.role === "user" ? "ENGINEER" : m.role === "assistant" ? "FORMFACTOR AI" : "SYSTEM"}
              </span>
              {m.modelId && <span>{m.modelId}</span>}
            </div>
            <div className="whitespace-pre-wrap">{m.content}</div>
          </div>
        ))}

        {/* Reference Photo Analysis Readout */}
        {referenceImageAnalysis && (
          <div className="p-3 border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-xs space-y-1">
            <div className="font-tech text-[10px] text-[#FF7139] font-semibold">
              REFERENCE IMAGE OBSERVATIONS (UNMEASURED)
            </div>
            <p className="text-[var(--text-secondary)] leading-relaxed whitespace-pre-wrap">
              {referenceImageAnalysis}
            </p>
          </div>
        )}

        {/* Resume Stage 2 Spec Review if an older conversation exists without a persisted spec card */}
        {messages.length > 0 && !interpretation && !cadIr && (
          <div className="border border-[var(--border-strong)] bg-[var(--bg-canvas)] p-3 space-y-2">
            <div className="text-[10px] font-tech font-semibold text-[#FF7139]">
              CONTINUE FROM CONVERSATION
            </div>
            <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
              Your conversation history is restored. Click below to regenerate the Stage 2 Spec Review card and build your 3D CAD assembly without re-typing.
            </p>
            <button
              type="button"
              disabled={isBusy}
              onClick={async () => {
                if (isBusy) return;
                const lastUserMsg = [...messages].reverse().find((m) => m.role === "user");
                const seedText =
                  lastUserMsg?.content || (projectDescription || projectName || "").trim();
                if (!seedText) return;
                setJobStatus("interpreting", null);
                try {
                  const selectedProfile = MANUFACTURING_PROFILES.find(
                    (p) => p.code === profileCode
                  );
                  const res = await postStreamingJson("/api/ai/interpret", {
                    description: seedText,
                    preferredUnits: units,
                    preferredProcess: selectedProfile?.process ?? projectProcess,
                    conversationHistory: messages
                      .filter((m) => m.role === "user" || m.role === "assistant")
                      .map((m) => ({
                        role: m.role as "user" | "assistant",
                        content: m.content,
                      })),
                  });
                  const data = res.data;
                  if (!res.ok) {
                    throw new Error(String(data.error || `Failed (HTTP ${res.status})`));
                  }
                  const nextInterpretation = data.interpretation as ProductInterpretation;
                  setInterpretation(nextInterpretation, null);
                  setJobStatus(
                    nextInterpretation.ready_for_cad_plan
                      ? "idle"
                      : "awaiting_clarification",
                    null
                  );
                  const modelTag = typeof data.modelId === "string" ? data.modelId : null;
                  addMessage({
                    role: "assistant",
                    modelId: modelTag,
                    content: nextInterpretation.assistant_reply,
                  });
                  void onPersistMessage?.({
                    role: "assistant",
                    modelId: modelTag,
                    content: nextInterpretation.assistant_reply,
                    structuredData: {
                      interpretation: nextInterpretation,
                      referenceImageAnalysis: null,
                    },
                  });
                } catch (err) {
                  const msg =
                    err instanceof Error ? err.message : "Failed to resume spec review.";
                  setJobStatus("failed", msg);
                  addMessage({ role: "system", content: `Error: ${msg}` });
                }
              }}
              className="w-full py-2 text-xs font-semibold bg-[#FF7139] text-[#171A1F] hover:bg-[#E85E27] disabled:opacity-50 flex items-center justify-center gap-1.5 cursor-pointer"
            >
              {isBusy ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Sparkles className="w-3.5 h-3.5" />
              )}
              <span>Resume Spec Review &amp; Continue</span>
            </button>
          </div>
        )}

        {/* Stage 2: Confirmed Specs vs. Assumptions Requiring Approval vs. Questions */}
        {interpretation && !cadIr && (
          <div className="border border-[var(--border-strong)] bg-[var(--bg-canvas)] p-3.5 space-y-3.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-tech font-semibold text-[#FF7139]">
                STAGE 2 // SPEC REVIEW
              </span>
              <span className="text-[10px] font-tech text-[var(--text-muted)]">
                {interpretation.category}
              </span>
            </div>

            {/* Confirmed Requirements */}
            <div className="space-y-1">
              <div className="text-[10px] font-tech font-semibold text-[#267A61]">
                CONFIRMED REQUIREMENTS
              </div>
              <ul className="text-xs text-[var(--text-secondary)] space-y-1 list-disc pl-4">
                {[
                  ...interpretation.confirmed_requirements.dimensions,
                  ...interpretation.confirmed_requirements.components,
                  ...interpretation.confirmed_requirements.materials,
                  ...interpretation.confirmed_requirements.functional_requirements,
                ]
                  .slice(0, 8)
                  .map((req, idx) => (
                    <li key={idx}>{req}</li>
                  ))}
              </ul>
            </div>

            {/* Engineering Assumptions (Require Explicit Approval) */}
            {interpretation.engineering_assumptions.length > 0 && (
              <div className="space-y-2 pt-2 border-t border-[var(--border-subtle)]">
                <div className="text-[10px] font-tech font-semibold text-[var(--status-warning-fg)]">
                  PROPOSED ASSUMPTIONS (APPROVE BEFORE BUILD)
                </div>
                {interpretation.engineering_assumptions.map((a) => {
                  const isApproved = Boolean(approvedAssumptions[a.id]);
                  return (
                    <label
                      key={a.id}
                      className="flex items-start gap-2 p-2 border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-xs cursor-pointer"
                    >
                      <input
                        type="checkbox"
                        checked={isApproved}
                        onChange={(e) =>
                          setApprovedAssumption(
                            a.id,
                            e.target.checked ? `${a.proposed_value} ${a.unit ?? ""}`.trim() : null
                          )
                        }
                        className="mt-0.5 accent-[#FF7139]"
                      />
                      <span className="flex-1">
                        <strong className="font-medium">{a.topic}:</strong>{" "}
                        <span className="font-tech text-[#FF7139]">
                          {a.proposed_value} {a.unit ?? ""}
                        </span>
                        <span className="block text-[11px] text-[var(--text-muted)] mt-0.5">
                          {a.rationale}
                        </span>
                      </span>
                    </label>
                  );
                })}
              </div>
            )}

            {/* Clarification Questions */}
            {interpretation.clarification_questions.length > 0 && (
              <div className="space-y-2.5 pt-2 border-t border-[var(--border-subtle)]">
                <div className="text-[10px] font-tech font-semibold text-[var(--text-primary)]">
                  CLARIFICATION QUESTIONS
                </div>
                {interpretation.clarification_questions.map((q) => (
                  <div key={q.id} className="space-y-1.5">
                    <div className="text-xs font-medium">{q.question}</div>
                    {q.suggested_options.length > 0 && (
                      <div className="flex flex-wrap gap-1">
                        {q.suggested_options.map((opt) => (
                          <button
                            key={opt}
                            type="button"
                            onClick={() => setClarificationAnswer(q.id, opt)}
                            className="px-2 py-0.5 text-[11px] font-tech border transition-colors cursor-pointer"
                            style={{
                              borderColor:
                                clarificationAnswers[q.id] === opt
                                  ? "#FF7139"
                                  : "var(--border-subtle)",
                              color:
                                clarificationAnswers[q.id] === opt
                                  ? "#FF7139"
                                  : "var(--text-secondary)",
                            }}
                          >
                            {opt}
                          </button>
                        ))}
                      </div>
                    )}
                    <input
                      type="text"
                      value={clarificationAnswers[q.id] ?? ""}
                      onChange={(e) => setClarificationAnswer(q.id, e.target.value)}
                      placeholder="Enter specification or select option above"
                      className="w-full px-2.5 py-1.5 text-xs border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)]"
                    />
                  </div>
                ))}
              </div>
            )}

            <button
              type="button"
              disabled={isBusy}
              onClick={handleGenerateCadPlan}
              className="w-full py-2.5 text-xs font-semibold bg-[#FF7139] text-[#171A1F] hover:bg-[#E85E27] disabled:opacity-50 flex items-center justify-center gap-2 cursor-pointer"
            >
              {isBusy ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Sparkles className="w-3.5 h-3.5" />
              )}
              <span>Approve Spec &amp; Generate Parametric CAD</span>
            </button>
          </div>
        )}

        {/* Quick Rebuild B-Rep Action when CAD IR or Engine v3 script exists */}
        {(cadIr || cadqueryScript) && (
          <div className="border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3 space-y-2">
            <div className="flex items-center justify-between text-[11px] font-tech">
              <span className="text-[var(--text-secondary)]">
                {cadqueryScript
                  ? `ENGINE v3 // ${cadIr ? `${cadIr.components.length} PART(S)` : "CADQUERY SCRIPT"}`
                  : `ACTIVE IR: ${cadIr?.components.length ?? 0} PART(S)`}
              </span>
              {selectedComponentKey && (
                <span className="text-[#FF7139]">TARGET: {selectedComponentKey}</span>
              )}
            </div>
            <button
              type="button"
              disabled={isBusy}
              onClick={() => onRunCadBuild()}
              className="w-full py-2 text-xs font-semibold bg-[#FF7139] text-[#171A1F] hover:bg-[#E85E27] disabled:opacity-50 flex items-center justify-center gap-1.5 cursor-pointer"
            >
              {isBusy ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Play className="w-3.5 h-3.5" />
              )}
              <span>Build B-Rep Solids &amp; Run Validation</span>
            </button>
          </div>
        )}
      </div>

      {/* Upgraded Unified AI Prompt Composer */}
      <form
        onSubmit={handleInterpretOrModify}
        className="p-3 border-t border-[var(--border-subtle)] bg-[var(--bg-canvas)] space-y-2"
      >
        {/* Contextual Quick-Action Chips */}
        <div className="flex flex-wrap items-center gap-1.5">
          {cadIr || cadqueryScript
            ? (studioMode === "creator" ? CREATOR_POST_BUILD_CHIPS : POST_BUILD_CHIPS).map((chip) => (
                <button
                  key={chip.label}
                  type="button"
                  disabled={isBusy}
                  onClick={() => {
                    setPromptInput(chip.prompt);
                    textareaRef.current?.focus();
                  }}
                  className="px-2 py-0.5 text-[10px] font-tech border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[#FF7139] hover:text-[#FF7139] disabled:opacity-40 transition-colors cursor-pointer"
                >
                  {chip.label}
                </button>
              ))
            : messages.length === 0
              ? STAGE1_PRESETS.map((preset) => (
                  <button
                    key={preset.label}
                    type="button"
                    disabled={isBusy}
                    onClick={() => {
                      setPromptInput(preset.prompt);
                      textareaRef.current?.focus();
                    }}
                    className="px-2 py-0.5 text-[10px] font-tech border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[#FF7139] hover:text-[#FF7139] disabled:opacity-40 transition-colors cursor-pointer"
                  >
                    {preset.label}
                  </button>
                ))
              : null}
        </div>

        {/* Unified Composer Surface with Focus Ring */}
        <div className="border border-[var(--border-strong)] bg-[var(--bg-surface)] focus-within:border-[#FF7139] transition-colors">
          {/* Active Scope / Reference Image Context Strip */}
          {(selectedComponentKey || refImageName) && (
            <div className="px-2.5 pt-2 flex flex-wrap items-center gap-1.5">
              {cadIr && selectedComponentKey && (
                <span className="inline-flex items-center gap-1.5 px-2 py-0.5 text-[10px] font-tech font-semibold border border-[#FF7139] bg-[var(--bg-canvas)] text-[#FF7139]">
                  <span>PART: {selectedComponentKey}</span>
                  <button
                    type="button"
                    title="Switch to full assembly"
                    onClick={() => selectComponent(null)}
                    className="hover:text-[var(--text-primary)] cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </span>
              )}
              {refImageName && (
                <span className="inline-flex items-center gap-1.5 px-2 py-0.5 text-[10px] font-tech font-semibold border border-[#FF7139] bg-[var(--bg-canvas)] text-[#FF7139] max-w-full">
                  <span className="truncate">REF: {refImageName}</span>
                  <button
                    type="button"
                    title="Remove reference image"
                    onClick={() => {
                      setRefImageName(null);
                      setRefImageBase64(null);
                      setRefImageMime(null);
                    }}
                    className="hover:text-[var(--text-primary)] cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </span>
              )}
            </div>
          )}

          <textarea
            ref={textareaRef}
            rows={3}
            value={promptInput}
            onChange={(e) => setPromptInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                if (promptInput.trim() && !isBusy) {
                  void handleInterpretOrModify(e as unknown as React.FormEvent);
                }
              }
            }}
            placeholder={
              cadIr
                ? selectedComponentKey
                  ? `Describe changes for ${selectedComponentKey} (e.g. "Make 15% wider" or "Add 4 mm mounting bore")…`
                  : 'Iterate on the assembly (e.g. "Add ventilation slots", "Thicken walls to 2.8 mm")…'
                : "Describe your product, target dimensions, material, and mounting/port needs…"
            }
            className="w-full px-3 pt-2.5 pb-1.5 text-[13px] leading-relaxed bg-transparent text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none resize-none"
          />

          {/* Integrated Composer Action Bar */}
          <div className="px-2.5 pb-2 pt-1 flex items-center justify-between gap-2 border-t border-[var(--border-subtle)]">
            <div className="flex items-center gap-2 min-w-0">
              <input
                ref={fileInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                onChange={handleImageSelect}
                className="hidden"
              />
              <button
                type="button"
                disabled={isBusy || Boolean(cadIr)}
                onClick={() => fileInputRef.current?.click()}
                title="Attach a reference image (analyzed via Bedrock Nova Pro)"
                className="inline-flex items-center gap-1.5 px-2 py-1 text-[11px] font-tech border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--text-secondary)] hover:border-[#FF7139] hover:text-[var(--text-primary)] disabled:opacity-40 transition-colors cursor-pointer disabled:cursor-not-allowed"
              >
                <ImagePlus className="w-3.5 h-3.5" />
                <span>Photo</span>
              </button>
              <span className="hidden sm:inline text-[10px] font-tech text-[var(--text-muted)] truncate">
                Enter to send · Shift+Enter newline
              </span>
            </div>

            <button
              type="submit"
              disabled={isBusy || !promptInput.trim()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-[#FF7139] text-[#171A1F] hover:bg-[#E85E27] disabled:opacity-40 transition-colors cursor-pointer disabled:cursor-not-allowed shrink-0"
            >
              {isBusy ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : cadIr ? (
                <Wrench className="w-3.5 h-3.5" />
              ) : (
                <Send className="w-3.5 h-3.5" />
              )}
              <span>{cadIr ? "Apply Edit" : "Analyze Idea"}</span>
            </button>
          </div>
        </div>
      </form>
    </aside>
  );
}
