"use client";

import React, { Suspense, useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { Canvas, useThree } from "@react-three/fiber";
import {
  ContactShadows,
  Edges,
  Environment,
  Grid,
  Html,
  Lightformer,
  OrbitControls,
  useGLTF,
} from "@react-three/drei";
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
  type ViewportRenderMode,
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
  heightMm: number,
  plane: "XY" | "XZ" | "YZ" = "XY",
  centered = false,
  smooth = false
): THREE.ExtrudeGeometry {
  const pts = points2d.map(([x, y]) => new THREE.Vector2(x * MM_TO_SCENE, y * MM_TO_SCENE));
  const shape = new THREE.Shape();
  if (smooth && pts.length >= 3) {
    const curve = new THREE.SplineCurve([...pts, pts[0]]);
    const sampled = curve.getPoints(Math.min(96, pts.length * 10));
    sampled.forEach((p, idx) => {
      if (idx === 0) shape.moveTo(p.x, p.y);
      else shape.lineTo(p.x, p.y);
    });
  } else {
    pts.forEach((p, idx) => {
      if (idx === 0) shape.moveTo(p.x, p.y);
      else shape.lineTo(p.x, p.y);
    });
  }
  shape.closePath();
  const depth = heightMm * MM_TO_SCENE;
  const geom = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: false,
  });
  if (centered) {
    geom.translate(0, 0, -depth / 2);
  }
  // Map CAD plane (Z-up) into Three.js (Y-up: X->X, Z->Y, Y->-Z)
  if (plane === "XY") {
    geom.rotateX(-Math.PI / 2);
  } else if (plane === "YZ") {
    geom.rotateY(Math.PI / 2);
  }
  return geom;
}

