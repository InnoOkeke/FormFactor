"use client";

import { create } from "zustand";
import type {
  CadComponent,
  CadIrDocument,
  ProductInterpretation,
  ValidationReportPayload,
} from "@/lib/cad-ir/schema";
import type { ObjectInteraction } from "@/lib/cad-ir/interactions";
import type { CadJobStatus } from "@/lib/database.types";

export type CameraPreset = "iso" | "front" | "side" | "top" | "fit";
export type ViewportRenderMode = "shaded_edges" | "solid" | "wireframe";
export type ViewportTheme = "dark" | "light";
export type StudioMode = "creator" | "engineer";

export interface ChatMessage {
  id: string;
  role: "user" | "assistant" | "system";
  content: string;
  modelId?: string | null;
  timestamp: string;
}

export interface GeneratedFileArtifact {
  format: string;
  filename: string;
  s3_bucket: string | null;
  s3_key: string | null;
  content_type: string;
  byte_size: number;
  sha256_checksum: string;
  roundtrip_verified: boolean;
  base64_data?: string;
}

export interface BuiltComponentMetrics {
  stable_component_key: string;
  name: string;
  material_code: string;
  color_hex: string;
  dimensions_mm: { x: number; y: number; z: number };
  bbox_min_mm?: [number, number, number];
  bbox_max_mm?: [number, number, number];
  volume_cm3: number;
  mass_g: number;
  warnings: string[];
}

export interface SavedVersionSnapshot {
  versionNumber: number;
  savedAt: string;
  summary: string;
  cadIr: CadIrDocument;
  validationReport: ValidationReportPayload | null;
}

interface WorkspaceState {
  // Core Engineering State
  cadIr: CadIrDocument | null;
  cadqueryScript: string | null;
  objectInteractions: ObjectInteraction[];
  interactionBoolState: Record<string, boolean>;
  interactionNumState: Record<string, number>;
  undoStack: CadIrDocument[];
  redoStack: CadIrDocument[];
  interpretation: ProductInterpretation | null;
  approvedAssumptions: Record<string, string>;
  clarificationAnswers: Record<string, string>;
  referenceImageAnalysis: string | null;

  // Real CAD Build & Validation Outputs
  jobStatus: CadJobStatus | "idle";
  jobError: string | null;
  glbDataUrl: string | null;
  stepRoundtripVerified: boolean;
  boundingBoxMm: { x: number; y: number; z: number } | null;
  estimatedVolumeCm3: number | null;
  estimatedMassG: number | null;
  builtComponents: BuiltComponentMetrics[];
  validationReport: ValidationReportPayload | null;
  files: GeneratedFileArtifact[];
  correctionHistory: Array<{ attempt: number; reason: string; modelId: string }>;

  // Conversation & Versions
  messages: ChatMessage[];
  versions: SavedVersionSnapshot[];
  activeVersionNumber: number;

  // Viewport & Studio Experience Controls
  studioMode: StudioMode;
  viewportTheme: ViewportTheme;
  renderMode: ViewportRenderMode;
  cameraPreset: CameraPreset;
  cameraNonce: number;
  selectedComponentKey: string | null;
  isolatedComponentKey: string | null;
  showDimensions: boolean;
  showGrid: boolean;
  sectionEnabled: boolean;
  sectionHeightRatio: number;
  explodeRatio: number;
  turntableEnabled: boolean;

  // Live Interactive Digital-Twin Simulation Controls
  lampOn: boolean;
  lampBrightness: number;
  headlightsOn: boolean;
  canopyOpen: boolean;
  lidOpen: boolean;
  driveActive: boolean;
  steerAngleDeg: number;
  rotorsSpinning: boolean;

  // Actions
  setInterpretation: (
    interpretation: ProductInterpretation | null,
    imageAnalysis?: string | null
  ) => void;
  setApprovedAssumption: (id: string, value: string | null) => void;
  setClarificationAnswer: (id: string, answer: string) => void;
  addMessage: (msg: Omit<ChatMessage, "id" | "timestamp">) => void;

  setCadIr: (doc: CadIrDocument, pushUndo?: boolean) => void;
  setCadqueryScript: (script: string | null) => void;
  setObjectInteractions: (interactions: ObjectInteraction[]) => void;
  toggleInteractionBool: (id: string) => void;
  setInteractionNum: (id: string, value: number) => void;
  undo: () => void;
  redo: () => void;

