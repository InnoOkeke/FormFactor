"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import {
  ArrowLeft,
  Check,
  Loader2,
  Redo2,
  Save,
  Undo2,
} from "lucide-react";
import { FormFactorLogo } from "@/components/brand/FormFactorLogo";
import { ThemeToggle } from "@/components/theme/ThemeToggle";
import { AiAssistantPanel } from "@/components/workspace/AiAssistantPanel";
import { CadViewport } from "@/components/workspace/CadViewport";
import { EngineeringPropertiesPanel } from "@/components/workspace/EngineeringPropertiesPanel";
import { getBackendClient, isBackendConfigured } from "@/lib/amplify-client";
import { postStreamingJson } from "@/lib/client-stream";
import type { ProjectRecord } from "@/lib/database.types";
import { useWorkspaceStore } from "@/store/workspace-store";

type MobilePane = "assistant" | "viewport" | "properties";

export default function ProjectWorkspacePage() {
  const params = useParams<{ projectId: string }>();
  const router = useRouter();
  const projectId = params.projectId;

  const [project, setProject] = useState<ProjectRecord | null>(null);
  const [designId, setDesignId] = useState<string | null>(null);
  const [conversationId, setConversationId] = useState<string | null>(null);
  const designIdRef = useRef<string | null>(null);
  const conversationIdRef = useRef<string | null>(null);
  const allConversationIdsRef = useRef<string[]>([]);
  const ensurePromiseRef = useRef<Promise<{ designId: string | null; conversationId: string | null }> | null>(null);
  const [loadingProject, setLoadingProject] = useState(true);
  const [savingNotice, setSavingNotice] = useState<string | null>(null);
  const [hasSavedInCloud, setHasSavedInCloud] = useState(false);
  const [mobilePane, setMobilePane] = useState<MobilePane>("viewport");
  const [stlTolerance, setStlTolerance] = useState(0.05);
  const [includeDxf, setIncludeDxf] = useState(false);

  const cadIr = useWorkspaceStore((s) => s.cadIr);
  const cadqueryScript = useWorkspaceStore((s) => s.cadqueryScript);
  const studioMode = useWorkspaceStore((s) => s.studioMode);
  const setStudioMode = useWorkspaceStore((s) => s.setStudioMode);
  const files = useWorkspaceStore((s) => s.files);
  const glbDataUrl = useWorkspaceStore((s) => s.glbDataUrl);
  const undoStack = useWorkspaceStore((s) => s.undoStack);
  const redoStack = useWorkspaceStore((s) => s.redoStack);
  const activeVersionNumber = useWorkspaceStore((s) => s.activeVersionNumber);
  const undo = useWorkspaceStore((s) => s.undo);
  const redo = useWorkspaceStore((s) => s.redo);
  const setJobStatus = useWorkspaceStore((s) => s.setJobStatus);
  const setGlbDataUrl = useWorkspaceStore((s) => s.setGlbDataUrl);
  const setBuildOutput = useWorkspaceStore((s) => s.setBuildOutput);
  const addMessage = useWorkspaceStore((s) => s.addMessage);
  const saveVersionSnapshot = useWorkspaceStore((s) => s.saveVersionSnapshot);
  const setCadIr = useWorkspaceStore((s) => s.setCadIr);
  const setCadqueryScript = useWorkspaceStore((s) => s.setCadqueryScript);
  const setObjectInteractions = useWorkspaceStore((s) => s.setObjectInteractions);
  const resetWorkspace = useWorkspaceStore((s) => s.resetWorkspace);

  // Automatically resolve a short-lived presigned S3 URL for the OpenCascade GLB preview
  // both right after cloud builds and when reopening/refreshing a saved project.
  useEffect(() => {
    if (glbDataUrl) return;
    const glbFile = files.find((f) => f.format === "glb");
    if (!glbFile) return;

    if (glbFile.base64_data) {
      setGlbDataUrl(`data:model/gltf-binary;base64,${glbFile.base64_data}`);
      return;
    }
    if (!glbFile.s3_key) return;

    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/files/presign", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            s3Key: glbFile.s3_key,
            filename: glbFile.filename,
            inline: true,
          }),
        });
        if (!res.ok) return;
        const data = (await res.json()) as { url?: string };
        if (!cancelled && data.url) {
          setGlbDataUrl(data.url);
        }
      } catch {
        // Viewport gracefully falls back to CAD IR preview if presign fails
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [files, glbDataUrl, setGlbDataUrl]);

  // Load persisted project + latest design version from Amplify Gen 3 Postgres
  useEffect(() => {
    let active = true;
    resetWorkspace();

    async function load() {
      if (!isBackendConfigured()) {
        if (active) setLoadingProject(false);
        return;
      }
      try {
        const backend = getBackendClient();
        const { data: sessionData } = await backend.auth.getSession();
        if (!sessionData?.session?.user) {
          router.replace("/auth?mode=signin");
          return;
        }

        const { data: proj, error: projErr } = await backend
          .from("projects")
          .select("*")
          .eq("id", projectId)
          .single();

        if (projErr || !proj) {
          if (active) setLoadingProject(false);
          return;
        }
        if (active) setProject(proj as ProjectRecord);

        // Fetch ALL designs for this project so no earlier messages or versions are ever orphaned
        const { data: designs } = await backend
          .from("designs")
          .select("*")
          .eq("project_id", projectId)
          .order("created_at", { ascending: true });

        const designList = (designs as Array<{ id: string }> | null) ?? [];
        const primaryDesign = designList[0];
        if (primaryDesign) {
          const allDesignIds = designList.map((d) => d.id);
          designIdRef.current = primaryDesign.id;
          if (active) setDesignId(primaryDesign.id);

          const [{ data: latestVersions }, { data: convRows }] = await Promise.all([
            backend
              .from("design_versions")
              .select("*")
              .in("design_id", allDesignIds)
              .order("created_at", { ascending: false })
              .limit(15),
            backend
              .from("conversations")
              .select("id")
              .in("design_id", allDesignIds)
              .order("created_at", { ascending: true }),
          ]);

          const convList = (convRows as Array<{ id: string }> | null) ?? [];
          const primaryConv = convList[0];
          allConversationIdsRef.current = convList.map((c) => c.id);
          if (primaryConv && active) {
            conversationIdRef.current = primaryConv.id;
            setConversationId(primaryConv.id);
            const { data: msgRows } = await backend
              .from("conversation_messages")
              .select("id, role, content, model_id, structured_data, created_at")
              .in("conversation_id", allConversationIdsRef.current)
              .order("created_at", { ascending: true })
              .limit(200);
            if (active && msgRows && msgRows.length > 0) {
              const typedMsgs = msgRows as Array<{
                id: string;
                role: "user" | "assistant" | "system";
                content: string;
                model_id: string | null;
                structured_data: {
                  interpretation?: ReturnType<typeof useWorkspaceStore.getState>["interpretation"];
                  referenceImageAnalysis?: string | null;
                } | null;
                created_at: string;
              }>;
              // Restore the most recent persisted Stage 2 interpretation so refreshing keeps the Spec Review card
              let restoredInterpretation: ReturnType<typeof useWorkspaceStore.getState>["interpretation"] = null;
              let restoredRefAnalysis: string | null = null;
              for (let i = typedMsgs.length - 1; i >= 0; i--) {
                const sd = typedMsgs[i].structured_data;
                if (sd?.interpretation) {
                  restoredInterpretation = sd.interpretation;
                  restoredRefAnalysis = sd.referenceImageAnalysis ?? null;
                  break;
                }
              }

              useWorkspaceStore.setState({
                messages: typedMsgs.map((m) => ({
                  id: m.id,
                  role: m.role,
                  content: m.content,
                  modelId: m.model_id,
                  timestamp: m.created_at,
                })),
                interpretation: restoredInterpretation,
                referenceImageAnalysis: restoredRefAnalysis,
                jobStatus:
                  restoredInterpretation && !restoredInterpretation.ready_for_cad_plan
                    ? "awaiting_clarification"
                    : "idle",
              });
            }
          }

          if (active && latestVersions && latestVersions.length > 0) {
            const newest = latestVersions[0] as {
              id: string;
              cad_ir: unknown;
              version_number: number;
              bounding_box_mm: { x: number; y: number; z: number } | null;
              estimated_volume_cm3: number | null;
              estimated_mass_g: number | null;
            };
            if (newest.cad_ir && typeof newest.cad_ir === "object") {
              const rawIr = newest.cad_ir as Record<string, unknown>;
              if (
                typeof rawIr.__cadquery_script === "string" &&
                rawIr.__cadquery_script.trim()
              ) {
                setCadqueryScript(rawIr.__cadquery_script);
              }
              if (Array.isArray(rawIr.__interactions)) {
                setObjectInteractions(rawIr.__interactions as Parameters<typeof setObjectInteractions>[0]);
              }
              const { __cadquery_script: _stripped, __interactions: _si, ...cleanIr } = rawIr;
              setCadIr(cleanIr as Parameters<typeof setCadIr>[0], false);
            }
            // Restore saved version snapshots & latest validation report for Definition of Done #16
            const restoredSnapshots = latestVersions
              .filter((v: Record<string, unknown>) => Boolean(v.cad_ir))
              .map((v: Record<string, unknown>) => {
                const rawSnapIr = v.cad_ir as Record<string, unknown>;
                const { __cadquery_script: _s, ...cleanSnapIr } = rawSnapIr;
                return {
                  versionNumber: Number(v.version_number),
                  savedAt: String(v.created_at),
                  summary: String(v.summary || `Revision v${v.version_number}`),
                  cadIr: cleanSnapIr as Parameters<typeof setCadIr>[0],
                  validationReport: null,
                };
              });

            const [valRes, filesRes] = await Promise.all([
              backend
                .from("validation_reports")
                .select("*")
                .eq("design_version_id", newest.id)
                .order("created_at", { ascending: false })
                .limit(1),
              backend
                .from("engineering_files")
                .select("*")
                .eq("design_version_id", newest.id)
                .order("created_at", { ascending: false }),
            ]);

            const latestVal = valRes.data?.[0] as
              | {
                  overall_status: "passed" | "failed" | "warning" | "not_checked";
                  manufacturing_process: "fdm" | "sla" | "cnc" | "injection_moulding";
                  profile_code: string;
                  engine_name: string;
                  engine_version: string;
                  summary: string;
                  checks: unknown[];
                }
              | undefined;

            const restoredFiles =
              (filesRes.data as ReturnType<typeof useWorkspaceStore.getState>["files"]) ?? [];
            const stepVerified = restoredFiles.some(
              (f) => f.format === "step" && Boolean(f.roundtrip_verified)
            );

            setHasSavedInCloud(true);
            useWorkspaceStore.setState({
              versions: restoredSnapshots,
              activeVersionNumber: newest.version_number,
              boundingBoxMm: newest.bounding_box_mm ?? null,
              estimatedVolumeCm3: newest.estimated_volume_cm3 ?? null,
              estimatedMassG: newest.estimated_mass_g ?? null,
              stepRoundtripVerified: stepVerified,
              validationReport: latestVal
                ? ({
                    overall_status: latestVal.overall_status,
                    manufacturing_process: latestVal.manufacturing_process,
                    profile_code: latestVal.profile_code,
                    engine_name: latestVal.engine_name,
                    engine_version: latestVal.engine_version,
                    summary: latestVal.summary,
                    checks: latestVal.checks,
                  } as NonNullable<ReturnType<typeof useWorkspaceStore.getState>["validationReport"]>)
                : null,
              files: restoredFiles,
            });
          }
        }
      } finally {
        if (active) setLoadingProject(false);
      }
    }

    load();
    return () => {
      active = false;
    };
  }, [projectId, resetWorkspace, router, setCadIr, setCadqueryScript, setObjectInteractions]);

  const ensureDesignAndConversation = useCallback(async () => {
    if (!isBackendConfigured() || !project) {
      return { designId: null, conversationId: null };
    }
    if (designIdRef.current && conversationIdRef.current) {
      return {
        designId: designIdRef.current,
        conversationId: conversationIdRef.current,
      };
    }
    // Deduplicate concurrent calls so user + assistant messages NEVER split across two designs/conversations
    if (ensurePromiseRef.current) {
      return ensurePromiseRef.current;
    }

    const work = (async () => {
      const backend = getBackendClient();
      let dId = designIdRef.current;
      if (!dId) {
        // Always check Postgres first before inserting
        const { data: existingDesigns } = await backend
          .from("designs")
          .select("id")
          .eq("project_id", project.id)
          .order("created_at", { ascending: true })
          .limit(1);
        dId = (existingDesigns?.[0] as { id: string } | undefined)?.id ?? null;

        if (!dId) {
          const state = useWorkspaceStore.getState();
          const { data: createdDesign } = await backend
            .from("designs")
            .insert({
              project_id: project.id,
              name: state.cadIr?.product_name || project.name,
              category: state.cadIr?.category || null,
            })
            .select("id")
            .single();
          dId = (createdDesign as { id: string } | null)?.id ?? null;
        }
        if (dId) {
          designIdRef.current = dId;
          setDesignId(dId);
        }
      }

      let cId = conversationIdRef.current;
      if (dId && !cId) {
        const { data: existingConvs } = await backend
          .from("conversations")
          .select("id")
          .eq("design_id", dId)
          .order("created_at", { ascending: true })
          .limit(1);
        cId = (existingConvs?.[0] as { id: string } | undefined)?.id ?? null;

        if (!cId) {
          const { data: createdConv } = await backend
            .from("conversations")
            .insert({ design_id: dId, title: project.name })
            .select("id")
            .single();
          cId = (createdConv as { id: string } | null)?.id ?? null;
        }
        if (cId) {
          conversationIdRef.current = cId;
          if (!allConversationIdsRef.current.includes(cId)) {
            allConversationIdsRef.current = [...allConversationIdsRef.current, cId];
          }
          setConversationId(cId);
        }
      }
      return { designId: dId, conversationId: cId };
    })();

    ensurePromiseRef.current = work;
    try {
      return await work;
    } finally {
      ensurePromiseRef.current = null;
    }
  }, [project]);

  const handlePersistMessage = useCallback(
    async (msg: {
      role: "user" | "assistant" | "system";
      content: string;
      modelId?: string | null;
      structuredData?: Record<string, unknown> | null;
    }) => {
      if (!isBackendConfigured() || !project) return;
      try {
        const { conversationId: cId } = await ensureDesignAndConversation();
        if (!cId) return;
        const backend = getBackendClient();
        await backend.from("conversation_messages").insert({
          conversation_id: cId,
          role: msg.role,
          content: msg.content,
          model_id: msg.modelId ?? null,
          structured_data: msg.structuredData ?? null,
        });
      } catch {
        // Non-blocking persistence: never interrupt interactive design flow
      }
    },
    [ensureDesignAndConversation, project]
  );

  const handleResetChat = useCallback(async () => {
    const convIds =
      allConversationIdsRef.current.length > 0
        ? allConversationIdsRef.current
        : conversationIdRef.current
          ? [conversationIdRef.current]
          : [];
    if (isBackendConfigured() && convIds.length > 0) {
      try {
        const backend = getBackendClient();
        await backend
          .from("conversation_messages")
          .delete()
          .in("conversation_id", convIds);
      } catch {
        // Still clear local UI state even if delete fails
      }
    }
    useWorkspaceStore.setState({
      messages: [],
      interpretation: null,
      referenceImageAnalysis: null,
      approvedAssumptions: {},
      clarificationAnswers: {},
      jobStatus: "idle",
      jobError: null,
    });
  }, []);

  const persistVersionToPostgres = useCallback(
    async (summary?: string) => {
      const state = useWorkspaceStore.getState();
      if (!state.cadIr) return;
      const snap = saveVersionSnapshot(summary);
      if (!snap) return;

      if (!isBackendConfigured() || !project) {
        setSavingNotice(`Saved v${snap.versionNumber} locally`);
        setTimeout(() => setSavingNotice(null), 2000);
        return;
      }

      try {
        const backend = getBackendClient();
        const { designId: targetDesignId } = await ensureDesignAndConversation();
        if (!targetDesignId) {
          throw new Error("Failed to resolve design record.");
        }

        // Compute conflict-free next version_number from Postgres
        const { data: latestDbVer } = await backend
          .from("design_versions")
          .select("version_number")
          .eq("design_id", targetDesignId)
          .order("version_number", { ascending: false })
          .limit(1);
        const highestDbVersion = Number(
          (latestDbVer?.[0] as { version_number?: number } | undefined)?.version_number ?? 0
        );
        const nextVersionNumber = Math.max(snap.versionNumber, highestDbVersion + 1);

        const persistedCadIrPayload = {
          ...state.cadIr,
          ...(state.cadqueryScript ? { __cadquery_script: state.cadqueryScript } : {}),
          ...(state.objectInteractions.length > 0
            ? { __interactions: state.objectInteractions }
            : {}),
        };

        const { data: versionRow, error: vErr } = await backend
          .from("design_versions")
          .insert({
            design_id: targetDesignId,
            version_number: nextVersionNumber,
            summary: snap.summary,
            units: state.cadIr.display_units,
            manufacturing_process: state.cadIr.manufacturing_process,
            profile_code: state.cadIr.profile_code,
            cad_ir_schema_version: state.cadIr.schema_version,
            cad_ir: persistedCadIrPayload,
            bounding_box_mm: state.boundingBoxMm,
            estimated_volume_cm3: state.estimatedVolumeCm3,
            estimated_mass_g: state.estimatedMassG,
          })
          .select()
          .single();

        if (vErr) throw new Error(vErr.message);

        useWorkspaceStore.setState({ activeVersionNumber: nextVersionNumber });

        const versionId = (versionRow as { id: string }).id;
        await backend
          .from("designs")
          .update({
            name: state.cadIr.product_name,
            category: state.cadIr.category,
            active_version_id: versionId,
            updated_at: new Date().toISOString(),
          })
          .eq("id", targetDesignId);

        if (state.cadIr.components.length > 0) {
          const componentRows = state.cadIr.components.map((comp) => {
            const metrics = state.builtComponents.find(
              (b) => b.stable_component_key === comp.component_key
            );
            return {
              design_version_id: versionId,
              stable_component_key: comp.component_key,
              name: comp.name,
              material_code: comp.material_code,
              parameters: {
                transform: comp.transform,
                parameters: comp.parameters,
                operations: comp.operations,
              },
              dimensions_mm: metrics?.dimensions_mm ?? null,
              volume_cm3: metrics?.volume_cm3 ?? null,
              mass_g: metrics?.mass_g ?? null,
            };
          });
          await backend.from("components").insert(componentRows);
        }

        if (state.validationReport) {
          await backend.from("validation_reports").insert({
            design_version_id: versionId,
            manufacturing_process: state.validationReport.manufacturing_process,
            profile_code: state.validationReport.profile_code,
            overall_status: state.validationReport.overall_status,
            engine_name: state.validationReport.engine_name,
            engine_version: state.validationReport.engine_version,
            checks: state.validationReport.checks,
            summary: state.validationReport.summary,
          });
        }

        if (state.files.length > 0) {
          const persistedFiles = state.files
            .filter((f) => f.s3_bucket && f.s3_key)
            .map((f) => ({
              design_version_id: versionId,
              format: f.format,
              filename: f.filename,
              s3_bucket: f.s3_bucket,
              s3_key: f.s3_key,
              content_type: f.content_type,
              byte_size: f.byte_size,
              sha256_checksum: f.sha256_checksum,
              roundtrip_verified: f.roundtrip_verified,
            }));
          if (persistedFiles.length > 0) {
            await backend.from("engineering_files").insert(persistedFiles);
          }
        }

        await backend.from("audit_logs").insert({
          action: "design_version.saved",
          resource_type: "design_version",
          resource_id: versionId,
          metadata: {
            project_id: project.id,
            version_number: snap.versionNumber,
            components: state.cadIr.components.length,
          },
        });

        setHasSavedInCloud(true);
        setSavingNotice(`Saved v${nextVersionNumber} to cloud`);
        setTimeout(() => setSavingNotice(null), 2500);
      } catch (err) {
        setSavingNotice(
          `Save error: ${err instanceof Error ? err.message : "unknown"}`
        );
      }
    },
    [ensureDesignAndConversation, project, saveVersionSnapshot]
  );

  const handleRunCadBuild = useCallback(
    async (overrideArg?: unknown) => {
      const storeState = useWorkspaceStore.getState();

      // Determine whether this build runs on Engine v3 (AST-sandboxed CadQuery script) or legacy CAD IR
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

      const activeV3Script = v3Override?.cadqueryScript ?? (!isExplicitLegacyIrOverride ? storeState.cadqueryScript : null);

      if (activeV3Script) {
        const productName =
          v3Override?.productName ||
          storeState.cadIr?.product_name ||
          project?.name ||
          "FormFactor Assembly";
        const category =
          v3Override?.category ||
          storeState.cadIr?.category ||
          "parametric_product";
        const manufacturingProcess =
          v3Override?.manufacturingProcess ||
          storeState.cadIr?.manufacturing_process ||
          project?.default_process ||
          "fdm";
        const profileCode =
          v3Override?.profileCode ||
          storeState.cadIr?.profile_code ||
          (manufacturingProcess === "sla"
            ? "sla_desktop_145"
            : manufacturingProcess === "cnc"
              ? "cnc_3axis_framework"
              : "fdm_large_300");
        const displayUnits =
          v3Override?.displayUnits ||
          storeState.cadIr?.display_units ||
          project?.default_units ||
          "mm";

        setJobStatus("generating", null);

        let persistedJobId: string | null = null;
        let resolvedDesignId = designId;
        if (isBackendConfigured() && project) {
          try {
            const ids = await ensureDesignAndConversation();
            resolvedDesignId = ids.designId;
            if (resolvedDesignId) {
              const backend = getBackendClient();
              const { data: jobRow } = await backend
                .from("cad_jobs")
                .insert({
                  design_id: resolvedDesignId,
                  job_type: "generate",
                  status: "generating",
                  started_at: new Date().toISOString(),
                  input_payload: {
                    engine_mode: "cadquery_v3",
                    product_name: productName,
                    script_chars: activeV3Script.length,
                    stl_tolerance: stlTolerance,
                    include_dxf: includeDxf,
                  },
                })
                .select("id")
                .single();
              persistedJobId = (jobRow as { id: string } | null)?.id ?? null;
            }
          } catch {
            // Proceed with CAD build even if job telemetry insert fails
          }
        }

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
              designId: resolvedDesignId ?? undefined,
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
                : validationReport?.summary || `CAD v3 build failed (HTTP ${res.status})`;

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
              content: `Engine v3 geometry/DFM check flagged an issue (${errMessage.slice(0, 140)}). Auto-repairing parametric CadQuery script (attempt ${attempt + 1}/${maxCorrectionPasses})…`,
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
            throw new Error("Engine v3 CAD build did not return geometry output.");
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

          if (persistedJobId && isBackendConfigured()) {
            const backend = getBackendClient();
            await backend
              .from("cad_jobs")
              .update({
                status: "completed",
                completed_at: new Date().toISOString(),
                updated_at: new Date().toISOString(),
                result_summary: {
                  engine_mode: "cadquery_v3",
                  step_roundtrip_verified: Boolean(finalData.stepRoundtripVerified),
                  overall_validation: finalReport?.overall_status ?? null,
                  file_count: builtFiles.length,
                  correction_attempts: correctionHistory.length,
                },
              })
              .eq("id", persistedJobId);
          }

          const doneMsg = `FormFactor Engine v3 OpenCascade build completed (${builtFiles.length} export artifacts${correctionHistory.length ? `, ${correctionHistory.length} auto-repair pass${correctionHistory.length > 1 ? "es" : ""}` : ""}). Validation: ${finalReport?.summary ?? "completed"}.`;
          addMessage({ role: "assistant", content: doneMsg });
          void handlePersistMessage({ role: "assistant", content: doneMsg });
          void persistVersionToPostgres(`Built ${builtIr.product_name}`);
        } catch (err) {
          const msg = err instanceof Error ? err.message : "CAD worker error.";
          setJobStatus("failed", msg);
          addMessage({ role: "system", content: msg });
          if (persistedJobId && isBackendConfigured()) {
            const backend = getBackendClient();
            await backend
              .from("cad_jobs")
              .update({
                status: "failed",
                error_message: msg,
                completed_at: new Date().toISOString(),
                updated_at: new Date().toISOString(),
              })
              .eq("id", persistedJobId);
          }
        }
        return;
      }

      const targetIr = (overrideArg ?? storeState.cadIr) as typeof cadIr;
      if (!targetIr) return;

      setJobStatus("generating", null);

      let persistedJobId: string | null = null;
      let resolvedDesignId = designId;
      if (isBackendConfigured() && project) {
        try {
          const ids = await ensureDesignAndConversation();
          resolvedDesignId = ids.designId;
          if (resolvedDesignId) {
            const backend = getBackendClient();
            const { data: jobRow } = await backend
              .from("cad_jobs")
              .insert({
                design_id: resolvedDesignId,
                job_type: "generate",
                status: "generating",
                started_at: new Date().toISOString(),
                input_payload: {
                  product_name: targetIr.product_name,
                  components: targetIr.components.length,
                  stl_tolerance: stlTolerance,
                  include_dxf: includeDxf,
                },
              })
              .select("id")
              .single();
            persistedJobId = (jobRow as { id: string } | null)?.id ?? null;
          }
        } catch {
          // Proceed with CAD build even if job telemetry insert fails
        }
      }

      try {
        let currentIr = targetIr;
        const maxCorrectionPasses = 2;
        const correctionHistory: Array<{ attempt: number; reason: string; modelId: string }> = [];
        let finalData: Record<string, unknown> | null = null;

        for (let attempt = 0; attempt <= maxCorrectionPasses; attempt++) {
          setJobStatus(attempt === 0 ? "generating" : "validating", null);

          // Heartbeat-streamed CAD worker call so CloudFront never times out on complex assemblies
          const res = await postStreamingJson("/api/cad/generate", {
            cadIr: currentIr,
            designId: resolvedDesignId ?? undefined,
            versionNumber: activeVersionNumber,
            stlTolerance,
            includeDxf,
            enableAutoCorrection: false,
            maxCorrectionAttempts: 0,
          });
          const data = res.data;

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
              : validationReport?.summary || `CAD generation failed (HTTP ${res.status})`;

          // Non-recoverable server/config errors should not trigger AI geometry repair
          if (res.status === 401 || res.status === 429 || res.status === 503 || attempt === maxCorrectionPasses) {
            if (res.ok && data.cadIr) {
              // Build produced real geometry + DFM report, even though validation still flagged failures
              finalData = data;
              break;
            }
            throw new Error(errMessage);
          }

          // Run discrete heartbeat-streamed AI geometry repair call via /api/ai/plan mode="correct"
          setJobStatus("correcting", null);
          addMessage({
            role: "assistant",
            content: `DFM / geometry check flagged an issue (${errMessage.slice(0, 140)}). Running AI geometry repair (attempt ${attempt + 1}/${maxCorrectionPasses})…`,
          });

          const repairRes = await postStreamingJson("/api/ai/plan", {
            mode: "correct",
            currentCadIr: currentIr,
            validationReport,
            cadEngineError: !res.ok ? errMessage : null,
            builtComponents: Array.isArray(data.components)
              ? data.components
              : useWorkspaceStore.getState().builtComponents,
            attemptNumber: attempt + 1,
          });
          const repairData = repairRes.data;
          if (!repairRes.ok || !repairData.cadIr) {
            if (res.ok && data.cadIr) {
              finalData = data;
              break;
            }
            throw new Error(
              typeof repairData.error === "string" ? repairData.error : errMessage
            );
          }

          currentIr = repairData.cadIr as NonNullable<typeof cadIr>;
          correctionHistory.push({
            attempt: attempt + 1,
            reason: errMessage,
            modelId: String(repairData.modelId ?? "ai"),
          });
        }

        if (!finalData) {
          throw new Error("CAD build did not return geometry output.");
        }

        const builtFiles = (finalData.files as ReturnType<typeof useWorkspaceStore.getState>["files"]) ?? [];
        const finalReport =
          (finalData.validationReport as ReturnType<
            typeof useWorkspaceStore.getState
          >["validationReport"]) ?? null;

        setBuildOutput({
          cadIr: finalData.cadIr as NonNullable<typeof cadIr>,
          boundingBoxMm: (finalData.boundingBoxMm as { x: number; y: number; z: number } | null) ?? null,
          estimatedVolumeCm3: (finalData.estimatedVolumeCm3 as number | null) ?? null,
          estimatedMassG: (finalData.estimatedMassG as number | null) ?? null,
          stepRoundtripVerified: Boolean(finalData.stepRoundtripVerified),
          builtComponents:
            (finalData.components as ReturnType<typeof useWorkspaceStore.getState>["builtComponents"]) ??
            [],
          validationReport: finalReport,
          files: builtFiles,
          correctionHistory,
        });

        if (persistedJobId && isBackendConfigured()) {
          const backend = getBackendClient();
          await backend
            .from("cad_jobs")
            .update({
              status: "completed",
              completed_at: new Date().toISOString(),
              updated_at: new Date().toISOString(),
              result_summary: {
                step_roundtrip_verified: Boolean(finalData.stepRoundtripVerified),
                overall_validation: finalReport?.overall_status ?? null,
                file_count: builtFiles.length,
                correction_attempts: correctionHistory.length,
              },
            })
            .eq("id", persistedJobId);
        }

        const doneMsg = `OpenCascade build completed (${builtFiles.length} export artifacts${correctionHistory.length ? `, ${correctionHistory.length} auto-repair pass${correctionHistory.length > 1 ? "es" : ""}` : ""}). Validation: ${finalReport?.summary ?? "completed"}.`;
        addMessage({ role: "assistant", content: doneMsg });
        void handlePersistMessage({ role: "assistant", content: doneMsg });
        void persistVersionToPostgres(`Built ${currentIr.product_name}`);
      } catch (err) {
        const msg = err instanceof Error ? err.message : "CAD worker error.";
        setJobStatus("failed", msg);
        addMessage({ role: "system", content: msg });
        if (persistedJobId && isBackendConfigured()) {
          const backend = getBackendClient();
          await backend
            .from("cad_jobs")
            .update({
              status: "failed",
              error_message: msg,
              completed_at: new Date().toISOString(),
              updated_at: new Date().toISOString(),
            })
            .eq("id", persistedJobId);
        }
      }
    },
    [
      activeVersionNumber,
      addMessage,
      designId,
      ensureDesignAndConversation,
      handlePersistMessage,
      includeDxf,
      persistVersionToPostgres,
      project,
      setBuildOutput,
      setCadqueryScript,
      setJobStatus,
      stlTolerance,
    ]
  );

  // Professional CAD Studio Keyboard Shortcuts (Ctrl+Z, Ctrl+Shift+Z / Ctrl+Y, Ctrl+S, Escape)
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      const target = e.target as HTMLElement | null;
      const inEditable =
        target?.tagName === "INPUT" ||
        target?.tagName === "TEXTAREA" ||
        target?.tagName === "SELECT" ||
        target?.isContentEditable;
      if (inEditable) return;

      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === "z" && !e.shiftKey) {
        e.preventDefault();
        undo();
      } else if ((mod && e.shiftKey && e.key.toLowerCase() === "z") || (mod && e.key.toLowerCase() === "y")) {
        e.preventDefault();
        redo();
      } else if (mod && e.key.toLowerCase() === "s") {
        e.preventDefault();
        void persistVersionToPostgres();
      } else if (e.key === "Escape") {
        useWorkspaceStore.setState({
          selectedComponentKey: null,
          isolatedComponentKey: null,
        });
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [persistVersionToPostgres, redo, undo]);

  if (loadingProject) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[var(--bg-canvas)] text-xs font-tech text-[var(--text-muted)] gap-2">
        <Loader2 className="w-4 h-4 animate-spin" />
        <span>Loading engineering workspace…</span>
      </div>
    );
  }

  return (
    <div className="h-screen flex flex-col overflow-hidden bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      {/* Studio Top Bar */}
      <header className="h-12 shrink-0 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <Link
            href="/dashboard"
            title="Back to projects"
            className="p-1.5 border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)]"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
          </Link>
          <FormFactorLogo size={20} showWordmark={false} />
          <span className="font-heading text-sm font-bold truncate">
            {project?.name ?? `Workspace ${projectId.slice(0, 8)}`}
          </span>
          {cadIr && (
            <span className="hidden sm:inline px-1.5 py-0.5 text-[10px] font-tech border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--text-muted)]">
              v{activeVersionNumber}
            </span>
          )}
          {cadqueryScript && (
            <span className="hidden md:inline px-1.5 py-0.5 text-[10px] font-tech border border-[#FF7139] bg-[var(--bg-canvas)] text-[#FF7139]">
              ENGINE v3
            </span>
          )}
        </div>

        {/* Studio Controls: Creator/Engineer Mode / Undo / Redo / Save Version / Theme */}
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
          {savingNotice ? (
            <span className="hidden md:inline-flex items-center gap-1 text-[11px] font-tech text-[#267A61] mr-1">
              <Check className="w-3.5 h-3.5" />
              {savingNotice}
            </span>
          ) : cadIr ? (
            <span
              className="hidden md:inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-tech border mr-1"
              style={{
                borderColor: hasSavedInCloud && glbDataUrl ? "#267A61" : "var(--border-subtle)",
                color: hasSavedInCloud && glbDataUrl ? "#267A61" : "var(--text-muted)",
              }}
            >
              {hasSavedInCloud && glbDataUrl ? "SAVED IN CLOUD" : "UNSAVED EDITS"}
            </span>
          ) : null}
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
          <button
            type="button"
            disabled={!cadIr}
            onClick={() => persistVersionToPostgres()}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-tech font-semibold border border-[var(--border-strong)] bg-[var(--bg-canvas)] hover:border-[#FF7139] hover:text-[#FF7139] disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
          >
            <Save className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">SAVE VERSION</span>
          </button>
          <ThemeToggle />
        </div>
      </header>

      {/* Mobile / Tablet Panel Switcher (< lg) */}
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

      {/* Main 3-Panel Studio Grid (Desktop-first: 320px | 1fr Viewport | 340px) */}
      <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-[330px_1fr_340px]">
        <div className={`${mobilePane === "assistant" ? "block" : "hidden"} lg:block min-h-0 h-full`}>
          <AiAssistantPanel
            projectId={projectId}
            projectName={project?.name}
            projectDescription={project?.description}
            projectUnits={project?.default_units ?? "mm"}
            projectProcess={project?.default_process ?? "fdm"}
            onRunCadBuild={handleRunCadBuild}
            onPersistMessage={handlePersistMessage}
            onSaveCadIrDraft={persistVersionToPostgres}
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
