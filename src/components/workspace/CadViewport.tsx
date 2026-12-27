"use client";

import React, { Suspense, useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { Canvas, useThree } from "@react-three/fiber";
import { Edges, Grid, Html, OrbitControls, useGLTF } from "@react-three/drei";
import type { OrbitControls as OrbitControlsImpl } from "three-stdlib";
import {
  Box,
  Eye,
  Grid3x3,
  Maximize2,
  Moon,
  Ruler,
  Scissors,
  Sun,
} from "lucide-react";
import type { CadComponent, CadIrDocument, CadOperation } from "@/lib/cad-ir/schema";
import { formatDimension } from "@/lib/cad-ir/codegen";
import {
  useWorkspaceStore,
  type CameraPreset,
} from "@/store/workspace-store";

const DEG2RAD = Math.PI / 180;
const SELECTION_ORANGE = "#FF7139";
const MM_TO_SCENE = 0.01;

function cadPosToThree(pos: [number, number, number]): [number, number, number] {
  return [pos[0] * MM_TO_SCENE, pos[2] * MM_TO_SCENE, -pos[1] * MM_TO_SCENE];
}

function cadRotToThree(rot: [number, number, number]): [number, number, number] {
  return [rot[0] * DEG2RAD, rot[2] * DEG2RAD, -rot[1] * DEG2RAD];
}

function materialPbrProps(materialCode: string) {
  const isMetal = [
    "al_6061_t6",
    "ss_304",
    "mild_steel_a36",
    "brass_c360",
    "copper_c110",
  ].includes(materialCode);
  const isAcrylic = materialCode === "acrylic_pmma";
  const isRubber = materialCode === "tpu_95a";
  const isWood = materialCode === "wood_birch_ply";

  return {
    metalness: isMetal ? 0.72 : 0.08,
    roughness: isMetal ? 0.28 : isAcrylic ? 0.12 : isRubber ? 0.85 : isWood ? 0.75 : 0.52,
    transparent: isAcrylic,
    opacity: isAcrylic ? 0.68 : 1.0,
  };
}

function buildExtrudedGeometry(
  points2d: [number, number][],
  heightMm: number
): THREE.ExtrudeGeometry {
  const shape = new THREE.Shape();
  points2d.forEach(([x, y], idx) => {
    const sx = x * MM_TO_SCENE;
    const sy = y * MM_TO_SCENE;
    if (idx === 0) shape.moveTo(sx, sy);
    else shape.lineTo(sx, sy);
  });
  shape.closePath();
  const geom = new THREE.ExtrudeGeometry(shape, {
    depth: heightMm * MM_TO_SCENE,
    bevelEnabled: false,
  });
  // Rotate from XY+Z into Three.js Y-up
  geom.rotateX(-Math.PI / 2);
  return geom;
}

function buildLatheGeometry(
  points2d: [number, number][],
  angleDeg: number
): THREE.LatheGeometry {
  const pts = points2d.map(
    ([r, z]) => new THREE.Vector2(Math.max(0.0001, r * MM_TO_SCENE), z * MM_TO_SCENE)
  );
  return new THREE.LatheGeometry(pts, 40, 0, angleDeg * DEG2RAD);
}

function CameraRig({
  preset,
  nonce,
  controlsRef,
}: {
  preset: CameraPreset;
  nonce: number;
  controlsRef: React.RefObject<OrbitControlsImpl | null>;
}) {
  const { camera } = useThree();

  useEffect(() => {
    const dist = 3.2;
    const targets: Record<CameraPreset, [number, number, number]> = {
      iso: [dist * 0.8, dist * 0.72, dist * 0.85],
      front: [0, 0.9, dist],
      side: [dist, 0.9, 0],
      top: [0.001, dist * 1.15, 0.001],
      fit: [dist * 0.85, dist * 0.75, dist * 0.9],
    };
    const pos = targets[preset];
    camera.position.set(pos[0], pos[1], pos[2]);
    if (controlsRef.current) {
      controlsRef.current.target.set(0, 0.7, 0);
      controlsRef.current.update();
    } else {
      camera.lookAt(0, 0.7, 0);
    }
  }, [camera, preset, nonce, controlsRef]);

  return null;
}

function RealGlbAssembly({
  glbUrl,
  clippingPlanes,
}: {
  glbUrl: string;
  clippingPlanes: THREE.Plane[];
}) {
  const gltf = useGLTF(glbUrl);
  const selectedKey = useWorkspaceStore((s) => s.selectedComponentKey);
  const isolatedKey = useWorkspaceStore((s) => s.isolatedComponentKey);
  const renderMode = useWorkspaceStore((s) => s.renderMode);
  const selectComponent = useWorkspaceStore((s) => s.selectComponent);

  const meshes = useMemo(() => {
    const items: Array<{ name: string; geometry: THREE.BufferGeometry; color: THREE.Color }> = [];
    gltf.scene.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const mesh = obj as THREE.Mesh;
        const mat = mesh.material as THREE.MeshStandardMaterial | undefined;
        items.push({
          name: mesh.name || obj.parent?.name || "component",
          geometry: mesh.geometry,
          color: mat?.color ? mat.color.clone() : new THREE.Color("#D8D9D5"),
        });
      }
    });
    return items;
  }, [gltf.scene]);

  return (
    <group rotation={[-Math.PI / 2, 0, 0]} scale={[MM_TO_SCENE, MM_TO_SCENE, MM_TO_SCENE]}>
      {meshes.map((item, idx) => {
        const isSelected = selectedKey === item.name;
        const isHidden = isolatedKey !== null && isolatedKey !== item.name;
        if (isHidden) return null;

        return (
          <mesh
            key={`${item.name}-${idx}`}
            geometry={item.geometry}
            castShadow
            receiveShadow
            onClick={(e) => {
              e.stopPropagation();
              selectComponent(item.name);
            }}
          >
            <meshStandardMaterial
              color={item.color}
              metalness={0.28}
              roughness={0.48}
              wireframe={renderMode === "wireframe"}
              clippingPlanes={clippingPlanes}
              side={THREE.DoubleSide}
            />
            {isSelected && (
              <Edges threshold={18} color={SELECTION_ORANGE} scale={1.003} />
            )}
          </mesh>
        );
      })}
    </group>
  );
}