  setJobStatus: (status: CadJobStatus | "idle", error?: string | null) => void;
  setGlbDataUrl: (url: string | null) => void;
  setBuildOutput: (output: {
    cadIr: CadIrDocument;
    cadqueryScript?: string | null;
    boundingBoxMm: { x: number; y: number; z: number } | null;
    estimatedVolumeCm3: number | null;
    estimatedMassG: number | null;
    stepRoundtripVerified: boolean;
    builtComponents: BuiltComponentMetrics[];
    validationReport: ValidationReportPayload | null;
    files: GeneratedFileArtifact[];
    correctionHistory?: Array<{ attempt: number; reason: string; modelId: string }>;
  }) => void;

  // Component-level editing
  selectComponent: (key: string | null) => void;
  toggleIsolateComponent: (key: string | null) => void;
  renameComponent: (key: string, nextName: string) => void;
  updateComponentMaterial: (key: string, materialCode: CadComponent["material_code"]) => void;
  updateComponentAppearance: (
    key: string,
    colorHex: string,
    materialCode?: CadComponent["material_code"]
  ) => void;
  updateScriptParameter: (paramName: string, nextValue: number) => void;
  updateComponentTransform: (
    key: string,
    axisIndex: 0 | 1 | 2,
    field: "position_mm" | "rotation_deg",
    value: number
  ) => void;
  updateComponentOpNumber: (
    key: string,
    opIndex: number,
    propName: string,
    value: number
  ) => void;
  duplicateComponent: (key: string) => void;
  deleteComponent: (key: string) => void;

  // Viewport & Studio controls
  setStudioMode: (mode: StudioMode) => void;
  setViewportTheme: (theme: ViewportTheme) => void;
  setRenderMode: (mode: ViewportRenderMode) => void;
  triggerCameraPreset: (preset: CameraPreset) => void;
  toggleDimensions: () => void;
  toggleGrid: () => void;
  setSectionEnabled: (enabled: boolean) => void;
  setSectionHeightRatio: (ratio: number) => void;
  setExplodeRatio: (ratio: number) => void;
  toggleTurntable: () => void;

  // Interactive Digital-Twin Actions
  toggleLamp: () => void;
  setLampBrightness: (v: number) => void;
  toggleHeadlights: () => void;
  toggleCanopyOpen: () => void;
  toggleLidOpen: () => void;
  toggleDriveActive: () => void;
  setSteerAngleDeg: (deg: number) => void;
  toggleRotorsSpinning: () => void;

  // Versioning
  saveVersionSnapshot: (summary?: string) => SavedVersionSnapshot | null;
  restoreVersionSnapshot: (versionNumber: number) => void;
  resetWorkspace: () => void;
}

function cloneIr(doc: CadIrDocument): CadIrDocument {
  return JSON.parse(JSON.stringify(doc)) as CadIrDocument;
}

