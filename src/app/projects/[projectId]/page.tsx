"use client";

import React, { useCallback, useEffect, useState } from "react";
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
import type { ProjectRecord } from "@/lib/database.types";
import { useWorkspaceStore } from "@/store/workspace-store";

type MobilePane = "assistant" | "viewport" | "properties";

export default function ProjectWorkspacePage() {
  const params = useParams<{ projectId: string }>();
  const router = useRouter();
  const projectId = params.projectId;

  const [project, setProject] = useState<ProjectRecord | null>(null);
  const [designId, setDesignId] = useState<string | null>(null);
  const [loadingProject, setLoadingProject] = useState(true);
  const [savingNotice, setSavingNotice] = useState<string | null>(null);
  const [mobilePane, setMobilePane] = useState<MobilePane>("viewport");
  const [stlTolerance, setStlTolerance] = useState(0.05);
  const [includeDxf, setIncludeDxf] = useState(false);

  const cadIr = useWorkspaceStore((s) => s.cadIr);
  const undoStack = useWorkspaceStore((s) => s.undoStack);
  const redoStack = useWorkspaceStore((s) => s.redoStack);
  const activeVersionNumber = useWorkspaceStore((s) => s.activeVersionNumber);
  const undo = useWorkspaceStore((s) => s.undo);
  const redo = useWorkspaceStore((s) => s.redo);
  const setJobStatus = useWorkspaceStore((s) => s.setJobStatus);
  const setBuildOutput = useWorkspaceStore((s) => s.setBuildOutput);
  const addMessage = useWorkspaceStore((s) => s.addMessage);
  const saveVersionSnapshot = useWorkspaceStore((s) => s.saveVersionSnapshot);
  const setCadIr = useWorkspaceStore((s) => s.setCadIr);
  const resetWorkspace = useWorkspaceStore((s) => s.resetWorkspace);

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

        // Fetch or lazily initialize primary design for this project
        const { data: designs } = await backend
          .from("designs")
          .select("*")
          .eq("project_id", projectId)
          .order("created_at", { ascending: true })
          .limit(1);

        const existingDesign = designs?.[0] as { id: string } | undefined;
        if (existingDesign) {
          if (active) setDesignId(existingDesign.id);
          const { data: latestVersions } = await backend
            .from("design_versions")
            .select("*")
            .eq("design_id", existingDesign.id)
            .order("version_number", { ascending: false })
            .limit(10);

          if (active && latestVersions && latestVersions.length > 0) {
            const newest = latestVersions[0] as {
              id: string;
              cad_ir: unknown;
              version_number: number;
              bounding_box_mm: { x: number; y: number; z: number } | null;
              estimated_volume_cm3: number | null;
              estimated_mass_g: number | null;
            };
            if (newest.cad_ir) {
              setCadIr(newest.cad_ir as Parameters<typeof setCadIr>[0], false);
            }
            // Restore saved version snapshots & latest validation report for Definition of Done #16
            const restoredSnapshots = latestVersions
              .filter((v: Record<string, unknown>) => Boolean(v.cad_ir))
              .map((v: Record<string, unknown>) => ({
                versionNumber: Number(v.version_number),
                savedAt: String(v.created_at),
                summary: String(v.summary || `Revision v${v.version_number}`),
                cadIr: v.cad_ir as Parameters<typeof setCadIr>[0],
                validationReport: null,
              }));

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

            useWorkspaceStore.setState({
              versions: restoredSnapshots,
              activeVersionNumber: newest.version_number,
              boundingBoxMm: newest.bounding_box_mm ?? null,
              estimatedVolumeCm3: newest.estimated_volume_cm3 ?? null,
              estimatedMassG: newest.estimated_mass_g ?? null,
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
              files: (filesRes.data as ReturnType<typeof useWorkspaceStore.getState>["files"]) ?? [],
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
  }, [projectId, resetWorkspace, router, setCadIr]);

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
        let targetDesignId = designId;
        if (!targetDesignId) {
          const { data: createdDesign, error: dErr } = await backend
            .from("designs")
            .insert({
              project_id: project.id,
              name: state.cadIr.product_name,
              category: state.cadIr.category,
            })
            .select()
            .single();
          if (dErr || !createdDesign) {
            throw new Error(dErr?.message || "Failed to create design record.");
          }
          targetDesignId = (createdDesign as { id: string }).id;
          setDesignId(targetDesignId);
        }

        const { data: versionRow, error: vErr } = await backend
          .from("design_versions")
          .insert({
            design_id: targetDesignId,
            version_number: snap.versionNumber,
            summary: snap.summary,
            units: state.cadIr.display_units,
            manufacturing_process: state.cadIr.manufacturing_process,
            profile_code: state.cadIr.profile_code,
            cad_ir_schema_version: state.cadIr.schema_version,
            cad_ir: state.cadIr,
            bounding_box_mm: state.boundingBoxMm,
            estimated_volume_cm3: state.estimatedVolumeCm3,
            estimated_mass_g: state.estimatedMassG,
          })
          .select()
          .single();

        if (vErr) throw new Error(vErr.message);

        const versionId = (versionRow as { id: string }).id;
        await backend
          .from("designs")
          .update({ active_version_id: versionId, updated_at: new Date().toISOString() })
          .eq("id", targetDesignId);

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

        setSavingNotice(`Saved v${snap.versionNumber} to Postgres`);
        setTimeout(() => setSavingNotice(null), 2500);
      } catch (err) {
        setSavingNotice(
          `Save error: ${err instanceof Error ? err.message : "unknown"}`
        );
      }
    },
    [designId, project, saveVersionSnapshot]
  );

  const handleRunCadBuild = useCallback(
    async (overrideIr?: unknown) => {
      const targetIr = (overrideIr ?? useWorkspaceStore.getState().cadIr) as typeof cadIr;
      if (!targetIr) return;

      setJobStatus("generating", null);
      try {
        const res = await fetch("/api/cad/generate", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            cadIr: targetIr,
            designId: designId ?? undefined,
            versionNumber: activeVersionNumber,
            stlTolerance,
            includeDxf,
            enableAutoCorrection: true,
            maxCorrectionAttempts: 2,
          }),
        });
        const data = await res.json();
        if (!res.ok) {
          throw new Error(data.error || `CAD generation failed (HTTP ${res.status})`);
        }

        setBuildOutput({
          cadIr: data.cadIr,
          boundingBoxMm: data.boundingBoxMm ?? null,
          estimatedVolumeCm3: data.estimatedVolumeCm3 ?? null,
          estimatedMassG: data.estimatedMassG ?? null,
          stepRoundtripVerified: Boolean(data.stepRoundtripVerified),
          builtComponents: data.components ?? [],
          validationReport: data.validationReport ?? null,
          files: data.files ?? [],
          correctionHistory: data.correctionHistory ?? [],
        });

        addMessage({
          role: "assistant",
          content: `OpenCascade build completed (${data.files?.length ?? 0} export artifacts). Validation: ${data.validationReport?.summary ?? "completed"}.`,
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : "CAD worker error.";
        setJobStatus("failed", msg);
        addMessage({ role: "system", content: msg });
      }
    },
    [
      activeVersionNumber,
      addMessage,
      designId,
      includeDxf,
      setBuildOutput,
      setJobStatus,
      stlTolerance,
    ]
  );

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
        </div>

        {/* Studio Controls: Undo / Redo / Save Version / Theme */}
        <div className="flex items-center gap-1.5">
          {savingNotice && (
            <span className="hidden md:inline-flex items-center gap-1 text-[11px] font-tech text-[#267A61] mr-1">
              <Check className="w-3.5 h-3.5" />
              {savingNotice}
            </span>
          )}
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
            projectUnits={project?.default_units ?? "mm"}
            projectProcess={project?.default_process ?? "fdm"}
            onRunCadBuild={handleRunCadBuild}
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