function RenderSingleOp({
  op,
  colorHex,
  materialCode,
  isSelected,
  renderMode,
  clippingPlanes,
  onSelect,
}: {
  op: CadOperation;
  colorHex: string;
  materialCode: string;
  isSelected: boolean;
  renderMode: "solid" | "wireframe";
  clippingPlanes: THREE.Plane[];
  onSelect: () => void;
}) {
  const pbr = materialPbrProps(materialCode);

  const customGeom = useMemo(() => {
    if (op.op === "extrude_polygon") {
      return buildExtrudedGeometry(op.points_2d_mm, op.height_mm);
    }
    if (op.op === "revolve_profile") {
      return buildLatheGeometry(op.points_2d_mm, op.angle_deg);
    }
    return null;
  }, [op]);

  useEffect(() => {
    return () => {
      customGeom?.dispose();
    };
  }, [customGeom]);

  if (op.op === "box" || op.op === "union_box" || op.op === "cut_box") {
    const isCut = op.op === "cut_box";
    const centered = op.op === "box" ? op.centered : true;
    const yOffset = centered ? 0 : (op.height_mm * MM_TO_SCENE) / 2;
    const rot = op.op === "box" ? ([0, 0, 0] as [number, number, number]) : cadRotToThree(op.rotation_deg);

    return (
      <mesh
        position={[
          op.offset_mm[0] * MM_TO_SCENE,
          op.offset_mm[2] * MM_TO_SCENE + yOffset,
          -op.offset_mm[1] * MM_TO_SCENE,
        ]}
        rotation={rot}
        castShadow={!isCut}
        receiveShadow={!isCut}
        onClick={(e) => {
          e.stopPropagation();
          onSelect();
        }}
      >
        <boxGeometry
          args={[
            op.width_mm * MM_TO_SCENE,
            op.height_mm * MM_TO_SCENE,
            op.depth_mm * MM_TO_SCENE,
          ]}
        />
        {isCut ? (
          <meshBasicMaterial
            color="#171A1F"
            wireframe
            transparent
            opacity={isSelected ? 0.85 : 0.35}
          />
        ) : (
          <meshStandardMaterial
            color={colorHex}
            metalness={pbr.metalness}
            roughness={pbr.roughness}
            transparent={pbr.transparent}
            opacity={pbr.opacity}
            wireframe={renderMode === "wireframe"}
            clippingPlanes={clippingPlanes}
            side={THREE.DoubleSide}
          />
        )}
        {isSelected && !isCut && (
          <Edges threshold={15} color={SELECTION_ORANGE} scale={1.005} />
        )}
      </mesh>
    );
  }

  if (op.op === "cylinder" || op.op === "union_cylinder" || op.op === "cut_cylinder") {
    const isCut = op.op === "cut_cylinder";
    const centered = op.op === "cylinder" ? op.centered : true;
    const yOffset = centered || op.axis !== "Z" ? 0 : (op.height_mm * MM_TO_SCENE) / 2;
    const axisRot: [number, number, number] =
      op.axis === "X"
        ? [0, 0, Math.PI / 2]
        : op.axis === "Y"
          ? [Math.PI / 2, 0, 0]
          : [0, 0, 0];

    return (
      <mesh
        position={[
          op.offset_mm[0] * MM_TO_SCENE,
          op.offset_mm[2] * MM_TO_SCENE + yOffset,
          -op.offset_mm[1] * MM_TO_SCENE,
        ]}
        rotation={axisRot}
        castShadow={!isCut}
        receiveShadow={!isCut}
        onClick={(e) => {
          e.stopPropagation();
          onSelect();
        }}
      >
        <cylinderGeometry
          args={[
            op.radius_mm * MM_TO_SCENE,
            op.radius_mm * MM_TO_SCENE,
            op.height_mm * MM_TO_SCENE,
            40,
          ]}
        />
        {isCut ? (
          <meshBasicMaterial
            color="#171A1F"
            wireframe
            transparent
            opacity={isSelected ? 0.85 : 0.35}
          />
        ) : (
          <meshStandardMaterial
            color={colorHex}
            metalness={pbr.metalness}
            roughness={pbr.roughness}
            transparent={pbr.transparent}
            opacity={pbr.opacity}
            wireframe={renderMode === "wireframe"}
            clippingPlanes={clippingPlanes}
            side={THREE.DoubleSide}
          />
        )}
        {isSelected && !isCut && (
          <Edges threshold={15} color={SELECTION_ORANGE} scale={1.005} />
        )}
      </mesh>
    );
  }

  if (op.op === "cone") {
    return (
      <mesh
        position={[
          op.offset_mm[0] * MM_TO_SCENE,
          op.offset_mm[2] * MM_TO_SCENE + (op.height_mm * MM_TO_SCENE) / 2,
          -op.offset_mm[1] * MM_TO_SCENE,
        ]}
        castShadow
        receiveShadow
        onClick={(e) => {
          e.stopPropagation();
          onSelect();
        }}
      >
        <cylinderGeometry
          args={[
            op.top_radius_mm * MM_TO_SCENE,
            op.bottom_radius_mm * MM_TO_SCENE,
            op.height_mm * MM_TO_SCENE,
            40,
          ]}
        />
        <meshStandardMaterial
          color={colorHex}
          metalness={pbr.metalness}
          roughness={pbr.roughness}
          wireframe={renderMode === "wireframe"}
          clippingPlanes={clippingPlanes}
          side={THREE.DoubleSide}
        />
        {isSelected && <Edges threshold={15} color={SELECTION_ORANGE} scale={1.005} />}
      </mesh>
    );
  }

  if (op.op === "sphere") {
    return (
      <mesh
        position={cadPosToThree(op.offset_mm)}
        castShadow
        receiveShadow
        onClick={(e) => {
          e.stopPropagation();
          onSelect();
        }}
      >
        <sphereGeometry args={[op.radius_mm * MM_TO_SCENE, 32, 24]} />
        <meshStandardMaterial
          color={colorHex}
          metalness={pbr.metalness}
          roughness={pbr.roughness}
          wireframe={renderMode === "wireframe"}
          clippingPlanes={clippingPlanes}
        />
        {isSelected && <Edges threshold={15} color={SELECTION_ORANGE} scale={1.005} />}
      </mesh>
    );
  }

  if ((op.op === "extrude_polygon" || op.op === "revolve_profile") && customGeom) {
    return (
      <mesh
        geometry={customGeom}
        position={cadPosToThree(op.offset_mm)}
        castShadow
        receiveShadow
        onClick={(e) => {
          e.stopPropagation();
          onSelect();
        }}
      >
        <meshStandardMaterial
          color={colorHex}
          metalness={pbr.metalness}
          roughness={pbr.roughness}
          wireframe={renderMode === "wireframe"}
          clippingPlanes={clippingPlanes}
          side={THREE.DoubleSide}
        />
        {isSelected && <Edges threshold={15} color={SELECTION_ORANGE} scale={1.005} />}
      </mesh>
    );
  }

  return null;
}