export const useWorkspaceStore = create<WorkspaceState>((set, get) => ({
  cadIr: null,
  cadqueryScript: null,
  objectInteractions: [],
  interactionBoolState: {},
  interactionNumState: {},
  undoStack: [],
  redoStack: [],
  interpretation: null,
  approvedAssumptions: {},
  clarificationAnswers: {},
  referenceImageAnalysis: null,

  jobStatus: "idle",
  jobError: null,
  glbDataUrl: null,
  stepRoundtripVerified: false,
  boundingBoxMm: null,
  estimatedVolumeCm3: null,
  estimatedMassG: null,
  builtComponents: [],
  validationReport: null,
  files: [],
  correctionHistory: [],

  messages: [],
  versions: [],
  activeVersionNumber: 1,

  studioMode: "creator",
  viewportTheme: "dark",
  renderMode: "solid",
  cameraPreset: "iso",
  cameraNonce: 0,
  selectedComponentKey: null,
  isolatedComponentKey: null,
  showDimensions: false,
  showGrid: true,
  sectionEnabled: false,
  sectionHeightRatio: 0.5,
  explodeRatio: 0,
  turntableEnabled: false,

  lampOn: true,
  lampBrightness: 0.85,
  headlightsOn: true,
  canopyOpen: false,
  lidOpen: false,
  driveActive: false,
  steerAngleDeg: 0,
  rotorsSpinning: false,

  setInterpretation: (interpretation, imageAnalysis) =>
    set((state) => ({
      interpretation,
      referenceImageAnalysis:
        imageAnalysis !== undefined ? imageAnalysis : state.referenceImageAnalysis,
    })),

  setApprovedAssumption: (id, value) =>
    set((state) => {
      const next = { ...state.approvedAssumptions };
      if (value === null) {
        delete next[id];
      } else {
        next[id] = value;
      }
      return { approvedAssumptions: next };
    }),

  setClarificationAnswer: (id, answer) =>
    set((state) => ({
      clarificationAnswers: { ...state.clarificationAnswers, [id]: answer },
    })),

  addMessage: (msg) =>
    set((state) => ({
      messages: [
        ...state.messages,
        {
          ...msg,
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          timestamp: new Date().toISOString(),
        },
      ],
    })),

  setCadIr: (doc, pushUndo = true) =>
    set((state) => ({
      undoStack:
        pushUndo && state.cadIr
          ? [...state.undoStack.slice(-24), cloneIr(state.cadIr)]
          : state.undoStack,
      redoStack: pushUndo ? [] : state.redoStack,
      cadIr: cloneIr(doc),
      // Invalidate previous B-Rep build badge when IR mutates locally
      glbDataUrl: null,
      stepRoundtripVerified: false,
    })),

  setCadqueryScript: (cadqueryScript) => set({ cadqueryScript }),

  setObjectInteractions: (objectInteractions) => {
    const bools: Record<string, boolean> = {};
    const nums: Record<string, number> = {};
    for (const item of objectInteractions) {
      if (item.type === "light") {
        bools[item.id] = item.default_on ?? true;
        nums[item.id] = 0.85;
      } else if (item.type === "drive") {
        bools[item.id] = false;
        nums[item.id] = 0; // steer angle deg
      } else if (item.type === "slide") {
        bools[item.id] = false;
      } else if (item.type === "rotate") {
        bools[item.id] = false;
        nums[item.id] = 0; // angle deg
      }
    }
    set({
      objectInteractions,
      interactionBoolState: bools,
      interactionNumState: nums,
    });
  },

  toggleInteractionBool: (id) =>
    set((state) => ({
      interactionBoolState: {
        ...state.interactionBoolState,
        [id]: !state.interactionBoolState[id],
      },
    })),

  setInteractionNum: (id, value) =>
    set((state) => ({
      interactionNumState: {
        ...state.interactionNumState,
        [id]: value,
      },
    })),

  undo: () =>
    set((state) => {
      if (state.undoStack.length === 0 || !state.cadIr) return state;
      const previous = state.undoStack[state.undoStack.length - 1];
      return {
        cadIr: previous,
        undoStack: state.undoStack.slice(0, -1),
        redoStack: [...state.redoStack, cloneIr(state.cadIr)],
        glbDataUrl: null,
        stepRoundtripVerified: false,
      };
    }),

  redo: () =>
    set((state) => {
      if (state.redoStack.length === 0) return state;
      const next = state.redoStack[state.redoStack.length - 1];
      return {
        cadIr: next,
        undoStack: state.cadIr
          ? [...state.undoStack, cloneIr(state.cadIr)]
          : state.undoStack,
        redoStack: state.redoStack.slice(0, -1),
        glbDataUrl: null,
        stepRoundtripVerified: false,
      };
    }),

  setJobStatus: (jobStatus, error = null) =>
    set({ jobStatus, jobError: error }),

  setGlbDataUrl: (glbDataUrl) => set({ glbDataUrl }),

  setBuildOutput: (output) => {
    const glbFile = output.files.find((f) => f.format === "glb");
    const glbDataUrl = glbFile?.base64_data
      ? `data:model/gltf-binary;base64,${glbFile.base64_data}`
      : null;

    set((state) => ({
      cadIr: cloneIr(output.cadIr),
      cadqueryScript:
        output.cadqueryScript !== undefined ? output.cadqueryScript : state.cadqueryScript,
      boundingBoxMm: output.boundingBoxMm,
      estimatedVolumeCm3: output.estimatedVolumeCm3,
      estimatedMassG: output.estimatedMassG,
      stepRoundtripVerified: output.stepRoundtripVerified,
      builtComponents: output.builtComponents,
      validationReport: output.validationReport,
      files: output.files,
      glbDataUrl,
      correctionHistory: output.correctionHistory ?? state.correctionHistory,
      jobStatus: "completed",
      jobError: null,
    }));
  },

  selectComponent: (key) => set({ selectedComponentKey: key }),

  toggleIsolateComponent: (key) =>
    set((state) => ({
      isolatedComponentKey:
        state.isolatedComponentKey === key ? null : key,
    })),

  renameComponent: (key, nextName) => {
    const current = get().cadIr;
    if (!current || !nextName.trim()) return;
    const next = cloneIr(current);
    const comp = next.components.find((c) => c.component_key === key);
    if (!comp) return;
    comp.name = nextName.trim();
    get().setCadIr(next, true);
  },

  updateComponentMaterial: (key, materialCode) => {
    const current = get().cadIr;
    if (!current) return;
    const next = cloneIr(current);
    const comp = next.components.find((c) => c.component_key === key);
    if (!comp) return;
    comp.material_code = materialCode;
    // Update live PBR look on existing OpenCascade GLB immediately without wiping preview
    set({ cadIr: next });
  },

  updateComponentAppearance: (key, colorHex, materialCode) => {
    const state = get();
    if (!state.cadIr) return;
    const next = cloneIr(state.cadIr);
    const comp = next.components.find((c) => c.component_key === key);
    if (!comp) return;
    comp.color_hex = colorHex;
    if (materialCode) {
      comp.material_code = materialCode;
    }

    // Keep Engine v3 Python script synced when exact part key is present
    let nextScript = state.cadqueryScript;
    if (nextScript) {
      const escapedKey = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const blockRegex = new RegExp(
        `(["']key["']\\s*:\\s*["']${escapedKey}["'][\\s\\S]{0,240}?["']color["']\\s*:\\s*["'])#[0-9A-Fa-f]{6}(["'])`
      );
      if (blockRegex.test(nextScript)) {
        nextScript = nextScript.replace(blockRegex, `$1${colorHex}$2`);
      }
      if (materialCode) {
        const matRegex = new RegExp(
          `(["']key["']\\s*:\\s*["']${escapedKey}["'][\\s\\S]{0,240}?["']material["']\\s*:\\s*["'])[a-z0-9_]+(["'])`
        );
        if (matRegex.test(nextScript)) {
          nextScript = nextScript.replace(matRegex, `$1${materialCode}$2`);
        }
      }
    }

    set({ cadIr: next, cadqueryScript: nextScript });
  },

  updateScriptParameter: (paramName, nextValue) => {
    const script = get().cadqueryScript;
    if (!script || !Number.isFinite(nextValue)) return;
    const escaped = paramName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const formatted = Number.isInteger(nextValue)
      ? `${nextValue}.0`
      : String(Number(nextValue.toFixed(2)));
    const re = new RegExp(`^(${escaped}\\s*=\\s*)-?\\d+(?:\\.\\d+)?`, "m");
    if (!re.test(script)) return;
    set({ cadqueryScript: script.replace(re, `$1${formatted}`) });
  },

  updateComponentTransform: (key, axisIndex, field, value) => {
    const current = get().cadIr;
    if (!current || !Number.isFinite(value)) return;
    const next = cloneIr(current);
    const comp = next.components.find((c) => c.component_key === key);
    if (!comp) return;
    comp.transform[field][axisIndex] = value;
    get().setCadIr(next, true);
  },

  updateComponentOpNumber: (key, opIndex, propName, value) => {
    const current = get().cadIr;
    if (!current || !Number.isFinite(value) || value <= 0) return;
    const next = cloneIr(current);
    const comp = next.components.find((c) => c.component_key === key);
    if (!comp || !comp.operations[opIndex]) return;
    const op = comp.operations[opIndex] as Record<string, unknown>;
    op[propName] = value;
    get().setCadIr(next, true);
  },

  duplicateComponent: (key) => {
    const current = get().cadIr;
    if (!current) return;
    const next = cloneIr(current);
    const orig = next.components.find((c) => c.component_key === key);
    if (!orig) return;
    const copy: CadComponent = JSON.parse(JSON.stringify(orig));
    let suffix = 2;
    let candidate = `${orig.component_key}_${suffix}`;
    while (next.components.some((c) => c.component_key === candidate)) {
      suffix += 1;
      candidate = `${orig.component_key}_${suffix}`;
    }
    copy.component_key = candidate;
    copy.name = `${orig.name} (${suffix})`;
    copy.transform.position_mm = [
      orig.transform.position_mm[0] + 25,
      orig.transform.position_mm[1],
      orig.transform.position_mm[2],
    ];
    next.components.push(copy);
    get().setCadIr(next, true);
    set({ selectedComponentKey: copy.component_key });
  },

  deleteComponent: (key) => {
    const current = get().cadIr;
    if (!current || current.components.length <= 1) return;
    const next = cloneIr(current);
    next.components = next.components.filter((c) => c.component_key !== key);
    get().setCadIr(next, true);
    set((state) => ({
      selectedComponentKey:
        state.selectedComponentKey === key ? null : state.selectedComponentKey,
      isolatedComponentKey:
        state.isolatedComponentKey === key ? null : state.isolatedComponentKey,
    }));
  },

  setStudioMode: (studioMode) =>
    set({
      studioMode,
      showDimensions: studioMode === "engineer",
    }),
  setViewportTheme: (viewportTheme) => set({ viewportTheme }),
  setRenderMode: (renderMode) => set({ renderMode }),
  triggerCameraPreset: (cameraPreset) =>
    set((state) => ({ cameraPreset, cameraNonce: state.cameraNonce + 1 })),
  toggleDimensions: () =>
    set((state) => ({ showDimensions: !state.showDimensions })),
  toggleGrid: () => set((state) => ({ showGrid: !state.showGrid })),
  setSectionEnabled: (sectionEnabled) => set({ sectionEnabled }),
  setSectionHeightRatio: (sectionHeightRatio) => set({ sectionHeightRatio }),
  setExplodeRatio: (explodeRatio) =>
    set({ explodeRatio: Math.max(0, Math.min(1, explodeRatio)) }),
  toggleTurntable: () =>
    set((state) => ({ turntableEnabled: !state.turntableEnabled })),

  toggleLamp: () => set((state) => ({ lampOn: !state.lampOn })),
  setLampBrightness: (v) =>
    set({ lampBrightness: Math.max(0.1, Math.min(1, v)), lampOn: true }),
  toggleHeadlights: () =>
    set((state) => ({ headlightsOn: !state.headlightsOn })),
  toggleCanopyOpen: () => set((state) => ({ canopyOpen: !state.canopyOpen })),
  toggleLidOpen: () => set((state) => ({ lidOpen: !state.lidOpen })),
  toggleDriveActive: () =>
    set((state) => ({ driveActive: !state.driveActive })),
  setSteerAngleDeg: (deg) =>
    set({ steerAngleDeg: Math.max(-32, Math.min(32, deg)) }),
  toggleRotorsSpinning: () =>
    set((state) => ({ rotorsSpinning: !state.rotorsSpinning })),

  saveVersionSnapshot: (summary) => {
    const state = get();
    if (!state.cadIr) return null;
    const nextNum =
      state.versions.length > 0
        ? Math.max(...state.versions.map((v) => v.versionNumber)) + 1
        : 1;
    const snap: SavedVersionSnapshot = {
      versionNumber: nextNum,
      savedAt: new Date().toISOString(),
      summary: summary || `Revision v${nextNum} (${state.cadIr.components.length} components)`,
      cadIr: cloneIr(state.cadIr),
      validationReport: state.validationReport,
    };
    set({
      versions: [snap, ...state.versions],
      activeVersionNumber: nextNum,
    });
    return snap;
  },

  restoreVersionSnapshot: (versionNumber) => {
    const snap = get().versions.find((v) => v.versionNumber === versionNumber);
    if (!snap) return;
    get().setCadIr(snap.cadIr, true);
    set({
      activeVersionNumber: versionNumber,
      validationReport: snap.validationReport,
    });
  },

  resetWorkspace: () =>
    set({
      cadIr: null,
      cadqueryScript: null,
      objectInteractions: [],
      interactionBoolState: {},
      interactionNumState: {},
      undoStack: [],
      redoStack: [],
      interpretation: null,
      approvedAssumptions: {},
      clarificationAnswers: {},
      referenceImageAnalysis: null,
      jobStatus: "idle",
      jobError: null,
      glbDataUrl: null,
      stepRoundtripVerified: false,
      boundingBoxMm: null,
      estimatedVolumeCm3: null,
      estimatedMassG: null,
      builtComponents: [],
      validationReport: null,
      files: [],
      correctionHistory: [],
      messages: [],
      selectedComponentKey: null,
      isolatedComponentKey: null,
      explodeRatio: 0,
      turntableEnabled: false,
      lampOn: true,
      lampBrightness: 0.85,
      headlightsOn: true,
      canopyOpen: false,
      lidOpen: false,
      driveActive: false,
      steerAngleDeg: 0,
      rotorsSpinning: false,
    }),
}));
