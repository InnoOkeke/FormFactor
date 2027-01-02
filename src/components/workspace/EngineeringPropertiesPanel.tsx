"use client";

import React, { useState } from "react";
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Code2,
  Copy,
  Download,
  Eye,
  History,
  Layers,
  ShieldCheck,
  Trash2,
  XCircle,
} from "lucide-react";
import { compileCadIrToCadQueryPy } from "@/lib/cad-ir/codegen";
import { MATERIAL_CATALOG } from "@/lib/materials-catalog";
import type { CadComponent } from "@/lib/cad-ir/schema";
import {
  useWorkspaceStore,
  type GeneratedFileArtifact,
} from "@/store/workspace-store";

type RightTab = "inspect" | "validate" | "exports" | "source";

interface EngineeringPropertiesPanelProps {
  onRunCadBuild: (overrideIr?: unknown) => Promise<void>;
  stlTolerance: number;
  setStlTolerance: (tol: number) => void;
  includeDxf: boolean;
  setIncludeDxf: (v: boolean) => void;
}

const EDITABLE_OP_KEYS = [
  "width_mm",
  "depth_mm",
  "height_mm",
  "radius_mm",
  "bottom_radius_mm",
  "top_radius_mm",
  "thickness_mm",
  "distance_mm",
] as const;