function CadIrComponentGroup({
  component,
  clippingPlanes,
}: {
  component: CadComponent;
  clippingPlanes: THREE.Plane[];
}) {
  const selectedKey = useWorkspaceStore((s) => s.selectedComponentKey);
  const isolatedKey = useWorkspaceStore((s) => s.isolatedComponentKey);
  const renderMode = useWorkspaceStore((s) => s.renderMode);
  const selectComponent = useWorkspaceStore((s) => s.selectComponent);

  const isSelected = selectedKey === component.component_key;
  const isHidden = isolatedKey !== null && isolatedKey !== component.component_key;
  if (isHidden) return null;

  return (
    <group
      position={cadPosToThree(component.transform.position_mm)}
      rotation={cadRotToThree(component.transform.rotation_deg)}
    >
      {component.operations.map((op, idx) => (
        <RenderSingleOp
          key={`${component.component_key}-op-${idx}`}
          op={op}
          colorHex={component.color_hex}
          materialCode={component.material_code}
          isSelected={isSelected}
          renderMode={renderMode}
          clippingPlanes={clippingPlanes}
          onSelect={() => selectComponent(component.component_key)}
        />
      ))}
    </group>
  );
}

function DimensionOverlay({
  doc,
  boundingBoxMm,
  selectedComponentKey,
}: {
  doc: CadIrDocument | null;
  boundingBoxMm: { x: number; y: number; z: number } | null;
  selectedComponentKey: string | null;
}) {
  const showDimensions = useWorkspaceStore((s) => s.showDimensions);
  const builtComponents = useWorkspaceStore((s) => s.builtComponents);
  if (!showDimensions || !doc) return null;

  const units = doc.display_units;
  const selectedBuilt = selectedComponentKey
    ? builtComponents.find((c) => c.stable_component_key === selectedComponentKey)
    : null;

  const dims = selectedBuilt?.dimensions_mm ?? boundingBoxMm;
  const label = selectedBuilt && dims
    ? `${selectedBuilt.name}: ${formatDimension(dims.x, units)} × ${formatDimension(dims.y, units)} × ${formatDimension(dims.z, units)}`
    : dims
      ? `ASSEMBLY: ${formatDimension(dims.x, units)} × ${formatDimension(dims.y, units)} × ${formatDimension(dims.z, units)}`
      : `${doc.product_name} · ${doc.components.length} component(s) · ${units}`;

  return (
    <Html position={[0, 2.25, 0]} center distanceFactor={6}>
      <div
        className="pointer-events-none whitespace-nowrap px-2.5 py-1 text-[11px] font-mono border border-[#FF7139]"
        style={{ backgroundColor: "#171A1F", color: "#FF7139" }}
      >
        {label}
      </div>
    </Html>
  );
}

