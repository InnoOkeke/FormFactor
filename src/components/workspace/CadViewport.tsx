"use client";

import React, { Suspense, useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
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
  Camera,
  Check,
  Expand,
  Eye,
  Grid3x3,
  Maximize2,
  Moon,
  Paintbrush,
  RotateCw,
  Ruler,
  Scissors,
  Sun,
  X,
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

// Curated tactile material & color swatches for instant one-click styling (Creator + Engineer)
export const QUICK_FINISH_SWATCHES: Array<{
  label: string;
  color: string;
  material: CadComponent["material_code"];
}> = [
  { label: "Racing Red", color: "#C92A2A", material: "petg" },
  { label: "Safety Orange", color: "#FF7139", material: "petg" },
  { label: "Cobalt Blue", color: "#1D5FB8", material: "petg" },
  { label: "Sage Ceramic", color: "#5E8C73", material: "pla" },
  { label: "Matte Carbon", color: "#1A1D22", material: "carbon_fiber_epoxy" },
  { label: "Brushed Alloy", color: "#D4D8DD", material: "al_6061_t6" },
  { label: "Warm Brass", color: "#C99A49", material: "brass_c360" },
  { label: "Chalk White", color: "#F0EFEA", material: "pla" },
  { label: "Smoked Glass", color: "#8DB1C9", material: "acrylic_pmma" },
];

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
  const isCarbon = materialCode === "carbon_fiber_epoxy";
  const isWood = materialCode === "wood_birch_ply";
  const isGlossyPolymer = materialCode === "petg" || materialCode === "abs" || materialCode === "sla_resin";

  return {
    metalness: isMetal ? 0.78 : isCarbon ? 0.22 : 0.05,
    roughness: isMetal
      ? 0.24
      : isAcrylic
        ? 0.08
        : isRubber
          ? 0.88
          : isCarbon
            ? 0.38
            : isWood
              ? 0.74
              : isGlossyPolymer
                ? 0.34
                : 0.46,
    clearcoat: isAcrylic ? 1.0 : isGlossyPolymer ? 0.48 : isCarbon ? 0.25 : 0.0,
    clearcoatRoughness: isAcrylic ? 0.05 : 0.22,
    transparent: isAcrylic,
    opacity: isAcrylic ? 0.56 : 1.0,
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

/**
 * Telephoto 30° product-photography camera rig inspired by showroom studio viewers.
 */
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
    // With a tighter 30° telephoto lens, step back ~2.45x so the hero fills ~68% of frame cleanly
    const dist = Math.max(2.2, Math.min(10.5, maxDimMm * MM_TO_SCENE * 2.45));
    const targetY = boundingBoxMm ? Math.max(0.22, boundingBoxMm.z * MM_TO_SCENE * 0.44) : 0.6;

    const targets: Record<CameraPreset, [number, number, number]> = {
      iso: [dist * 0.78, targetY + dist * 0.48, dist * 0.84],
      front: [0, targetY + dist * 0.1, dist * 1.15],
      side: [dist * 1.15, targetY + dist * 0.1, 0],
      top: [0.001, targetY + dist * 1.32, 0.001],
      fit: [dist * 0.82, targetY + dist * 0.5, dist * 0.88],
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

/**
 * Smooth turntable wrapper so users can admire creations like a physical showroom.
 */
function TurntableGroup({
  enabled,
  children,
}: {
  enabled: boolean;
  children: React.ReactNode;
}) {
  const groupRef = useRef<THREE.Group | null>(null);
  useFrame((_, delta) => {
    if (!groupRef.current) return;
    if (enabled) {
      groupRef.current.rotation.y += Math.min(delta, 0.05) * 0.42;
    }
  });
  return <group ref={groupRef}>{children}</group>;
}

function ExplodableMesh({
  geometry,
  explodeVecMm,
  explodeRatio,
  meshColor,
  pbr,
  isSelected,
  renderMode,
  clippingPlanes,
  onSelect,
}: {
  geometry: THREE.BufferGeometry;
  explodeVecMm: [number, number, number];
  explodeRatio: number;
  meshColor: string | THREE.Color;
  pbr: ReturnType<typeof materialPbrProps>;
  isSelected: boolean;
  renderMode: ViewportRenderMode;
  clippingPlanes: THREE.Plane[];
  onSelect: () => void;
}) {
  const meshRef = useRef<THREE.Mesh | null>(null);

  useFrame((_, delta) => {
    if (!meshRef.current) return;
    const t = Math.min(1, delta * 10);
    const tx = explodeVecMm[0] * explodeRatio;
    const ty = explodeVecMm[1] * explodeRatio;
    const tz = explodeVecMm[2] * explodeRatio;
    meshRef.current.position.x = THREE.MathUtils.lerp(meshRef.current.position.x, tx, t);
    meshRef.current.position.y = THREE.MathUtils.lerp(meshRef.current.position.y, ty, t);
    meshRef.current.position.z = THREE.MathUtils.lerp(meshRef.current.position.z, tz, t);
  });

  return (
    <mesh
      ref={meshRef}
      geometry={geometry}
      castShadow={!pbr.transparent}
      receiveShadow
      onClick={(e) => {
        e.stopPropagation();
        onSelect();
      }}
    >
      <meshPhysicalMaterial
        color={meshColor}
        metalness={pbr.metalness}
        roughness={pbr.roughness}
        clearcoat={pbr.clearcoat}
        clearcoatRoughness={pbr.clearcoatRoughness}
        transparent={pbr.transparent}
        opacity={pbr.opacity}
        depthWrite={!pbr.transparent}
        envMapIntensity={0.85}
        wireframe={renderMode === "wireframe"}
        clippingPlanes={clippingPlanes}
        side={THREE.DoubleSide}
      />
      {isSelected ? (
        <Edges threshold={18} color={SELECTION_ORANGE} scale={1.004} />
      ) : renderMode === "shaded_edges" ? (
        <Edges threshold={32} color="#14171C" scale={1.001} />
      ) : null}
    </mesh>
  );
}

function RealGlbAssembly({
  glbUrl,
  clippingPlanes,
  explodeRatio,
}: {
  glbUrl: string;
  clippingPlanes: THREE.Plane[];
  explodeRatio: number;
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
    const raw: Array<{
      name: string;
      geometry: THREE.BufferGeometry;
      color: THREE.Color;
      center: THREE.Vector3;
    }> = [];
    const globalBox = new THREE.Box3();

    gltf.scene.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const mesh = obj as THREE.Mesh;
        const mat = mesh.material as THREE.MeshStandardMaterial | undefined;
        mesh.geometry.computeBoundingBox();
        const box = mesh.geometry.boundingBox?.clone() ?? new THREE.Box3();
        globalBox.union(box);
        const center = box.getCenter(new THREE.Vector3());
        raw.push({
          name: mesh.name || obj.parent?.name || "component",
          geometry: mesh.geometry,
          color: mat?.color ? mat.color.clone() : new THREE.Color("#D8D9D5"),
          center,
        });
      }
    });

    const asmCenter = globalBox.getCenter(new THREE.Vector3());
    const asmSize = globalBox.getSize(new THREE.Vector3());
    const maxSpan = Math.max(asmSize.x, asmSize.y, asmSize.z, 40);

    return raw.map((item, idx) => {
      const dir = item.center.clone().sub(asmCenter);
      const dist = dir.length();
      // Give the main body/base minimal movement and push outer/upper parts cleanly outward
      let explodeVecMm: [number, number, number];
      if (dist < maxSpan * 0.08) {
        explodeVecMm = [0, 0, 0];
      } else {
        const norm = dir.divideScalar(dist);
        const mag = Math.min(maxSpan * 0.65, dist * 0.85 + maxSpan * 0.14);
        // Slightly lift upper parts in CAD Z so interiors become clearly visible when exploded
        const zBoost = item.center.z > asmCenter.z ? maxSpan * 0.24 : 0;
        explodeVecMm = [norm.x * mag, norm.y * mag, norm.z * mag + zBoost + (idx % 3) * 1.5];
      }
      return { ...item, explodeVecMm };
    });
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
          <ExplodableMesh
            key={`${item.name}-${idx}`}
            geometry={item.geometry}
            explodeVecMm={item.explodeVecMm}
            explodeRatio={explodeRatio}
            meshColor={meshColor}
            pbr={pbr}
            isSelected={isSelected}
            renderMode={renderMode}
            clippingPlanes={clippingPlanes}
            onSelect={() => selectComponent(item.name)}
          />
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
      return buildExtrudedGeometry(op.points_2d_mm, op.height_mm, op.plane, Boolean(op.centered), false);
    }
    if (op.op === "extrude_spline") {
      return buildExtrudedGeometry(op.points_2d_mm, op.height_mm, op.plane, Boolean(op.centered), true);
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
          <meshBasicMaterial color="#171A1F" wireframe transparent opacity={isSelected ? 0.85 : 0.35} />
        ) : (
          <meshPhysicalMaterial
            color={colorHex}
            metalness={pbr.metalness}
            roughness={pbr.roughness}
            clearcoat={pbr.clearcoat}
            transparent={pbr.transparent}
            opacity={pbr.opacity}
            wireframe={renderMode === "wireframe"}
            clippingPlanes={clippingPlanes}
            side={THREE.DoubleSide}
          />
        )}
        {isSelected && !isCut && <Edges threshold={15} color={SELECTION_ORANGE} scale={1.005} />}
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
          <meshBasicMaterial color="#171A1F" wireframe transparent opacity={isSelected ? 0.85 : 0.35} />
        ) : (
          <meshPhysicalMaterial
            color={colorHex}
            metalness={pbr.metalness}
            roughness={pbr.roughness}
            clearcoat={pbr.clearcoat}
            transparent={pbr.transparent}
            opacity={pbr.opacity}
            wireframe={renderMode === "wireframe"}
            clippingPlanes={clippingPlanes}
            side={THREE.DoubleSide}
          />
        )}
        {isSelected && !isCut && <Edges threshold={15} color={SELECTION_ORANGE} scale={1.005} />}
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
        <meshPhysicalMaterial
          color={colorHex}
          metalness={pbr.metalness}
          roughness={pbr.roughness}
          clearcoat={pbr.clearcoat}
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
        <meshPhysicalMaterial
          color={colorHex}
          metalness={pbr.metalness}
          roughness={pbr.roughness}
          clearcoat={pbr.clearcoat}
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
        <meshPhysicalMaterial
          color={colorHex}
          metalness={pbr.metalness}
          roughness={pbr.roughness}
          clearcoat={pbr.clearcoat}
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
  const label =
    selectedBuilt && dims
      ? `${selectedBuilt.name}: ${formatDimension(dims.x, units)} × ${formatDimension(dims.y, units)} × ${formatDimension(dims.z, units)}`
      : dims
        ? `SIZE: ${formatDimension(dims.x, units)} × ${formatDimension(dims.y, units)} × ${formatDimension(dims.z, units)}`
        : `${doc.product_name} · ${doc.components.length} part(s)`;

  const topY = boundingBoxMm ? Math.max(1.1, boundingBoxMm.z * MM_TO_SCENE + 0.55) : 1.9;

  return (
    <Html position={[0, topY, 0]} center distanceFactor={7}>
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
  const studioMode = useWorkspaceStore((s) => s.studioMode);
  const viewportTheme = useWorkspaceStore((s) => s.viewportTheme);
  const renderMode = useWorkspaceStore((s) => s.renderMode);
  const cameraPreset = useWorkspaceStore((s) => s.cameraPreset);
  const cameraNonce = useWorkspaceStore((s) => s.cameraNonce);
  const selectedKey = useWorkspaceStore((s) => s.selectedComponentKey);
  const isolatedKey = useWorkspaceStore((s) => s.isolatedComponentKey);
  const showDimensions = useWorkspaceStore((s) => s.showDimensions);
  const sectionEnabled = useWorkspaceStore((s) => s.sectionEnabled);
  const sectionHeightRatio = useWorkspaceStore((s) => s.sectionHeightRatio);
  const explodeRatio = useWorkspaceStore((s) => s.explodeRatio);
  const turntableEnabled = useWorkspaceStore((s) => s.turntableEnabled);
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
  const setExplodeRatio = useWorkspaceStore((s) => s.setExplodeRatio);
  const toggleTurntable = useWorkspaceStore((s) => s.toggleTurntable);
  const updateComponentAppearance = useWorkspaceStore((s) => s.updateComponentAppearance);

  const controlsRef = useRef<OrbitControlsImpl | null>(null);
  const canvasHostRef = useRef<HTMLDivElement | null>(null);
  const [snapFeedback, setSnapFeedback] = useState(false);
  const [showExplodeBar, setShowExplodeBar] = useState(false);

  const isDark = viewportTheme === "dark";
  const selectedComp = cadIr?.components.find((c) => c.component_key === selectedKey) ?? null;

  const clippingPlanes = useMemo(() => {
    if (!sectionEnabled) return [];
    const maxY = Math.max(2.5, (boundingBoxMm?.z ?? 200) * MM_TO_SCENE);
    return [new THREE.Plane(new THREE.Vector3(0, -1, 0), maxY * sectionHeightRatio)];
  }, [sectionEnabled, sectionHeightRatio, boundingBoxMm]);

  function handleStudioSnapshot() {
    const canvasEl = canvasHostRef.current?.querySelector("canvas");
    if (!canvasEl) return;
    try {
      const dataUrl = canvasEl.toDataURL("image/png");
      const slug =
        (cadIr?.product_name || "formfactor_design")
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "_")
          .replace(/^_|_$/g, "") || "formfactor_design";
      const a = document.createElement("a");
      a.href = dataUrl;
      a.download = `${slug}_studio.png`;
      a.click();
      setSnapFeedback(true);
      setTimeout(() => setSnapFeedback(false), 1800);
    } catch {
      // ignore snapshot failure
    }
  }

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
          <span className="font-semibold">
            {studioMode === "creator" ? "3D SHOWROOM" : "3D VIEWPORT"}
          </span>
          {glbDataUrl ? (
            <span
              className="px-1.5 py-0.5 text-[10px] font-semibold"
              style={{ backgroundColor: "#267A61", color: "#F5F4F0" }}
            >
              {studioMode === "creator"
                ? stepRoundtripVerified
                  ? "READY TO PRINT · VERIFIED"
                  : "3D MODEL READY"
                : stepRoundtripVerified
                  ? "OPENCASCADE B-REP · VERIFIED"
                  : "OPENCASCADE GLB"}
            </span>
          ) : cadIr ? (
            <span
              className="px-1.5 py-0.5 text-[10px] font-semibold border border-[#FF7139]"
              style={{ color: "#FF7139" }}
            >
              PREVIEW · BUILD FOR SOLID 3D
            </span>
          ) : (
            <span className="text-[11px] opacity-60">READY TO CREATE</span>
          )}
        </div>

        {/* Camera Preset, Showroom & Inspection Controls */}
        <div className="flex flex-wrap items-center gap-1">
          {(["iso", "front", "side", "top"] as CameraPreset[]).map((preset) => (
            <button
              key={preset}
              type="button"
              onClick={() => triggerCameraPreset(preset)}
              className="px-2 py-1 text-[11px] uppercase border transition-colors cursor-pointer"
              style={{
                borderColor:
                  cameraPreset === preset ? "#FF7139" : isDark ? "#292E36" : "#D8D9D5",
                color:
                  cameraPreset === preset ? "#FF7139" : isDark ? "#D8D9D5" : "#292E36",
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

          {/* Exploded Assembly View */}
          <button
            type="button"
            title="Explode assembly to see inside parts"
            disabled={!glbDataUrl}
            onClick={() => {
              const nextOpen = !showExplodeBar;
              setShowExplodeBar(nextOpen);
              if (nextOpen && explodeRatio === 0) setExplodeRatio(0.65);
              if (!nextOpen) setExplodeRatio(0);
            }}
            className="inline-flex items-center gap-1 px-2 py-1 text-[11px] border disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
            style={{
              borderColor:
                explodeRatio > 0 || showExplodeBar
                  ? "#FF7139"
                  : isDark
                    ? "#292E36"
                    : "#D8D9D5",
              color:
                explodeRatio > 0 || showExplodeBar
                  ? "#FF7139"
                  : isDark
                    ? "#D8D9D5"
                    : "#292E36",
            }}
          >
            <Expand className="w-3.5 h-3.5" />
            <span>EXPLODE</span>
          </button>

          {/* Showroom Turntable Spin */}
          <button
            type="button"
            title="Toggle smooth showroom turntable rotation"
            disabled={!cadIr && !glbDataUrl}
            onClick={toggleTurntable}
            className="inline-flex items-center gap-1 px-2 py-1 text-[11px] border disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
            style={{
              borderColor: turntableEnabled ? "#FF7139" : isDark ? "#292E36" : "#D8D9D5",
              color: turntableEnabled ? "#FF7139" : isDark ? "#D8D9D5" : "#292E36",
            }}
          >
            <RotateCw className={`w-3.5 h-3.5 ${turntableEnabled ? "animate-spin" : ""}`} />
            <span className="hidden sm:inline">SPIN</span>
          </button>

          {/* Studio Snapshot PNG */}
          <button
            type="button"
            title="Save a crisp 3D Studio Snapshot PNG"
            disabled={!cadIr && !glbDataUrl}
            onClick={handleStudioSnapshot}
            className="inline-flex items-center gap-1 px-2 py-1 text-[11px] border disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
            style={{
              borderColor: snapFeedback ? "#267A61" : isDark ? "#292E36" : "#D8D9D5",
              color: snapFeedback ? "#267A61" : isDark ? "#D8D9D5" : "#292E36",
            }}
          >
            {snapFeedback ? <Check className="w-3.5 h-3.5" /> : <Camera className="w-3.5 h-3.5" />}
            <span className="hidden sm:inline">{snapFeedback ? "SAVED" : "SNAP"}</span>
          </button>

          <span className="mx-1 opacity-30">|</span>

          <button
            type="button"
            title="Cycle Studio PBR / CAD Edges / Wireframe"
            onClick={() =>
              setRenderMode(
                renderMode === "solid"
                  ? "shaded_edges"
                  : renderMode === "shaded_edges"
                    ? "wireframe"
                    : "solid"
              )
            }
            className="inline-flex items-center gap-1 px-2 py-1 text-[11px] border cursor-pointer"
            style={{
              borderColor: renderMode !== "solid" ? "#FF7139" : isDark ? "#292E36" : "#D8D9D5",
              color: renderMode !== "solid" ? "#FF7139" : isDark ? "#D8D9D5" : "#292E36",
            }}
          >
            {renderMode === "wireframe" ? (
              <Grid3x3 className="w-3.5 h-3.5" />
            ) : (
              <Box className="w-3.5 h-3.5" />
            )}
            <span>
              {renderMode === "solid"
                ? "STUDIO"
                : renderMode === "shaded_edges"
                  ? "EDGES"
                  : "WIRE"}
            </span>
          </button>

          <button
            type="button"
            title="Isolate selected part"
            disabled={!selectedKey}
            onClick={() => toggleIsolateComponent(selectedKey)}
            className="p-1 border disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
            style={{
              borderColor: isolatedKey ? "#FF7139" : isDark ? "#292E36" : "#D8D9D5",
              color: isolatedKey ? "#FF7139" : isDark ? "#D8D9D5" : "#292E36",
            }}
          >
            <Eye className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            title="Toggle dimension callout"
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
            title="Toggle cutaway section plane"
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
            title="Switch dark/light studio backdrop"
            onClick={() => setViewportTheme(isDark ? "light" : "dark")}
            className="p-1 border cursor-pointer"
            style={{ borderColor: isDark ? "#292E36" : "#D8D9D5" }}
          >
            {isDark ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
          </button>
        </div>
      </div>

      {/* Interactive Exploded Assembly Slider */}
      {showExplodeBar && glbDataUrl && (
        <div
          className="px-3 py-1.5 border-b flex items-center gap-3 text-xs font-tech z-10"
          style={{
            backgroundColor: isDark ? "#171A1F" : "#ECEBE6",
            borderColor: isDark ? "#292E36" : "#D8D9D5",
            color: isDark ? "#D8D9D5" : "#292E36",
          }}
        >
          <span style={{ color: "#FF7139" }}>EXPLODE ASSEMBLY</span>
          <input
            type="range"
            min={0}
            max={1}
            step={0.02}
            value={explodeRatio}
            onChange={(e) => setExplodeRatio(parseFloat(e.target.value))}
            className="flex-1 accent-[#FF7139]"
          />
          <span>{Math.round(explodeRatio * 100)}%</span>
          <button
            type="button"
            onClick={() => {
              setExplodeRatio(0);
              setShowExplodeBar(false);
            }}
            className="px-1.5 py-0.5 text-[10px] border border-[var(--border-subtle)] hover:border-[#FF7139] cursor-pointer"
          >
            RESET
          </button>
        </div>
      )}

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
          <span style={{ color: "#FF7139" }}>CUTAWAY PLANE</span>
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

      {/* Three.js Showroom WebGL Canvas */}
      <div ref={canvasHostRef} className="relative flex-1 w-full">
        {!cadIr && !glbDataUrl ? (
          <div
            className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center cad-grid-viewport-dark"
            style={{
              backgroundColor: isDark ? "#171A1F" : "#F5F4F0",
              color: isDark ? "#D8D9D5" : "#292E36",
            }}
          >
            <div
              className="border border-[#292E36] px-6 py-5 max-w-md space-y-2.5"
              style={{ backgroundColor: isDark ? "#20242B" : "#FFFFFF" }}
            >
              <div className="font-tech text-xs text-[#FF7139] font-semibold">
                {studioMode === "creator"
                  ? "3D CREATOR SHOWROOM READY"
                  : "ENGINEERING VIEWPORT READY"}
              </div>
              <p className="text-sm font-medium leading-relaxed">
                {studioMode === "creator"
                  ? "Pick a starter idea on the left or describe anything you want to create — from a fluted planter or gaming headset stand to a GT sports car."
                  : "Describe a physical product in the AI Assistant panel to generate a parametric CadQuery assembly and verified OpenCascade B-Rep solids."}
              </p>
              <p className="text-xs opacity-65 font-tech">
                DRAG: Orbit · RIGHT-DRAG: Pan · SCROLL: Zoom · CLICK PART: Recolor &amp; Edit
              </p>
            </div>
          </div>
        ) : (
          <Canvas
            shadows="percentage"
            dpr={[1, 2]}
            gl={{
              antialias: true,
              localClippingEnabled: true,
              preserveDrawingBuffer: true,
              toneMapping: THREE.NeutralToneMapping,
              toneMappingExposure: isDark ? 1.06 : 1.02,
            }}
            camera={{ position: [2.8, 2.1, 3.0], fov: 30, near: 0.01, far: 120 }}
            onPointerMissed={() => selectComponent(null)}
          >
            <color attach="background" args={[isDark ? "#171A1F" : "#F5F4F0"]} />

            {/* AcreOS-grade 3-Point Product Photography Lighting: Warm Key + Cool Rim + Soft Fill */}
            <hemisphereLight
              args={["#FFFBEF", isDark ? "#2A3342" : "#D7E2FF", isDark ? 0.55 : 0.72]}
            />
            <directionalLight
              position={[-5.5, 10, 6]}
              intensity={1.75}
              color="#FFF0D8"
              castShadow
              shadow-mapSize-width={2048}
              shadow-mapSize-height={2048}
              shadow-bias={-0.0002}
              shadow-normalBias={0.015}
              shadow-radius={3}
              shadow-camera-near={0.5}
              shadow-camera-far={30}
              shadow-camera-left={-5}
              shadow-camera-right={5}
              shadow-camera-top={5}
              shadow-camera-bottom={-5}
            />
            <directionalLight position={[5, 4.5, -6]} intensity={1.15} color="#DFEDFF" />

            {/* Procedural CSP-safe Studio Softbox Reflections (no external HDR fetches) */}
            <Environment resolution={256} frames={1}>
              <Lightformer
                form="rect"
                intensity={2.4}
                position={[0, 7, 2]}
                rotation={[Math.PI / 2, 0, 0]}
                scale={[9, 4.5, 1]}
                color="#FFFDF8"
              />
              <Lightformer
                form="rect"
                intensity={1.6}
                position={[-6, 3.5, -2]}
                rotation={[0, Math.PI / 3, 0]}
                scale={[5.5, 3, 1]}
                color="#DCE8F8"
              />
              <Lightformer
                form="rect"
                intensity={1.1}
                position={[6, 2.5, -4]}
                rotation={[0, -Math.PI / 3, 0]}
                scale={[5, 2.5, 1]}
                color="#FFF2E2"
              />
            </Environment>

            <ContactShadows
              position={[0, 0.002, 0]}
              opacity={isDark ? 0.62 : 0.36}
              scale={10}
              blur={2.1}
              far={3.5}
              color="#0B0E12"
            />

            <Grid
              args={[12, 12]}
              cellSize={0.2}
              cellThickness={0.5}
              cellColor={isDark ? "#21262E" : "#E4E5E0"}
              sectionSize={1.0}
              sectionThickness={1.0}
              sectionColor={isDark ? "#2E343E" : "#C8CAC4"}
              fadeDistance={14}
              position={[0, 0, 0]}
            />
            {studioMode === "engineer" && <axesHelper args={[0.7]} />}

            <CameraRig
              preset={cameraPreset}
              nonce={cameraNonce}
              controlsRef={controlsRef}
              boundingBoxMm={boundingBoxMm}
            />
            <OrbitControls
              ref={controlsRef}
              makeDefault
              enableDamping
              dampingFactor={0.07}
              maxPolarAngle={Math.PI / 2 - 0.03}
            />

            <TurntableGroup enabled={turntableEnabled}>
              <Suspense fallback={null}>
                {glbDataUrl ? (
                  <RealGlbAssembly
                    glbUrl={glbDataUrl}
                    clippingPlanes={clippingPlanes}
                    explodeRatio={explodeRatio}
                  />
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
            </TurntableGroup>

            <DimensionOverlay
              doc={cadIr}
              boundingBoxMm={boundingBoxMm}
              selectedComponentKey={selectedKey}
            />
          </Canvas>
        )}

        {/* Floating Live Paint & Finish Bar whenever a Part is Selected */}
        {selectedKey && selectedComp && (
          <div
            className="absolute bottom-3 left-3 right-3 sm:right-auto max-w-[540px] px-3 py-2 border border-[#FF7139] text-xs font-tech flex flex-wrap items-center gap-2 z-10"
            style={{ backgroundColor: "#171A1F", color: "#F5F4F0" }}
          >
            <div className="flex items-center gap-1.5 pr-1">
              <Paintbrush className="w-3.5 h-3.5 text-[#FF7139] shrink-0" />
              <span className="font-semibold truncate max-w-[160px]">{selectedComp.name}</span>
              {isolatedKey === selectedKey && (
                <span className="text-[10px] text-[#FF7139]">[ISOLATED]</span>
              )}
            </div>
            <div className="flex items-center gap-1.5 flex-wrap">
              {QUICK_FINISH_SWATCHES.map((sw) => {
                const active =
                  selectedComp.color_hex.toLowerCase() === sw.color.toLowerCase();
                return (
                  <button
                    key={sw.label}
                    type="button"
                    title={`${sw.label} (${sw.material})`}
                    onClick={() =>
                      updateComponentAppearance(selectedKey, sw.color, sw.material)
                    }
                    className="w-5 h-5 border transition-transform hover:scale-110 cursor-pointer"
                    style={{
                      backgroundColor: sw.color,
                      borderColor: active ? "#FF7139" : "#444B57",
                      borderWidth: active ? "2px" : "1px",
                    }}
                  />
                );
              })}
            </div>
            <button
              type="button"
              title="Deselect part"
              onClick={() => selectComponent(null)}
              className="ml-auto p-0.5 text-[#D8D9D5] hover:text-[#FF7139] cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