export function EngineeringPropertiesPanel({
  onRunCadBuild,
  stlTolerance,
  setStlTolerance,
  includeDxf,
  setIncludeDxf,
}: EngineeringPropertiesPanelProps) {
  const [tab, setTab] = useState<RightTab>("inspect");
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const [copiedSource, setCopiedSource] = useState(false);
  const [exportScope, setExportScope] = useState<"assembly" | "selected">("assembly");

  const cadIr = useWorkspaceStore((s) => s.cadIr);
  const cadqueryScript = useWorkspaceStore((s) => s.cadqueryScript);
  const selectedKey = useWorkspaceStore((s) => s.selectedComponentKey);
  const isolatedKey = useWorkspaceStore((s) => s.isolatedComponentKey);
  const builtComponents = useWorkspaceStore((s) => s.builtComponents);
  const boundingBoxMm = useWorkspaceStore((s) => s.boundingBoxMm);
  const estimatedVolumeCm3 = useWorkspaceStore((s) => s.estimatedVolumeCm3);
  const estimatedMassG = useWorkspaceStore((s) => s.estimatedMassG);
  const validationReport = useWorkspaceStore((s) => s.validationReport);
  const files = useWorkspaceStore((s) => s.files);
  const versions = useWorkspaceStore((s) => s.versions);
  const activeVersionNumber = useWorkspaceStore((s) => s.activeVersionNumber);

  const selectComponent = useWorkspaceStore((s) => s.selectComponent);
  const toggleIsolateComponent = useWorkspaceStore((s) => s.toggleIsolateComponent);
  const renameComponent = useWorkspaceStore((s) => s.renameComponent);
  const updateComponentMaterial = useWorkspaceStore((s) => s.updateComponentMaterial);
  const updateComponentTransform = useWorkspaceStore((s) => s.updateComponentTransform);
  const updateComponentOpNumber = useWorkspaceStore((s) => s.updateComponentOpNumber);
  const duplicateComponent = useWorkspaceStore((s) => s.duplicateComponent);
  const deleteComponent = useWorkspaceStore((s) => s.deleteComponent);
  const restoreVersionSnapshot = useWorkspaceStore((s) => s.restoreVersionSnapshot);

  const selectedComp = cadIr?.components.find(
    (c) => c.component_key === selectedKey
  );
  const selectedMetrics = builtComponents.find(
    (b) => b.stable_component_key === selectedKey
  );
  const selectedMaterial = MATERIAL_CATALOG.find(
    (m) => m.code === selectedComp?.material_code
  );

  async function handleDownloadFile(file: GeneratedFileArtifact) {
    setDownloadError(null);
    try {
      if (file.base64_data) {
        const binary = atob(file.base64_data);
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
        const blob = new Blob([bytes], { type: file.content_type });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = file.filename;
        a.click();
        URL.revokeObjectURL(url);
        return;
      }

      if (file.s3_key) {
        const res = await fetch("/api/files/presign", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ s3Key: file.s3_key, filename: file.filename }),
        });
        const data = await res.json();
        if (!res.ok) {
          throw new Error(data.error || "Could not generate download link.");
        }
        window.open(data.url, "_blank", "noopener,noreferrer");
        return;
      }

      throw new Error("File artifact has no downloadable payload or S3 key.");
    } catch (err) {
      setDownloadError(err instanceof Error ? err.message : "Download failed.");
    }
  }

  return (
    <aside className="h-full flex flex-col border-l border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)] overflow-hidden">
      {/* Tab Bar */}
      <div className="grid grid-cols-4 border-b border-[var(--border-subtle)] text-[10px] font-tech">
        <button
          type="button"
          onClick={() => setTab("inspect")}
          className={`py-2.5 flex items-center justify-center gap-1 font-semibold cursor-pointer ${
            tab === "inspect"
              ? "bg-[var(--bg-canvas)] text-[var(--text-primary)] border-b-2 border-b-[#FF7139]"
              : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
          }`}
        >
          <Layers className="w-3 h-3" />
          <span>PARTS</span>
        </button>
        <button
          type="button"
          onClick={() => setTab("validate")}
          className={`py-2.5 flex items-center justify-center gap-1 font-semibold border-l border-[var(--border-subtle)] cursor-pointer ${
            tab === "validate"
              ? "bg-[var(--bg-canvas)] text-[var(--text-primary)] border-b-2 border-b-[#FF7139]"
              : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
          }`}
        >
          <ShieldCheck className="w-3 h-3" />
          <span>DFM</span>
        </button>
        <button
          type="button"
          onClick={() => setTab("exports")}
          className={`py-2.5 flex items-center justify-center gap-1 font-semibold border-l border-[var(--border-subtle)] cursor-pointer ${
            tab === "exports"
              ? "bg-[var(--bg-canvas)] text-[var(--text-primary)] border-b-2 border-b-[#FF7139]"
              : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
          }`}
        >
          <Download className="w-3 h-3" />
          <span>EXPORT</span>
        </button>
        <button
          type="button"
          onClick={() => setTab("source")}
          className={`py-2.5 flex items-center justify-center gap-1 font-semibold border-l border-[var(--border-subtle)] cursor-pointer ${
            tab === "source"
              ? "bg-[var(--bg-canvas)] text-[var(--text-primary)] border-b-2 border-b-[#FF7139]"
              : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
          }`}
        >
          <Code2 className="w-3 h-3" />
          <span>.PY</span>
        </button>
      </div>

      {/* Tab Body */}
      <div className="flex-1 overflow-y-auto p-3.5 space-y-4">
        {/* ============================================================== */}
        {/* TAB 1: COMPONENT TREE & PARAMETRIC ENGINEERING PROPERTIES       */}
        {/* ============================================================== */}
        {tab === "inspect" && (
          <>
            {/* Assembly Overview Metrics */}
            <div className="border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3 space-y-2">
              <div className="text-[10px] font-tech text-[var(--text-muted)] uppercase tracking-wider">
                ASSEMBLY TELEMETRY
              </div>
              {cadIr ? (
                <div className="grid grid-cols-2 gap-2 font-tech text-xs">
                  <div className="p-2 border border-[var(--border-subtle)] bg-[var(--bg-surface)]">
                    <div className="text-[10px] text-[var(--text-muted)]">ENVELOPE (MM)</div>
                    <div className="font-semibold mt-0.5">
                      {boundingBoxMm
                        ? `${boundingBoxMm.x.toFixed(0)}×${boundingBoxMm.y.toFixed(0)}×${boundingBoxMm.z.toFixed(0)}`
                        : "Pending build"}
                    </div>
                  </div>
                  <div className="p-2 border border-[var(--border-subtle)] bg-[var(--bg-surface)]">
                    <div className="text-[10px] text-[var(--text-muted)]">EST. MASS</div>
                    <div className="font-semibold mt-0.5">
                      {estimatedMassG !== null ? `${estimatedMassG.toFixed(1)} g` : "Pending build"}
                    </div>
                  </div>
                  <div className="p-2 border border-[var(--border-subtle)] bg-[var(--bg-surface)]">
                    <div className="text-[10px] text-[var(--text-muted)]">VOLUME</div>
                    <div className="font-semibold mt-0.5">
                      {estimatedVolumeCm3 !== null
                        ? `${estimatedVolumeCm3.toFixed(1)} cm³`
                        : "Pending build"}
                    </div>
                  </div>
                  <div className="p-2 border border-[var(--border-subtle)] bg-[var(--bg-surface)]">
                    <div className="text-[10px] text-[var(--text-muted)]">PROCESS</div>
                    <div className="font-semibold uppercase mt-0.5">
                      {cadIr.manufacturing_process}
                    </div>
                  </div>
                </div>
              ) : (
                <p className="text-xs text-[var(--text-muted)]">
                  No CAD assembly loaded yet. Describe a product on the left to begin.
                </p>
              )}
            </div>

            {/* Component Hierarchy Tree */}
            {cadIr && (
              <div className="space-y-2">
                <div className="flex items-center justify-between text-[10px] font-tech text-[var(--text-muted)] uppercase tracking-wider">
                  <span>COMPONENTS ({cadIr.components.length})</span>
                  <span>CLICK TO INSPECT</span>
                </div>
                <div className="space-y-1">
                  {cadIr.components.map((comp) => {
                    const active = selectedKey === comp.component_key;
                    const isolated = isolatedKey === comp.component_key;
                    return (
                      <div
                        key={comp.component_key}
                        className="flex items-center justify-between gap-1.5 px-2.5 py-2 border text-xs transition-colors"
                        style={{
                          borderColor: active ? "#FF7139" : "var(--border-subtle)",
                          borderLeftWidth: active ? "3px" : "1px",
                          backgroundColor: active ? "var(--bg-canvas)" : "var(--bg-surface)",
                        }}
                      >
                        <button
                          type="button"
                          onClick={() => selectComponent(comp.component_key)}
                          className="flex-1 text-left flex items-center gap-2 min-w-0 cursor-pointer"
                        >
                          <span
                            className="w-2.5 h-2.5 shrink-0 border border-[var(--border-strong)]"
                            style={{ backgroundColor: comp.color_hex }}
                          />
                          <span className="truncate font-medium">{comp.name}</span>
                        </button>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            title="Isolate component"
                            onClick={() => toggleIsolateComponent(comp.component_key)}
                            className="p-1 text-[var(--text-muted)] hover:text-[#FF7139] cursor-pointer"
                            style={{ color: isolated ? "#FF7139" : undefined }}
                          >
                            <Eye className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            title="Duplicate component"
                            onClick={() => duplicateComponent(comp.component_key)}
                            className="p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                          >
                            <Copy className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            title="Delete component"
                            disabled={cadIr.components.length <= 1}
                            onClick={() => deleteComponent(comp.component_key)}
                            className="p-1 text-[var(--text-muted)] hover:text-[#D94B45] disabled:opacity-30 cursor-pointer disabled:cursor-not-allowed"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Selected Component Parametric Editor */}
            {selectedComp && (
              <div className="border border-[#FF7139] bg-[var(--bg-canvas)] p-3.5 space-y-3.5">
                <div className="flex items-center justify-between gap-2 pb-2 border-b border-[var(--border-subtle)]">
                  <span className="font-tech text-[11px] font-semibold text-[#FF7139]">
                    EDITING // {selectedComp.component_key}
                  </span>
                  {selectedMetrics && (
                    <span className="font-tech text-[10px] text-[var(--text-muted)]">
                      {selectedMetrics.mass_g.toFixed(1)} g
                    </span>
                  )}
                </div>

                {/* Component Name */}
                <div className="space-y-1">
                  <label className="block text-[10px] font-tech text-[var(--text-muted)]">
                    COMPONENT NAME
                  </label>
                  <input
                    type="text"
                    value={selectedComp.name}
                    onChange={(e) =>
                      renameComponent(selectedComp.component_key, e.target.value)
                    }
                    className="w-full px-2.5 py-1.5 text-xs border border-[var(--border-subtle)] bg-[var(--bg-surface)]"
                  />
                </div>

                {/* Material Assignment */}
                <div className="space-y-1">
                  <label className="block text-[10px] font-tech text-[var(--text-muted)]">
                    MATERIAL ASSIGNMENT
                  </label>
                  <select
                    value={selectedComp.material_code}
                    onChange={(e) =>
                      updateComponentMaterial(
                        selectedComp.component_key,
                        e.target.value as CadComponent["material_code"]
                      )
                    }
                    className="w-full px-2.5 py-1.5 text-xs font-tech border border-[var(--border-subtle)] bg-[var(--bg-surface)]"
                  >
                    {MATERIAL_CATALOG.map((m) => (
                      <option key={m.code} value={m.code}>
                        {m.name} ({m.density_g_cm3} g/cm³)
                      </option>
                    ))}
                  </select>
                  {selectedMaterial && (
                    <div className="text-[11px] text-[var(--text-muted)] leading-snug pt-0.5">
                      Generic ref ({selectedMaterial.source_reference}): tensile{" "}
                      {selectedMaterial.tensile_strength_mpa ?? "N/A"} MPa, max{" "}
                      {selectedMaterial.max_service_temp_c ?? "N/A"} °C.
                    </div>
                  )}
                </div>

                {/* Transform Position (mm) */}
                <div className="space-y-1">
                  <div className="text-[10px] font-tech text-[var(--text-muted)]">
                    POSITION (MM)
                  </div>
                  <div className="grid grid-cols-3 gap-1.5">
                    {(["X", "Y", "Z"] as const).map((axis, idx) => (
                      <label key={axis} className="space-y-0.5">
                        <span className="block text-[10px] font-tech text-[var(--text-muted)]">
                          {axis}
                        </span>
                        <input
                          type="number"
                          step={1}
                          value={selectedComp.transform.position_mm[idx]}
                          onChange={(e) =>
                            updateComponentTransform(
                              selectedComp.component_key,
                              idx as 0 | 1 | 2,
                              "position_mm",
                              parseFloat(e.target.value)
                            )
                          }
                          className="w-full px-2 py-1 text-xs font-tech border border-[var(--border-subtle)] bg-[var(--bg-surface)]"
                        />
                      </label>
                    ))}
                  </div>
                </div>

                {/* Direct Parametric Geometry Operations */}
                <div className="space-y-2 pt-2 border-t border-[var(--border-subtle)]">
                  <div className="text-[10px] font-tech text-[var(--text-muted)]">
                    GEOMETRY OPERATIONS ({selectedComp.operations.length})
                  </div>
                  {selectedComp.operations.map((op, opIdx) => {
                    const opObj = op as Record<string, unknown>;
                    const numericProps = EDITABLE_OP_KEYS.filter(
                      (k) => typeof opObj[k] === "number"
                    );
                    return (
                      <div
                        key={opIdx}
                        className="p-2 border border-[var(--border-subtle)] bg-[var(--bg-surface)] space-y-1.5"
                      >
                        <div className="text-[11px] font-tech font-semibold uppercase">
                          #{opIdx + 1} · {op.op}
                        </div>
                        <div className="grid grid-cols-2 gap-1.5">
                          {numericProps.map((propKey) => (
                            <label key={propKey} className="space-y-0.5">
                              <span className="block text-[10px] font-tech text-[var(--text-muted)]">
                                {propKey.replace("_mm", " (mm)")}
                              </span>
                              <input
                                type="number"
                                step={0.5}
                                min={0.2}
                                value={Number(opObj[propKey])}
                                onChange={(e) =>
                                  updateComponentOpNumber(
                                    selectedComp.component_key,
                                    opIdx,
                                    propKey,
                                    parseFloat(e.target.value)
                                  )
                                }
                                className="w-full px-2 py-1 text-xs font-tech border border-[var(--border-subtle)] bg-[var(--bg-canvas)]"
                              />
                            </label>
                          ))}
                        </div>
                      </div>
                    );
                  })}
                </div>

                <button
                  type="button"
                  onClick={() => onRunCadBuild()}
                  className="w-full py-2 text-xs font-semibold bg-[#FF7139] text-[#171A1F] hover:bg-[#E85E27] cursor-pointer"
                >
                  Apply Parameters &amp; Rebuild CAD
                </button>
              </div>
            )}
          </>
        )}

        {/* ============================================================== */}
        {/* TAB 2: REAL DETERMINISTIC VALIDATION REPORT                     */}
        {/* ============================================================== */}
        {tab === "validate" && (
          <div className="space-y-3">
            {!validationReport ? (
              <div className="border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-4 space-y-2.5 text-xs">
                <div className="font-tech font-semibold text-[var(--text-muted)]">
                  NOT YET VALIDATED
                </div>
                <p className="text-[var(--text-secondary)] leading-relaxed">
                  FormFactor never marks a design manufacturing-ready until OpenCascade &amp;
                  Trimesh run real solid, watertightness, collision, wall-thickness, overhang,
                  and build-volume checks.
                </p>
                {cadIr && (
                  <button
                    type="button"
                    onClick={() => onRunCadBuild()}
                    className="w-full py-2 text-xs font-semibold bg-[#FF7139] text-[#171A1F] hover:bg-[#E85E27] cursor-pointer"
                  >
                    Run Real Geometry &amp; DFM Validation
                  </button>
                )}
              </div>
            ) : (
              <>
                <div
                  className="p-3 border space-y-1.5"
                  style={{
                    borderColor:
                      validationReport.overall_status === "passed"
                        ? "#267A61"
                        : validationReport.overall_status === "failed"
                          ? "#D94B45"
                          : "#C97A16",
                    backgroundColor: "var(--bg-canvas)",
                  }}
                >
                  <div className="flex items-center justify-between text-xs font-tech font-semibold">
                    <span className="uppercase">
                      STATUS: {validationReport.overall_status.replace("_", " ")}
                    </span>
                    <span>{validationReport.profile_code}</span>
                  </div>
                  <p className="text-xs text-[var(--text-secondary)]">
                    {validationReport.summary}
                  </p>
                  <div className="text-[10px] font-tech text-[var(--text-muted)]">
                    {validationReport.engine_name} v{validationReport.engine_version}
                  </div>
                </div>

                <div className="space-y-2">
                  {validationReport.checks.map((chk) => (
                    <div
                      key={chk.check_id}
                      className="p-3 border border-[var(--border-subtle)] bg-[var(--bg-canvas)] space-y-1.5 text-xs"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-1.5 font-semibold">
                          {chk.status === "passed" && (
                            <CheckCircle2 className="w-3.5 h-3.5 text-[#267A61] shrink-0" />
                          )}
                          {chk.status === "failed" && (
                            <XCircle className="w-3.5 h-3.5 text-[#D94B45] shrink-0" />
                          )}
                          {chk.status === "warning" && (
                            <AlertTriangle className="w-3.5 h-3.5 text-[#C97A16] shrink-0" />
                          )}
                          <span>{chk.name}</span>
                        </div>
                        <span className="font-tech text-[10px] uppercase text-[var(--text-muted)]">
                          {chk.status.replace("_", " ")}
                        </span>
                      </div>

                      <div className="grid grid-cols-2 gap-1.5 font-tech text-[11px]">
                        <div>
                          <span className="text-[var(--text-muted)] block text-[10px]">
                            MEASURED
                          </span>
                          <span>{chk.actual_measurement}</span>
                        </div>
                        <div>
                          <span className="text-[var(--text-muted)] block text-[10px]">
                            THRESHOLD
                          </span>
                          <span>{chk.required_threshold}</span>
                        </div>
                      </div>

                      <p className="text-[11px] text-[var(--text-secondary)] leading-relaxed">
                        {chk.explanation}
                      </p>

                      {chk.affected_component && (
                        <button
                          type="button"
                          onClick={() => {
                            selectComponent(chk.affected_component);
                            setTab("inspect");
                          }}
                          className="text-[11px] font-tech text-[#FF7139] hover:underline cursor-pointer"
                        >
                          Inspect component: {chk.affected_component} →
                        </button>
                      )}

                      {chk.recommended_correction && (
                        <div className="p-2 border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[11px] text-[var(--text-secondary)]">
                          <strong className="font-tech text-[10px] block text-[var(--text-primary)]">
                            RECOMMENDED CORRECTION
                          </strong>
                          {chk.recommended_correction}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </>
            )}
          </div>
        )}

        {/* ============================================================== */}
        {/* TAB 3: ENGINEERING FILE EXPORTS & VERSION HISTORY               */}
        {/* ============================================================== */}
        {tab === "exports" && (
          <div className="space-y-4">
            {/* Export Settings */}
            <div className="border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3 space-y-2.5 text-xs">
              <div className="text-[10px] font-tech text-[#FF7139] font-semibold">
                EXPORT SETTINGS
              </div>
              <div className="space-y-1">
                <label className="block text-[10px] font-tech text-[var(--text-muted)]">
                  EXPORT SCOPE
                </label>
                <select
                  value={exportScope}
                  onChange={(e) =>
                    setExportScope(e.target.value as "assembly" | "selected")
                  }
                  className="w-full px-2 py-1.5 font-tech text-xs border border-[var(--border-subtle)] bg-[var(--bg-surface)]"
                >
                  <option value="assembly">
                    Entire Assembly ({cadIr?.components.length ?? 0} component(s))
                  </option>
                  <option value="selected" disabled={!selectedComp}>
                    Selected Component{selectedComp ? `: ${selectedComp.component_key}` : " (none selected)"}
                  </option>
                </select>
              </div>
              <div className="space-y-1">
                <label className="block text-[10px] font-tech text-[var(--text-muted)]">
                  STL / GLB MESH LINEAR TOLERANCE (MM)
                </label>
                <select
                  value={stlTolerance}
                  onChange={(e) => setStlTolerance(parseFloat(e.target.value))}
                  className="w-full px-2 py-1.5 font-tech text-xs border border-[var(--border-subtle)] bg-[var(--bg-surface)]"
                >
                  <option value={0.02}>0.02 mm (Fine — high triangle count)</option>
                  <option value={0.05}>0.05 mm (Standard Engineering)</option>
                  <option value={0.12}>0.12 mm (Draft Preview)</option>
                </select>
              </div>
              <label className="flex items-center gap-2 text-xs cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeDxf}
                  onChange={(e) => setIncludeDxf(e.target.checked)}
                  className="accent-[#FF7139]"
                />
                <span>Include 2D mid-plane cross-section DXF</span>
              </label>
              {cadIr && (
                <button
                  type="button"
                  onClick={() => {
                    if (exportScope === "selected" && selectedComp) {
                      onRunCadBuild({
                        ...cadIr,
                        product_name: `${cadIr.product_name}_${selectedComp.component_key}`,
                        components: [selectedComp],
                      });
                    } else {
                      onRunCadBuild();
                    }
                  }}
                  className="w-full py-2 text-xs font-semibold bg-[#FF7139] text-[#171A1F] hover:bg-[#E85E27] cursor-pointer"
                >
                  {exportScope === "selected" && selectedComp
                    ? `Export Component (${selectedComp.component_key})`
                    : "Generate Assembly Engineering Exports"}
                </button>
              )}
            </div>

            {downloadError && (
              <div className="p-2.5 border border-[#D94B45] bg-[var(--status-failed-bg)] text-xs">
                {downloadError}
              </div>
            )}

            {/* Generated Engineering Files */}
            <div className="space-y-2">
              <div className="text-[10px] font-tech text-[var(--text-muted)] uppercase tracking-wider">
                VERSIONED FILES ({files.length})
              </div>
              {files.length === 0 ? (
                <p className="text-xs text-[var(--text-muted)] border border-[var(--border-subtle)] p-3 bg-[var(--bg-canvas)]">
                  Run the OpenCascade CAD build to produce verified STEP, STL, 3MF, GLB, and
                  editable CadQuery Python (.py) exports.
                </p>
              ) : (
                files.map((f) => (
                  <div
                    key={f.filename}
                    className="p-2.5 border border-[var(--border-subtle)] bg-[var(--bg-canvas)] flex items-center justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="font-tech font-semibold truncate">
                        {f.filename}
                      </div>
                      <div className="text-[10px] font-tech text-[var(--text-muted)] flex items-center gap-2 mt-0.5">
                        <span className="uppercase">{f.format}</span>
                        <span>{(f.byte_size / 1024).toFixed(1)} KB</span>
                        {f.format === "step" && (
                          <span
                            style={{
                              color: f.roundtrip_verified ? "#267A61" : "#D94B45",
                            }}
                          >
                            {f.roundtrip_verified ? "STEP VERIFIED" : "UNVERIFIED"}
                          </span>
                        )}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleDownloadFile(f)}
                      className="px-2.5 py-1.5 text-[11px] font-tech font-semibold border border-[var(--border-strong)] bg-[var(--bg-surface)] hover:border-[#FF7139] hover:text-[#FF7139] shrink-0 cursor-pointer"
                    >
                      DOWNLOAD
                    </button>
                  </div>
                ))
              )}
              <p className="text-[11px] text-[var(--text-muted)] leading-relaxed">
                Note: STEP is a neutral B-Rep solid exchange format; download the native{" "}
                <code className="font-tech">.py</code> CadQuery source for full parametric
                construction history.
              </p>
            </div>

            {/* Design Version History */}
            <div className="space-y-2 pt-2 border-t border-[var(--border-subtle)]">
              <div className="flex items-center gap-1.5 text-[10px] font-tech text-[var(--text-muted)] uppercase tracking-wider">
                <History className="w-3.5 h-3.5" />
                <span>DESIGN VERSIONS ({versions.length})</span>
              </div>
              {versions.length === 0 ? (
                <p className="text-xs text-[var(--text-muted)]">
                  Saved snapshots will appear here so you can restore any prior iteration.
                </p>
              ) : (
                versions.map((v) => (
                  <div
                    key={v.versionNumber}
                    className="p-2.5 border bg-[var(--bg-canvas)] flex items-center justify-between gap-2 text-xs"
                    style={{
                      borderColor:
                        v.versionNumber === activeVersionNumber
                          ? "#FF7139"
                          : "var(--border-subtle)",
                    }}
                  >
                    <div className="min-w-0">
                      <div className="font-tech font-semibold">
                        v{v.versionNumber}
                        {v.versionNumber === activeVersionNumber ? " (ACTIVE)" : ""}
                      </div>
                      <div className="text-[11px] text-[var(--text-secondary)] truncate">
                        {v.summary}
                      </div>
                    </div>
                    {v.versionNumber !== activeVersionNumber && (
                      <button
                        type="button"
                        onClick={() => restoreVersionSnapshot(v.versionNumber)}
                        className="px-2 py-1 text-[11px] font-tech border border-[var(--border-subtle)] hover:border-[#FF7139] cursor-pointer"
                      >
                        RESTORE
                      </button>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {/* ============================================================== */}
        {/* TAB 4: LIVE PARAMETRIC CADQUERY PYTHON SOURCE                   */}
        {/* ============================================================== */}
        {tab === "source" && (
          <div className="space-y-3">
            {!cadIr && !cadqueryScript ? (
              <div className="border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-4 text-xs text-[var(--text-muted)]">
                Generate a design to inspect and download the live editable CadQuery Python (.py) source.
              </div>
            ) : (
              <>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] font-tech text-[#FF7139] font-semibold">
                    {cadqueryScript
                      ? "ENGINE v3 // PARAMETRIC CADQUERY"
                      : `CADQUERY SOURCE // IR v${cadIr?.schema_version ?? "1.0.0"}`}
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        const pySource = cadqueryScript ?? (cadIr ? compileCadIrToCadQueryPy(cadIr) : "");
                        navigator.clipboard?.writeText(pySource);
                        setCopiedSource(true);
                        setTimeout(() => setCopiedSource(false), 1500);
                      }}
                      className="inline-flex items-center gap-1 px-2 py-1 text-[10px] font-tech border border-[var(--border-subtle)] bg-[var(--bg-canvas)] hover:border-[#FF7139] cursor-pointer"
                    >
                      {copiedSource ? (
                        <Check className="w-3 h-3 text-[#267A61]" />
                      ) : (
                        <Copy className="w-3 h-3" />
                      )}
                      <span>{copiedSource ? "COPIED" : "COPY"}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const py = cadqueryScript ?? (cadIr ? compileCadIrToCadQueryPy(cadIr) : "");
                        const slug =
                          (cadIr?.product_name || "formfactor_model")
                            .toLowerCase()
                            .replace(/[^a-z0-9]+/g, "_")
                            .replace(/^_|_$/g, "") || "formfactor_model";
                        const blob = new Blob([py], { type: "text/x-python" });
                        const url = URL.createObjectURL(blob);
                        const a = document.createElement("a");
                        a.href = url;
                        a.download = `${slug}.py`;
                        a.click();
                        URL.revokeObjectURL(url);
                      }}
                      className="inline-flex items-center gap-1 px-2 py-1 text-[10px] font-tech font-semibold bg-[#FF7139] text-[#171A1F] hover:bg-[#E85E27] cursor-pointer"
                    >
                      <Download className="w-3 h-3" />
                      <span>.PY</span>
                    </button>
                  </div>
                </div>
                <pre className="p-3 border border-[var(--border-subtle)] bg-[#171A1F] text-[#F5F4F0] text-[11px] font-tech overflow-x-auto leading-relaxed max-h-[520px] overflow-y-auto">
                  {cadqueryScript ?? (cadIr ? compileCadIrToCadQueryPy(cadIr) : "")}
                </pre>
              </>
            )}
          </div>
        )}
      </div>
    </aside>
  );
}