export function CadViewport() {
  const cadIr = useWorkspaceStore((s) => s.cadIr);
  const glbDataUrl = useWorkspaceStore((s) => s.glbDataUrl);
  const viewportTheme = useWorkspaceStore((s) => s.viewportTheme);
  const renderMode = useWorkspaceStore((s) => s.renderMode);
  const cameraPreset = useWorkspaceStore((s) => s.cameraPreset);
  const cameraNonce = useWorkspaceStore((s) => s.cameraNonce);
  const selectedKey = useWorkspaceStore((s) => s.selectedComponentKey);
  const isolatedKey = useWorkspaceStore((s) => s.isolatedComponentKey);
  const showDimensions = useWorkspaceStore((s) => s.showDimensions);
  const sectionEnabled = useWorkspaceStore((s) => s.sectionEnabled);
  const sectionHeightRatio = useWorkspaceStore((s) => s.sectionHeightRatio);
  const boundingBoxMm = useWorkspaceStore((s) => s.boundingBoxMm);
  const stepRoundtripVerified = useWorkspaceStore((s) => s.stepRoundtripVerified);

  const setViewportTheme = useWorkspaceStore((s) => s.setViewportTheme);
  const setRenderMode = useWorkspaceStore((s) => s.setRenderMode);
  const triggerCameraPreset = useWorkspaceStore((s) => s.triggerCameraPreset);
  const selectComponent = useWorkspaceStore((s) => s.selectComponent);
  const toggleIsolateComponent = useWorkspaceStore((s) => s.toggleIsolateComponent);
  const toggleDimensions = useWorkspaceStore((s) => s.toggleDimensions);
  const setSectionEnabled = useWorkspaceStore((s) => s.setSectionEnabled);
  const setSectionHeightRatio = useWorkspaceStore((s) => s.setSectionHeightRatio);

  const controlsRef = useRef<OrbitControlsImpl | null>(null);
  const isDark = viewportTheme === "dark";

  const clippingPlanes = useMemo(() => {
    if (!sectionEnabled) return [];
    const maxY = Math.max(2.5, (boundingBoxMm?.z ?? 200) * MM_TO_SCENE);
    return [new THREE.Plane(new THREE.Vector3(0, -1, 0), maxY * sectionHeightRatio)];
  }, [sectionEnabled, sectionHeightRatio, boundingBoxMm]);

  return (
    <div
      data-viewport-theme={viewportTheme}
      className="relative w-full h-full min-h-[420px] flex flex-col select-none"
      style={{ backgroundColor: isDark ? "#171A1F" : "#F5F4F0" }}
    >
      {/* Top Viewport HUD Strip */}
      <div
        className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 border-b text-xs font-tech z-10"
        style={{
          backgroundColor: isDark ? "#20242B" : "#FFFFFF",
          borderColor: isDark ? "#292E36" : "#D8D9D5",
          color: isDark ? "#F5F4F0" : "#171A1F",
        }}
      >
        <div className="flex items-center gap-2">
          <span className="w-2 h-2 bg-[#FF7139]" aria-hidden="true" />
          <span className="font-semibold">3D VIEWPORT</span>
          {glbDataUrl ? (
            <span
              className="px-1.5 py-0.5 text-[10px] font-semibold"
              style={{ backgroundColor: "#267A61", color: "#F5F4F0" }}
            >
              {stepRoundtripVerified ? "OPENCASCADE B-REP · VERIFIED" : "OPENCASCADE GLB"}
            </span>
          ) : cadIr ? (
            <span
              className="px-1.5 py-0.5 text-[10px] font-semibold border border-[#FF7139]"
              style={{ color: "#FF7139" }}
            >
              CAD IR PREVIEW · BUILD FOR B-REP
            </span>
          ) : (
            <span className="text-[11px] opacity-60">AWAITING SPECIFICATION</span>
          )}
        </div>

        {/* Camera Preset & Mode Controls */}
        <div className="flex flex-wrap items-center gap-1">
          {(["iso", "front", "side", "top"] as CameraPreset[]).map((preset) => (
            <button
              key={preset}
              type="button"
              onClick={() => triggerCameraPreset(preset)}
              className="px-2 py-1 text-[11px] uppercase border transition-colors cursor-pointer"
              style={{
                borderColor:
                  cameraPreset === preset
                    ? "#FF7139"
                    : isDark
                      ? "#292E36"
                      : "#D8D9D5",
                color:
                  cameraPreset === preset
                    ? "#FF7139"
                    : isDark
                      ? "#D8D9D5"
                      : "#292E36",
              }}
            >
              {preset}
            </button>
          ))}
          <button
            type="button"
            title="Fit to screen"
            onClick={() => triggerCameraPreset("fit")}
            className="p-1 border cursor-pointer"
            style={{ borderColor: isDark ? "#292E36" : "#D8D9D5" }}
          >
            <Maximize2 className="w-3.5 h-3.5" />
          </button>

          <span className="mx-1 opacity-30">|</span>

          <button
            type="button"
            title="Toggle Solid / Wireframe"
            onClick={() =>
              setRenderMode(renderMode === "solid" ? "wireframe" : "solid")
            }
            className="inline-flex items-center gap-1 px-2 py-1 text-[11px] border cursor-pointer"
            style={{
              borderColor:
                renderMode === "wireframe"
                  ? "#FF7139"
                  : isDark
                    ? "#292E36"
                    : "#D8D9D5",
              color:
                renderMode === "wireframe"
                  ? "#FF7139"
                  : isDark
                    ? "#D8D9D5"
                    : "#292E36",
            }}
          >
            {renderMode === "wireframe" ? (
              <Grid3x3 className="w-3.5 h-3.5" />
            ) : (
              <Box className="w-3.5 h-3.5" />
            )}
            <span>{renderMode.toUpperCase()}</span>
          </button>

          <button
            type="button"
            title="Isolate selected component"
            disabled={!selectedKey}
            onClick={() => toggleIsolateComponent(selectedKey)}
            className="inline-flex items-center gap-1 px-2 py-1 text-[11px] border disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
            style={{
              borderColor: isolatedKey ? "#FF7139" : isDark ? "#292E36" : "#D8D9D5",
              color: isolatedKey ? "#FF7139" : isDark ? "#D8D9D5" : "#292E36",
            }}
          >
            <Eye className="w-3.5 h-3.5" />
            <span>ISOLATE</span>
          </button>

          <button
            type="button"
            title="Toggle dimension annotations"
            onClick={toggleDimensions}
            className="p-1 border cursor-pointer"
            style={{
              borderColor: showDimensions ? "#FF7139" : isDark ? "#292E36" : "#D8D9D5",
              color: showDimensions ? "#FF7139" : isDark ? "#D8D9D5" : "#292E36",
            }}
          >
            <Ruler className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            title="Toggle section inspection plane"
            onClick={() => setSectionEnabled(!sectionEnabled)}
            className="p-1 border cursor-pointer"
            style={{
              borderColor: sectionEnabled ? "#FF7139" : isDark ? "#292E36" : "#D8D9D5",
              color: sectionEnabled ? "#FF7139" : isDark ? "#D8D9D5" : "#292E36",
            }}
          >
            <Scissors className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            title="Toggle 3D viewport theme independently"
            onClick={() => setViewportTheme(isDark ? "light" : "dark")}
            className="p-1 border cursor-pointer"
            style={{ borderColor: isDark ? "#292E36" : "#D8D9D5" }}
          >
            {isDark ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
          </button>
        </div>
      </div>

      {/* Section Cut Slider */}
      {sectionEnabled && (
        <div
          className="px-3 py-1.5 border-b flex items-center gap-3 text-xs font-tech z-10"
          style={{
            backgroundColor: isDark ? "#171A1F" : "#ECEBE6",
            borderColor: isDark ? "#292E36" : "#D8D9D5",
            color: isDark ? "#D8D9D5" : "#292E36",
          }}
        >
          <span style={{ color: "#FF7139" }}>SECTION Z-PLANE</span>
          <input
            type="range"
            min={0.05}
            max={1.0}
            step={0.02}
            value={sectionHeightRatio}
            onChange={(e) => setSectionHeightRatio(parseFloat(e.target.value))}
            className="flex-1 accent-[#FF7139]"
          />
          <span>{Math.round(sectionHeightRatio * 100)}%</span>
        </div>
      )}

      {/* Three.js WebGL Canvas */}
      <div className="relative flex-1 w-full">
        {!cadIr && !glbDataUrl ? (
          <div
            className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center cad-grid-viewport-dark"
            style={{
              backgroundColor: isDark ? "#171A1F" : "#F5F4F0",
              color: isDark ? "#D8D9D5" : "#292E36",
            }}
          >
            <div
              className="border border-[#292E36] px-6 py-5 max-w-md space-y-2"
              style={{ backgroundColor: isDark ? "#20242B" : "#FFFFFF" }}
            >
              <div className="font-tech text-xs text-[#FF7139] font-semibold">
                ENGINEERING VIEWPORT READY
              </div>
              <p className="text-sm font-medium">
                Describe a physical product in the AI Assistant panel to generate a structured
                CAD specification and real 3D solid geometry.
              </p>
              <p className="text-xs opacity-65 font-tech">
                ORBIT: Left Drag · PAN: Right Drag · ZOOM: Scroll · SELECT: Click Component
              </p>
            </div>
          </div>
        ) : (
          <Canvas
            shadows
            gl={{ antialias: true, localClippingEnabled: true }}
            camera={{ position: [2.6, 2.3, 2.7], fov: 40, near: 0.01, far: 100 }}
            onPointerMissed={() => selectComponent(null)}
          >
            <color attach="background" args={[isDark ? "#171A1F" : "#F5F4F0"]} />
            <ambientLight intensity={isDark ? 0.65 : 0.8} />
            <directionalLight position={[5, 8, 5]} intensity={1.25} castShadow />
            <directionalLight position={[-4, 3, -5]} intensity={0.45} />

            <Grid
              args={[10, 10]}
              cellSize={0.2}
              cellThickness={0.6}
              cellColor={isDark ? "#22272F" : "#E2E3DE"}
              sectionSize={1.0}
              sectionThickness={1.1}
              sectionColor={isDark ? "#2F353F" : "#C8CAC4"}
              fadeDistance={16}
              position={[0, 0, 0]}
            />
            <axesHelper args={[0.8]} />

            <CameraRig preset={cameraPreset} nonce={cameraNonce} controlsRef={controlsRef} />
            <OrbitControls ref={controlsRef} makeDefault enableDamping dampingFactor={0.08} />

            <Suspense fallback={null}>
              {glbDataUrl ? (
                <RealGlbAssembly glbUrl={glbDataUrl} clippingPlanes={clippingPlanes} />
              ) : (
                cadIr && (
                  <group>
                    {cadIr.components.map((comp) => (
                      <CadIrComponentGroup
                        key={comp.component_key}
                        component={comp}
                        clippingPlanes={clippingPlanes}
                      />
                    ))}
                  </group>
                )
              )}
            </Suspense>

            <DimensionOverlay
              doc={cadIr}
              boundingBoxMm={boundingBoxMm}
              selectedComponentKey={selectedKey}
            />
          </Canvas>
        )}

        {selectedKey && (
          <div
            className="absolute bottom-3 left-3 px-2.5 py-1.5 border border-[#FF7139] text-xs font-tech pointer-events-none"
            style={{ backgroundColor: "#171A1F", color: "#F5F4F0" }}
          >
            <span style={{ color: "#FF7139" }}>SELECTED:</span> {selectedKey}
            {isolatedKey === selectedKey ? " [ISOLATED]" : ""}
          </div>
        )}
      </div>
    </div>
  );
}