function buildLoftPreviewGeometry(
  axis: "X" | "Y" | "Z",
  sections: Array<{ offset_mm: number; points_2d_mm: [number, number][]; smooth?: boolean }>
): THREE.BufferGeometry {
  const sorted = [...sections].sort((a, b) => a.offset_mm - b.offset_mm);
  const SAMPLES = 36;

  const rings: THREE.Vector3[][] = sorted.map((sec) => {
    const raw = sec.points_2d_mm.map(([u, v]) => new THREE.Vector2(u * MM_TO_SCENE, v * MM_TO_SCENE));
    let sampled: THREE.Vector2[];
    if (sec.smooth !== false && raw.length >= 3) {
      const curve = new THREE.SplineCurve([...raw, raw[0]]);
      sampled = curve.getSpacedPoints(SAMPLES).slice(0, SAMPLES);
    } else {
      const path = new THREE.Path();
      raw.forEach((p, i) => (i === 0 ? path.moveTo(p.x, p.y) : path.lineTo(p.x, p.y)));
      path.closePath();
      sampled = path.getSpacedPoints(SAMPLES).slice(0, SAMPLES);
    }
    const off = sec.offset_mm * MM_TO_SCENE;
    return sampled.map((p) => {
      // Convert CAD (x,y,z) -> Three.js (x, z, -y)
      if (axis === "Z") return new THREE.Vector3(p.x, off, -p.y);
      if (axis === "X") return new THREE.Vector3(off, p.y, -p.x);
      return new THREE.Vector3(p.x, p.y, -off);
    });
  });

  const positions: number[] = [];
  const pushTri = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3) => {
    positions.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
  };

  for (let r = 0; r < rings.length - 1; r++) {
    const ringA = rings[r];
    const ringB = rings[r + 1];
    for (let i = 0; i < SAMPLES; i++) {
      const next = (i + 1) % SAMPLES;
      pushTri(ringA[i], ringA[next], ringB[next]);
      pushTri(ringA[i], ringB[next], ringB[i]);
    }
  }

  // Cap start and end sections
  const capRing = (ring: THREE.Vector3[], reverse: boolean) => {
    const center = new THREE.Vector3();
    ring.forEach((v) => center.add(v));
    center.divideScalar(ring.length);
    for (let i = 0; i < ring.length; i++) {
      const next = (i + 1) % ring.length;
      if (reverse) pushTri(center, ring[next], ring[i]);
      else pushTri(center, ring[i], ring[next]);
    }
  };
  if (rings.length >= 2) {
    capRing(rings[0], true);
    capRing(rings[rings.length - 1], false);
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geom.computeVertexNormals();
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
  boundingBoxMm,
}: {
  preset: CameraPreset;
  nonce: number;
  controlsRef: React.RefObject<OrbitControlsImpl | null>;
  boundingBoxMm: { x: number; y: number; z: number } | null;
}) {
  const { camera } = useThree();

  useEffect(() => {
    const maxDimMm = boundingBoxMm
      ? Math.max(boundingBoxMm.x, boundingBoxMm.y, boundingBoxMm.z, 80)
      : 180;
    const dist = Math.max(1.8, Math.min(8.5, maxDimMm * MM_TO_SCENE * 1.95));
    const targetY = boundingBoxMm ? Math.max(0.25, (boundingBoxMm.z * MM_TO_SCENE) * 0.45) : 0.65;

    const targets: Record<CameraPreset, [number, number, number]> = {
      iso: [dist * 0.82, targetY + dist * 0.56, dist * 0.86],
      front: [0, targetY + dist * 0.12, dist * 1.1],
      side: [dist * 1.1, targetY + dist * 0.12, 0],
      top: [0.001, targetY + dist * 1.25, 0.001],
      fit: [dist * 0.86, targetY + dist * 0.58, dist * 0.9],
    };
    const pos = targets[preset];
    camera.position.set(pos[0], pos[1], pos[2]);
    if (controlsRef.current) {
      controlsRef.current.target.set(0, targetY, 0);
      controlsRef.current.update();
    } else {
      camera.lookAt(0, targetY, 0);
    }
  }, [camera, preset, nonce, controlsRef, boundingBoxMm]);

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
  const cadIr = useWorkspaceStore((s) => s.cadIr);
  const selectedKey = useWorkspaceStore((s) => s.selectedComponentKey);
  const isolatedKey = useWorkspaceStore((s) => s.isolatedComponentKey);
  const renderMode = useWorkspaceStore((s) => s.renderMode);
  const selectComponent = useWorkspaceStore((s) => s.selectComponent);

  const componentStyles = useMemo(() => {
    const map = new Map<string, { materialCode: string; colorHex: string }>();
    cadIr?.components.forEach((c) =>
      map.set(c.component_key, { materialCode: c.material_code, colorHex: c.color_hex })
    );
    return map;
  }, [cadIr]);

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
        const style = componentStyles.get(item.name);
        const pbr = materialPbrProps(style?.materialCode ?? "pla");
        const meshColor = style?.colorHex ?? item.color;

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
              color={meshColor}
              metalness={pbr.metalness}
              roughness={pbr.roughness}
              transparent={pbr.transparent}
              opacity={pbr.opacity}
              envMapIntensity={1.1}
              wireframe={renderMode === "wireframe"}
              clippingPlanes={clippingPlanes}
              side={THREE.DoubleSide}
            />
            {isSelected ? (
              <Edges threshold={18} color={SELECTION_ORANGE} scale={1.003} />
            ) : renderMode === "shaded_edges" ? (
              <Edges threshold={28} color="#14171C" scale={1.001} />
            ) : null}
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
  renderMode: ViewportRenderMode;
  clippingPlanes: THREE.Plane[];
  onSelect: () => void;
}) {
  const pbr = materialPbrProps(materialCode);

  const customGeom = useMemo(() => {
    if (op.op === "extrude_polygon") {
      return buildExtrudedGeometry(
        op.points_2d_mm,
        op.height_mm,
        op.plane,
        Boolean(op.centered),
        false
      );
    }
    if (op.op === "extrude_spline") {
      return buildExtrudedGeometry(
        op.points_2d_mm,
        op.height_mm,
        op.plane,
        Boolean(op.centered),
        true
      );
    }
    if (op.op === "loft_sections") {
      return buildLoftPreviewGeometry(op.axis, op.sections);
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
    if (isCut && !isSelected) return null;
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
    if (isCut && !isSelected) return null;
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

  if (
    (op.op === "extrude_polygon" ||
      op.op === "extrude_spline" ||
      op.op === "loft_sections" ||
      op.op === "revolve_profile") &&
    customGeom
  ) {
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
            title="Cycle Shaded+Edges / Studio PBR / Wireframe"
            onClick={() =>
              setRenderMode(
                renderMode === "shaded_edges"
                  ? "solid"
                  : renderMode === "solid"
                    ? "wireframe"
                    : "shaded_edges"
              )
            }
            className="inline-flex items-center gap-1 px-2 py-1 text-[11px] border cursor-pointer"
            style={{
              borderColor:
                renderMode !== "solid"
                  ? "#FF7139"
                  : isDark
                    ? "#292E36"
                    : "#D8D9D5",
              color:
                renderMode !== "solid"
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
            <span>
              {renderMode === "shaded_edges"
                ? "CAD EDGES"
                : renderMode === "solid"
                  ? "STUDIO"
                  : "WIRE"}
            </span>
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
            <ambientLight intensity={isDark ? 0.35 : 0.55} />
            <directionalLight
              position={[5, 9, 6]}
              intensity={1.35}
              castShadow
              shadow-mapSize-width={1024}
              shadow-mapSize-height={1024}
            />
            <directionalLight position={[-5, 4, -5]} intensity={0.5} />

            {/* Procedural CSP-safe Studio Softbox Reflections (no external HDR fetches) */}
            <Environment resolution={256} frames={1}>
              <Lightformer
                form="rect"
                intensity={2.2}
                position={[0, 6, 2]}
                rotation={[Math.PI / 2, 0, 0]}
                scale={[8, 4, 1]}
                color="#FFFFFF"
              />
              <Lightformer
                form="rect"
                intensity={1.4}
                position={[-6, 3, -3]}
                rotation={[0, Math.PI / 3, 0]}
                scale={[5, 3, 1]}
                color="#DCE6F0"
              />
              <Lightformer
                form="rect"
                intensity={0.9}
                position={[6, 2, -4]}
                rotation={[0, -Math.PI / 3, 0]}
                scale={[5, 2.5, 1]}
                color="#FFF3E8"
              />
            </Environment>

            <ContactShadows
              position={[0, 0.002, 0]}
              opacity={isDark ? 0.55 : 0.32}
              scale={10}
              blur={2.2}
              far={3.5}
              color="#0D1014"
            />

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

            <CameraRig
              preset={cameraPreset}
              nonce={cameraNonce}
              controlsRef={controlsRef}
              boundingBoxMm={boundingBoxMm}
            />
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
