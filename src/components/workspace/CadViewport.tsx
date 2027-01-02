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
  Crosshair,
  DoorOpen,
  Expand,
  Eye,
  Fan,
  Grid3x3,
  Lightbulb,
  Maximize2,
  Minus,
  Moon,
  Paintbrush,
  Play,
  Plus,
  RotateCw,
  Ruler,
  Scissors,
  SlidersHorizontal,
  Square,
  Sun,
  X,
} from "lucide-react";
import type { CadComponent, CadIrDocument, CadOperation } from "@/lib/cad-ir/schema";
import { formatDimension } from "@/lib/cad-ir/codegen";
import {
  inferFallbackInteractions,
  type ObjectInteraction,
} from "@/lib/cad-ir/interactions";
import {
  useWorkspaceStore,
  type CameraPreset,
  type ViewportRenderMode,
} from "@/store/workspace-store";

const DEG2RAD = Math.PI / 180;
const SELECTION_ORANGE = "#FF7139";
const MM_TO_SCENE = 0.01;

export const QUICK_FINISH_SWATCHES: Array<{
  label: string;
  color: string;
  material: CadComponent["material_code"];
}> = [
  { label: "Racing Red", color: "#C92A2A", material: "petg" },
  { label: "Safety Orange", color: "#FF7139", material: "petg" },
  { label: "Tractor Blue", color: "#1D5FB8", material: "petg" },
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
  const isGlossyPolymer =
    materialCode === "petg" || materialCode === "abs" || materialCode === "sla_resin";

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
    opacity: isAcrylic ? 0.54 : 1.0,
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
    sampled.forEach((p, idx) => (idx === 0 ? shape.moveTo(p.x, p.y) : shape.lineTo(p.x, p.y)));
  } else {
    pts.forEach((p, idx) => (idx === 0 ? shape.moveTo(p.x, p.y) : shape.lineTo(p.x, p.y)));
  }
  shape.closePath();
  const depth = heightMm * MM_TO_SCENE;
  const geom = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false });
  if (centered) geom.translate(0, 0, -depth / 2);
  if (plane === "XY") geom.rotateX(-Math.PI / 2);
  else if (plane === "YZ") geom.rotateY(Math.PI / 2);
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

function buildLatheGeometry(points2d: [number, number][], angleDeg: number): THREE.LatheGeometry {
  const pts = points2d.map(
    ([r, z]) => new THREE.Vector2(Math.max(0.0001, r * MM_TO_SCENE), z * MM_TO_SCENE)
  );
  return new THREE.LatheGeometry(pts, 40, 0, angleDeg * DEG2RAD);
}

function CameraRig({
  preset,
  nonce,
  zoomCommand,
  controlsRef,
  boundingBoxMm,
}: {
  preset: CameraPreset;
  nonce: number;
  zoomCommand: { dir: "in" | "out"; nonce: number } | null;
  controlsRef: React.RefObject<OrbitControlsImpl | null>;
  boundingBoxMm: { x: number; y: number; z: number } | null;
}) {
  const { camera } = useThree();
  const desiredPosRef = useRef<THREE.Vector3 | null>(null);
  const desiredTargetRef = useRef<THREE.Vector3 | null>(null);

  useEffect(() => {
    const maxDimMm = boundingBoxMm
      ? Math.max(boundingBoxMm.x, boundingBoxMm.y, boundingBoxMm.z, 80)
      : 180;
    const dist = Math.max(2.1, Math.min(10.5, maxDimMm * MM_TO_SCENE * 2.35));
    const targetY = boundingBoxMm ? Math.max(0.22, boundingBoxMm.z * MM_TO_SCENE * 0.44) : 0.6;

    const targets: Record<CameraPreset, [number, number, number]> = {
      iso: [dist * 0.78, targetY + dist * 0.5, dist * 0.84],
      front: [dist * 1.15, targetY + dist * 0.14, 0],
      side: [0, targetY + dist * 0.14, dist * 1.15],
      top: [0.001, targetY + dist * 1.32, 0.001],
      fit: [dist * 0.82, targetY + dist * 0.52, dist * 0.88],
    };
    const p = targets[preset];
    desiredPosRef.current = new THREE.Vector3(p[0], p[1], p[2]);
    desiredTargetRef.current = new THREE.Vector3(0, targetY, 0);
  }, [preset, nonce, boundingBoxMm]);

  useEffect(() => {
    if (!zoomCommand || !controlsRef.current) return;
    const ctrl = controlsRef.current;
    const offset = camera.position.clone().sub(ctrl.target);
    const factor = zoomCommand.dir === "in" ? 0.78 : 1.28;
    const nextLen = THREE.MathUtils.clamp(offset.length() * factor, 0.7, 18);
    offset.setLength(nextLen);
    desiredPosRef.current = ctrl.target.clone().add(offset);
    desiredTargetRef.current = ctrl.target.clone();
  }, [zoomCommand, camera, controlsRef]);

  useFrame((_, delta) => {
    if (!desiredPosRef.current || !desiredTargetRef.current) return;
    const alpha = Math.min(1, delta * 7.5);
    camera.position.lerp(desiredPosRef.current, alpha);
    if (controlsRef.current) {
      controlsRef.current.target.lerp(desiredTargetRef.current, alpha);
      controlsRef.current.update();
    }
    if (
      camera.position.distanceTo(desiredPosRef.current) < 0.015 &&
      (!controlsRef.current ||
        controlsRef.current.target.distanceTo(desiredTargetRef.current) < 0.015)
    ) {
      desiredPosRef.current = null;
      desiredTargetRef.current = null;
    }
  });

  return null;
}

interface VehicleMotionRef {
  x: number;
  z: number;
  heading: number;
  speed: number;
  wheelAngle: number;
  steerRad: number;
}

/**
 * Universal Interaction-Driven Part Mesh:
 * Executes ONLY the AI-authored interactions that explicitly target this part key!
 */
function DynamicInteractivePart({
  item,
  interactions,
  boolState,
  numState,
  explodeRatio,
  meshColor,
  pbr,
  isSelected,
  isHovered,
  renderMode,
  clippingPlanes,
  vehicleRef,
  onSelect,
  onHover,
}: {
  item: {
    name: string;
    label: string;
    geometry: THREE.BufferGeometry;
    centerMm: THREE.Vector3;
    explodeVecMm: [number, number, number];
  };
  interactions: ObjectInteraction[];
  boolState: Record<string, boolean>;
  numState: Record<string, number>;
  explodeRatio: number;
  meshColor: string | THREE.Color;
  pbr: ReturnType<typeof materialPbrProps>;
  isSelected: boolean;
  isHovered: boolean;
  renderMode: ViewportRenderMode;
  clippingPlanes: THREE.Plane[];
  vehicleRef: React.MutableRefObject<VehicleMotionRef>;
  onSelect: () => void;
  onHover: (hovered: boolean) => void;
}) {
  const pivotRef = useRef<THREE.Group | null>(null);
  const spinRef = useRef<THREE.Group | null>(null);
  const matRef = useRef<THREE.MeshPhysicalMaterial | null>(null);
  const continuousSpinRef = useRef(0);

  const centeredGeom = useMemo(() => {
    const g = item.geometry.clone();
    g.translate(-item.centerMm.x, -item.centerMm.y, -item.centerMm.z);
    return g;
  }, [item.geometry, item.centerMm]);

  useEffect(() => () => centeredGeom.dispose(), [centeredGeom]);

  // Pre-match ONLY interactions that explicitly reference this part's key
  const matched = useMemo(() => {
    const k = item.name;
    const lights = interactions.filter(
      (ix): ix is Extract<ObjectInteraction, { type: "light" }> =>
        ix.type === "light" && ix.target_keys.includes(k)
    );
    const slides = interactions.filter(
      (ix): ix is Extract<ObjectInteraction, { type: "slide" }> =>
        ix.type === "slide" && ix.target_keys.includes(k)
    );
    const rotates = interactions.filter(
      (ix): ix is Extract<ObjectInteraction, { type: "rotate" }> =>
        ix.type === "rotate" && ix.target_keys.includes(k)
    );
    const drive = interactions.find(
      (ix): ix is Extract<ObjectInteraction, { type: "drive" }> =>
        ix.type === "drive" &&
        (ix.wheel_keys.includes(k) ||
          ix.front_wheel_keys.includes(k) ||
          ix.steering_keys.includes(k) ||
          ix.crank_keys.includes(k))
    );
    return {
      lights,
      slides,
      rotates,
      isWheel: Boolean(drive?.wheel_keys.includes(k)),
      isFrontWheel: Boolean(drive?.front_wheel_keys.includes(k)),
      isSteering: Boolean(drive?.steering_keys.includes(k)),
      isCrank: Boolean(drive?.crank_keys.includes(k)),
    };
  }, [interactions, item.name]);

  useFrame((state, delta) => {
    const dt = Math.min(delta, 0.05);
    if (!pivotRef.current || !spinRef.current) return;

    let tx = item.centerMm.x + item.explodeVecMm[0] * explodeRatio;
    let ty = item.centerMm.y + item.explodeVecMm[1] * explodeRatio;
    let tz = item.centerMm.z + item.explodeVecMm[2] * explodeRatio;
    let rotX = 0;
    let rotY = 0;
    let rotZ = 0;

    // 1. Slide interactions (open lid, open canopy/cabin, pull drawer)
    for (const sl of matched.slides) {
      if (boolState[sl.id]) {
        tx += sl.offset_mm[0];
        ty += sl.offset_mm[1];
        tz += sl.offset_mm[2];
        rotX += sl.tilt_deg[0] * DEG2RAD;
        rotY += sl.tilt_deg[1] * DEG2RAD;
        rotZ += sl.tilt_deg[2] * DEG2RAD;
      }
    }

    // 2. Rotate interactions (angle slider OR continuous spinning blades/rotors/gears)
    let spinX = 0;
    let spinY = 0;
    let spinZ = 0;
    for (const rot of matched.rotates) {
      if (rot.continuous) {
        if (boolState[rot.id]) {
          const radPerSec = (rot.rpm * 2 * Math.PI) / 60;
          continuousSpinRef.current += dt * Math.min(radPerSec, 38);
        }
        if (rot.axis === "X") spinX += continuousSpinRef.current;
        else if (rot.axis === "Y") spinY += continuousSpinRef.current;
        else spinZ += continuousSpinRef.current;
      } else {
        const angleRad = (numState[rot.id] ?? 0) * DEG2RAD;
        if (rot.axis === "X") rotX += angleRad;
        else if (rot.axis === "Y") rotY += angleRad;
        else rotZ += angleRad;
      }
    }

    // 3. Drive interactions (ONLY for vehicles that explicitly declare a drive interaction!)
    if (matched.isWheel) {
      if (matched.isFrontWheel) rotZ += vehicleRef.current.steerRad;
      spinY += vehicleRef.current.wheelAngle;
    }
    if (matched.isSteering) {
      if (/handlebar|fork/.test(item.name.toLowerCase())) {
        rotZ += vehicleRef.current.steerRad;
      } else {
        rotX += vehicleRef.current.steerRad * 2.1;
      }
    }
    if (matched.isCrank) {
      spinY += vehicleRef.current.wheelAngle * 0.65;
    }

    const alpha = Math.min(1, dt * 8);
    pivotRef.current.position.x = THREE.MathUtils.lerp(pivotRef.current.position.x, tx, alpha);
    pivotRef.current.position.y = THREE.MathUtils.lerp(pivotRef.current.position.y, ty, alpha);
    pivotRef.current.position.z = THREE.MathUtils.lerp(pivotRef.current.position.z, tz, alpha);
    pivotRef.current.rotation.x = THREE.MathUtils.lerp(pivotRef.current.rotation.x, rotX, alpha);
    pivotRef.current.rotation.y = THREE.MathUtils.lerp(pivotRef.current.rotation.y, rotY, alpha);
    pivotRef.current.rotation.z = THREE.MathUtils.lerp(pivotRef.current.rotation.z, rotZ, alpha);

    spinRef.current.rotation.set(spinX, spinY, spinZ);

    // 4. Pulsing beacon / dynamic emissive light update
    if (matRef.current) {
      const activeLight = matched.lights.find((l) => boolState[l.id] ?? l.default_on);
      if (activeLight) {
        const level = activeLight.dimmable ? (numState[activeLight.id] ?? 0.85) : 1.0;
        const pulseMul = activeLight.pulse
          ? 0.55 + 0.45 * Math.sin(state.clock.elapsedTime * 7)
          : 1.0;
        matRef.current.emissiveIntensity = (2.2 + level * 4.2) * pulseMul;
      } else {
        matRef.current.emissiveIntensity = isHovered && !isSelected ? 0.35 : 0;
      }
    }
  });

  const activeLight = matched.lights.find((l) => boolState[l.id] ?? l.default_on);
  const emissiveHex = activeLight
    ? activeLight.color
    : isHovered && !isSelected
      ? "#382218"
      : "#000000";

  return (
    <group ref={pivotRef} position={[item.centerMm.x, item.centerMm.y, item.centerMm.z]}>
      <group ref={spinRef}>
        <mesh
          geometry={centeredGeom}
          castShadow={!pbr.transparent}
          receiveShadow
          onPointerOver={(e) => {
            e.stopPropagation();
            onHover(true);
            document.body.style.cursor = "pointer";
          }}
          onPointerOut={(e) => {
            e.stopPropagation();
            onHover(false);
            document.body.style.cursor = "auto";
          }}
          onClick={(e) => {
            e.stopPropagation();
            onSelect();
          }}
        >
          <meshPhysicalMaterial
            ref={matRef}
            color={meshColor}
            emissive={emissiveHex}
            emissiveIntensity={activeLight ? 2.4 : isHovered && !isSelected ? 0.35 : 0}
            metalness={pbr.metalness}
            roughness={pbr.roughness}
            clearcoat={pbr.clearcoat}
            clearcoatRoughness={pbr.clearcoatRoughness}
            transparent={pbr.transparent}
            opacity={pbr.opacity}
            depthWrite={!pbr.transparent}
            envMapIntensity={0.88}
            wireframe={renderMode === "wireframe"}
            clippingPlanes={clippingPlanes}
            side={THREE.DoubleSide}
          />
          {isSelected ? (
            <Edges threshold={18} color={SELECTION_ORANGE} scale={1.005} />
          ) : isHovered ? (
            <Edges threshold={24} color="#FFB28C" scale={1.003} />
          ) : renderMode === "shaded_edges" ? (
            <Edges threshold={32} color="#14171C" scale={1.001} />
          ) : null}
        </mesh>
      </group>
    </group>
  );
}

function RealGlbAssembly({
  glbUrl,
  clippingPlanes,
  interactions,
  keysPressedRef,
  onHoverChange,
}: {
  glbUrl: string;
  clippingPlanes: THREE.Plane[];
  interactions: ObjectInteraction[];
  keysPressedRef: React.MutableRefObject<Set<string>>;
  onHoverChange: (part: { key: string; label: string } | null) => void;
}) {
  const gltf = useGLTF(glbUrl);
  const cadIr = useWorkspaceStore((s) => s.cadIr);
  const selectedKey = useWorkspaceStore((s) => s.selectedComponentKey);
  const isolatedKey = useWorkspaceStore((s) => s.isolatedComponentKey);
  const renderMode = useWorkspaceStore((s) => s.renderMode);
  const explodeRatio = useWorkspaceStore((s) => s.explodeRatio);
  const turntableEnabled = useWorkspaceStore((s) => s.turntableEnabled);
  const boolState = useWorkspaceStore((s) => s.interactionBoolState);
  const numState = useWorkspaceStore((s) => s.interactionNumState);
  const selectComponent = useWorkspaceStore((s) => s.selectComponent);

  const [hoveredKey, setHoveredKey] = useState<string | null>(null);
  const rootGroupRef = useRef<THREE.Group | null>(null);
  const vehicleRef = useRef<VehicleMotionRef>({
    x: 0,
    z: 0,
    heading: 0,
    speed: 0,
    wheelAngle: 0,
    steerRad: 0,
  });

  const driveInteraction = useMemo(
    () =>
      interactions.find(
        (ix): ix is Extract<ObjectInteraction, { type: "drive" }> => ix.type === "drive"
      ) ?? null,
    [interactions]
  );

  const hoverInteraction = useMemo(
    () =>
      interactions.find(
        (ix): ix is Extract<ObjectInteraction, { type: "rotate" }> =>
          ix.type === "rotate" && ix.continuous && ix.hover_lift_mm > 0
      ) ?? null,
    [interactions]
  );

  useEffect(() => {
    vehicleRef.current = { x: 0, z: 0, heading: 0, speed: 0, wheelAngle: 0, steerRad: 0 };
    if (rootGroupRef.current) {
      rootGroupRef.current.position.set(0, 0, 0);
      rootGroupRef.current.rotation.set(0, 0, 0);
    }
  }, [glbUrl]);

  const componentStyles = useMemo(() => {
    const map = new Map<string, { name: string; materialCode: string; colorHex: string }>();
    cadIr?.components.forEach((c) =>
      map.set(c.component_key, {
        name: c.name,
        materialCode: c.material_code,
        colorHex: c.color_hex,
      })
    );
    return map;
  }, [cadIr]);

  const { items, partCenterMap, wheelRadiusMm } = useMemo(() => {
    const raw: Array<{
      name: string;
      label: string;
      geometry: THREE.BufferGeometry;
      color: THREE.Color;
      centerMm: THREE.Vector3;
      sizeMm: THREE.Vector3;
    }> = [];
    const globalBox = new THREE.Box3();

    gltf.scene.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const mesh = obj as THREE.Mesh;
        const mat = mesh.material as THREE.MeshStandardMaterial | undefined;
        mesh.geometry.computeBoundingBox();
        const box = mesh.geometry.boundingBox?.clone() ?? new THREE.Box3();
        globalBox.union(box);
        const centerMm = box.getCenter(new THREE.Vector3());
        const sizeMm = box.getSize(new THREE.Vector3());
        const key = mesh.name || obj.parent?.name || "component";
        const label = componentStyles.get(key)?.name || key.replace(/_/g, " ");
        raw.push({
          name: key,
          label,
          geometry: mesh.geometry,
          color: mat?.color ? mat.color.clone() : new THREE.Color("#D8D9D5"),
          centerMm,
          sizeMm,
        });
      }
    });

    const asmCenter = globalBox.getCenter(new THREE.Vector3());
    const asmSize = globalBox.getSize(new THREE.Vector3());
    const maxSpan = Math.max(asmSize.x, asmSize.y, asmSize.z, 40);
    const centers = new Map<string, [number, number, number]>();
    const wheelRadii: number[] = [];

    const processed = raw.map((item, idx) => {
      centers.set(item.name, [
        item.centerMm.x * MM_TO_SCENE,
        item.centerMm.z * MM_TO_SCENE,
        -item.centerMm.y * MM_TO_SCENE,
      ]);
      if (driveInteraction?.wheel_keys.includes(item.name)) {
        wheelRadii.push(Math.max(8, item.sizeMm.z * 0.5));
      }
      const dir = item.centerMm.clone().sub(asmCenter);
      const dist = dir.length();
      let explodeVecMm: [number, number, number];
      if (dist < maxSpan * 0.08) {
        explodeVecMm = [0, 0, 0];
      } else {
        const norm = dir.divideScalar(dist);
        const mag = Math.min(maxSpan * 0.65, dist * 0.85 + maxSpan * 0.14);
        const zBoost = item.centerMm.z > asmCenter.z ? maxSpan * 0.24 : 0;
        explodeVecMm = [norm.x * mag, norm.y * mag, norm.z * mag + zBoost + (idx % 3) * 1.5];
      }
      return { ...item, explodeVecMm };
    });

    const avgR =
      wheelRadii.length > 0
        ? wheelRadii.reduce((a, b) => a + b, 0) / wheelRadii.length
        : 16.5;

    return { items: processed, partCenterMap: centers, wheelRadiusMm: avgR };
  }, [gltf.scene, componentStyles, driveInteraction]);

  useFrame((state, delta) => {
    const dt = Math.min(delta, 0.05);
    if (!rootGroupRef.current) return;

    const v = vehicleRef.current;
    const keys = keysPressedRef.current;
    const isDriving = driveInteraction ? Boolean(boolState[driveInteraction.id]) : false;

    if (driveInteraction) {
      const steerInput =
        (keys.has("a") || keys.has("arrowleft") ? 1 : 0) -
        (keys.has("d") || keys.has("arrowright") ? 1 : 0);
      const sliderSteer = numState[driveInteraction.id] ?? 0;
      const desiredDeg =
        steerInput !== 0 ? steerInput * driveInteraction.max_steer_deg : sliderSteer;
      v.steerRad = THREE.MathUtils.lerp(v.steerRad, desiredDeg * DEG2RAD, Math.min(1, dt * 10));

      const throttle =
        (keys.has("w") || keys.has("arrowup") ? 1 : 0) -
        (keys.has("s") || keys.has("arrowdown") ? 1 : 0);

      if (isDriving || throttle !== 0) {
        const targetSpeed = throttle !== 0 ? throttle * 1.45 : isDriving ? 0.95 : 0;
        v.speed = THREE.MathUtils.lerp(v.speed, targetSpeed, Math.min(1, dt * 5));
        if (Math.abs(v.speed) > 0.005) {
          v.heading += v.speed * Math.tan(v.steerRad) * dt * 1.15;
          v.x += Math.cos(v.heading) * v.speed * dt;
          v.z -= Math.sin(v.heading) * v.speed * dt;
          const limit = 3.8;
          if (Math.hypot(v.x, v.z) > limit) {
            v.heading += Math.PI * 0.65 * dt;
            v.x = THREE.MathUtils.clamp(v.x, -limit, limit);
            v.z = THREE.MathUtils.clamp(v.z, -limit, limit);
          }
          const rScene = Math.max(0.08, wheelRadiusMm * MM_TO_SCENE);
          v.wheelAngle += (v.speed / rScene) * dt;
        }
        rootGroupRef.current.position.x = v.x;
        rootGroupRef.current.position.z = v.z;
        rootGroupRef.current.rotation.y = v.heading;
      } else {
        v.speed = 0;
        v.x = THREE.MathUtils.lerp(v.x, 0, Math.min(1, dt * 4));
        v.z = THREE.MathUtils.lerp(v.z, 0, Math.min(1, dt * 4));
        rootGroupRef.current.position.x = v.x;
        rootGroupRef.current.position.z = v.z;
        if (turntableEnabled) rootGroupRef.current.rotation.y += dt * 0.42;
      }
    } else if (turntableEnabled) {
      rootGroupRef.current.rotation.y += dt * 0.42;
    }

    // Hover lift ONLY when an explicit hover interaction is active (e.g. Drone!)
    const hoverActive = hoverInteraction ? Boolean(boolState[hoverInteraction.id]) : false;
    const targetY =
      hoverActive && hoverInteraction
        ? hoverInteraction.hover_lift_mm * MM_TO_SCENE +
          Math.sin(state.clock.elapsedTime * 3.2) * 0.05
        : 0;
    rootGroupRef.current.position.y = THREE.MathUtils.lerp(
      rootGroupRef.current.position.y,
      targetY,
      Math.min(1, dt * 4)
    );
  });

  // Active light beams authored for this exact object
  const activeLightBeams = useMemo(() => {
    return interactions
      .filter((ix): ix is Extract<ObjectInteraction, { type: "light" }> => ix.type === "light")
      .filter((ix) => (boolState[ix.id] ?? ix.default_on) && ix.cast_beam)
      .map((ix) => {
        const pos = partCenterMap.get(ix.target_keys[0]) ?? [0, 1.2, 0];
        const level = ix.dimmable ? (numState[ix.id] ?? 0.85) : 0.85;
        return { id: ix.id, pos, color: ix.color, level, dimmable: ix.dimmable };
      });
  }, [interactions, boolState, numState, partCenterMap]);

  return (
    <group ref={rootGroupRef}>
      {activeLightBeams.map((beam) => (
        <group key={beam.id}>
          {/* Strong warm additive bulb positioned just below the diffuser so the fixture never blocks its own beam */}
          <pointLight
            position={[beam.pos[0], Math.max(0.18, beam.pos[1] - 0.12), beam.pos[2]]}
            color={beam.color}
            intensity={(beam.dimmable ? 9.5 : 4.2) * beam.level}
            distance={9}
            decay={1}
          />
          {beam.dimmable && (
            <>
              {/* Warm down-pool illumination directly on the desk surface beneath the lamp */}
              <pointLight
                position={[beam.pos[0], 0.35, beam.pos[2]]}
                color={beam.color}
                intensity={5.5 * beam.level}
                distance={5.5}
                decay={1.2}
              />
              <mesh
                rotation={[-Math.PI / 2, 0, 0]}
                position={[beam.pos[0], 0.008, beam.pos[2]]}
              >
                <circleGeometry args={[1.25 + beam.level * 0.65, 40]} />
                <meshBasicMaterial
                  color={beam.color}
                  transparent
                  opacity={0.18 * beam.level}
                  blending={THREE.AdditiveBlending}
                  depthWrite={false}
                />
              </mesh>
            </>
          )}
        </group>
      ))}

      <group rotation={[-Math.PI / 2, 0, 0]} scale={[MM_TO_SCENE, MM_TO_SCENE, MM_TO_SCENE]}>
        {items.map((item, idx) => {
          const isSelected = selectedKey === item.name;
          const isHidden = isolatedKey !== null && isolatedKey !== item.name;
          if (isHidden) return null;
          const style = componentStyles.get(item.name);
          const pbr = materialPbrProps(style?.materialCode ?? "pla");
          const meshColor = style?.colorHex ?? item.color;

          return (
            <DynamicInteractivePart
              key={`${item.name}-${idx}`}
              item={item}
              interactions={interactions}
              boolState={boolState}
              numState={numState}
              explodeRatio={explodeRatio}
              meshColor={meshColor}
              pbr={pbr}
              isSelected={isSelected}
              isHovered={hoveredKey === item.name}
              renderMode={renderMode}
              clippingPlanes={clippingPlanes}
              vehicleRef={vehicleRef}
              onSelect={() => selectComponent(item.name)}
              onHover={(hov) => {
                setHoveredKey(hov ? item.name : null);
                onHoverChange(hov ? { key: item.name, label: item.label } : null);
              }}
            />
          );
        })}
      </group>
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
    if (op.op === "loft_sections") return buildLoftPreviewGeometry(op.axis, op.sections);
    if (op.op === "revolve_profile") return buildLatheGeometry(op.points_2d_mm, op.angle_deg);
    return null;
  }, [op]);

  useEffect(() => () => customGeom?.dispose(), [customGeom]);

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
        <boxGeometry args={[op.width_mm * MM_TO_SCENE, op.height_mm * MM_TO_SCENE, op.depth_mm * MM_TO_SCENE]} />
        {isCut ? (
          <meshBasicMaterial color="#171A1F" wireframe transparent opacity={0.8} />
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
      op.axis === "X" ? [0, 0, Math.PI / 2] : op.axis === "Y" ? [Math.PI / 2, 0, 0] : [0, 0, 0];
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
        <cylinderGeometry args={[op.radius_mm * MM_TO_SCENE, op.radius_mm * MM_TO_SCENE, op.height_mm * MM_TO_SCENE, 40]} />
        {isCut ? (
          <meshBasicMaterial color="#171A1F" wireframe transparent opacity={0.8} />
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
        <cylinderGeometry args={[op.top_radius_mm * MM_TO_SCENE, op.bottom_radius_mm * MM_TO_SCENE, op.height_mm * MM_TO_SCENE, 40]} />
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
  if (isolatedKey !== null && isolatedKey !== component.component_key) return null;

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
  const objectInteractions = useWorkspaceStore((s) => s.objectInteractions);
  const boolState = useWorkspaceStore((s) => s.interactionBoolState);
  const numState = useWorkspaceStore((s) => s.interactionNumState);
  const studioMode = useWorkspaceStore((s) => s.studioMode);
  const viewportTheme = useWorkspaceStore((s) => s.viewportTheme);
  const renderMode = useWorkspaceStore((s) => s.renderMode);
  const cameraPreset = useWorkspaceStore((s) => s.cameraPreset);
  const cameraNonce = useWorkspaceStore((s) => s.cameraNonce);
  const selectedKey = useWorkspaceStore((s) => s.selectedComponentKey);
  const isolatedKey = useWorkspaceStore((s) => s.isolatedComponentKey);
  const showDimensions = useWorkspaceStore((s) => s.showDimensions);
  const showGrid = useWorkspaceStore((s) => s.showGrid);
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
  const toggleGrid = useWorkspaceStore((s) => s.toggleGrid);
  const setSectionEnabled = useWorkspaceStore((s) => s.setSectionEnabled);
  const setSectionHeightRatio = useWorkspaceStore((s) => s.setSectionHeightRatio);
  const setExplodeRatio = useWorkspaceStore((s) => s.setExplodeRatio);
  const toggleTurntable = useWorkspaceStore((s) => s.toggleTurntable);
  const updateComponentAppearance = useWorkspaceStore((s) => s.updateComponentAppearance);
  const toggleInteractionBool = useWorkspaceStore((s) => s.toggleInteractionBool);
  const setInteractionNum = useWorkspaceStore((s) => s.setInteractionNum);

  const controlsRef = useRef<OrbitControlsImpl | null>(null);
  const canvasHostRef = useRef<HTMLDivElement | null>(null);
  const keysPressedRef = useRef<Set<string>>(new Set());
  const [snapFeedback, setSnapFeedback] = useState(false);
  const [showExplodeBar, setShowExplodeBar] = useState(false);
  const [hoveredPart, setHoveredPart] = useState<{ key: string; label: string } | null>(null);
  const [zoomCommand, setZoomCommand] = useState<{ dir: "in" | "out"; nonce: number } | null>(null);

  const isDark = viewportTheme === "dark";
  const selectedComp = cadIr?.components.find((c) => c.component_key === selectedKey) ?? null;
  const hasModel = Boolean(cadIr || glbDataUrl);

  // Use AI-authored object-specific interactions when present; otherwise safe category-guarded fallback
  const activeInteractions: ObjectInteraction[] = useMemo(() => {
    if (!cadIr) return [];
    if (objectInteractions.length > 0) return objectInteractions;
    return inferFallbackInteractions(cadIr.product_name, cadIr.category, cadIr.components);
  }, [cadIr, objectInteractions]);

  const driveInteraction = useMemo(
    () =>
      activeInteractions.find(
        (ix): ix is Extract<ObjectInteraction, { type: "drive" }> => ix.type === "drive"
      ) ?? null,
    [activeInteractions]
  );

  // Register WASD / Arrow driving ONLY when this exact object actually has a `drive` interaction!
  useEffect(() => {
    if (!driveInteraction) return;
    function onKeyDown(e: KeyboardEvent) {
      const target = e.target as HTMLElement | null;
      if (
        target?.tagName === "INPUT" ||
        target?.tagName === "TEXTAREA" ||
        target?.tagName === "SELECT" ||
        target?.isContentEditable
      ) {
        return;
      }
      const k = e.key.toLowerCase();
      if (["w", "a", "s", "d", "arrowup", "arrowdown", "arrowleft", "arrowright"].includes(k)) {
        keysPressedRef.current.add(k);
      }
    }
    function onKeyUp(e: KeyboardEvent) {
      keysPressedRef.current.delete(e.key.toLowerCase());
    }
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      keysPressedRef.current.clear();
    };
  }, [driveInteraction]);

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
      // ignore
    }
  }

  function cycleCameraAngle() {
    const order: CameraPreset[] = ["iso", "front", "side", "top"];
    const idx = order.indexOf(cameraPreset);
    triggerCameraPreset(order[(idx + 1) % order.length]);
  }

  // Contextual sliders for THIS exact object (dimmable light, active steering, angle sliders, explode, cutaway)
  const interactiveSliders = useMemo(() => {
    const sliders: Array<{
      id: string;
      label: string;
      value: number;
      display: string;
      min: number;
      max: number;
      step: number;
      hint?: string;
    }> = [];
    if (!glbDataUrl) return sliders;

    for (const ix of activeInteractions) {
      if (ix.type === "light" && ix.dimmable && (boolState[ix.id] ?? ix.default_on)) {
        const val = numState[ix.id] ?? 0.85;
        sliders.push({
          id: ix.id,
          label: `${ix.label} Dimmer`,
          value: val,
          display: `${Math.round(val * 100)}%`,
          min: 0.15,
          max: 1.0,
          step: 0.05,
        });
      } else if (ix.type === "drive" && boolState[ix.id]) {
        const deg = numState[ix.id] ?? 0;
        sliders.push({
          id: ix.id,
          label: "Steering Angle",
          value: deg,
          display: deg > 0 ? `L ${deg}°` : deg < 0 ? `R ${Math.abs(deg)}°` : "STRAIGHT",
          min: -ix.max_steer_deg,
          max: ix.max_steer_deg,
          step: 2,
          hint: "Use WASD or Arrow keys to drive & steer",
        });
      } else if (ix.type === "rotate" && !ix.continuous) {
        const deg = numState[ix.id] ?? 0;
        sliders.push({
          id: ix.id,
          label: ix.label,
          value: deg,
          display: `${deg}°`,
          min: ix.min_deg,
          max: ix.max_deg,
          step: 2,
        });
      }
    }
    return sliders;
  }, [activeInteractions, boolState, numState, glbDataUrl]);

  const activeStatusLabel = useMemo(() => {
    if (driveInteraction && boolState[driveInteraction.id]) return "Driving (WASD / Steer)";
    const activeRot = activeInteractions.find(
      (ix) => ix.type === "rotate" && ix.continuous && boolState[ix.id]
    );
    if (activeRot) return `${activeRot.label} Active`;
    const activeSlide = activeInteractions.find(
      (ix): ix is Extract<ObjectInteraction, { type: "slide" }> =>
        ix.type === "slide" && Boolean(boolState[ix.id])
    );
    if (activeSlide) return activeSlide.active_label || `${activeSlide.label} Open`;
    const dimLamp = activeInteractions.find(
      (ix): ix is Extract<ObjectInteraction, { type: "light" }> =>
        ix.type === "light" && ix.dimmable
    );
    if (dimLamp) {
      const isOn = boolState[dimLamp.id] ?? dimLamp.default_on;
      return isOn
        ? `${dimLamp.label} ON · ${Math.round((numState[dimLamp.id] ?? 0.85) * 100)}%`
        : `${dimLamp.label} OFF`;
    }
    if (explodeRatio > 0) return `Exploded ${Math.round(explodeRatio * 100)}%`;
    return stepRoundtripVerified ? "Verified 3D Solid" : "Interactive Ready";
  }, [activeInteractions, boolState, numState, driveInteraction, explodeRatio, stepRoundtripVerified]);

  const surfaceBg = isDark ? "#1C2026" : "#FFFFFF";
  const surfaceBorder = isDark ? "#2F3640" : "#D8D9D5";
  const surfaceFg = isDark ? "#F5F4F0" : "#171A1F";
  const surfaceMuted = isDark ? "#9CA3AF" : "#5A626E";

  return (
    <div
      data-viewport-theme={viewportTheme}
      className="relative w-full h-full min-h-[460px] flex flex-col select-none overflow-hidden"
      style={{ backgroundColor: isDark ? "#171A1F" : "#F5F4F0" }}
    >
      <div ref={canvasHostRef} className="relative flex-1 w-full h-full">
        {!hasModel ? (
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
                INTERACTIVE 3D SHOWROOM
              </div>
              <p className="text-sm font-medium leading-relaxed">
                Every product you describe gets its own tailored live controls — turn lamps on/off
                &amp; tilt their head, drive &amp; steer cars, tractors, vans or bikes, hover
                drones, open lids, and inspect every part.
              </p>
              <p className="text-[11px] opacity-65 font-tech">
                DRAG: Orbit · SCROLL: Zoom · CLICK PART: Inspect &amp; Paint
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
              toneMappingExposure: isDark ? 1.05 : 1.02,
            }}
            camera={{ position: [2.8, 2.1, 3.0], fov: 30, near: 0.01, far: 120 }}
            onPointerMissed={() => selectComponent(null)}
          >
            <color attach="background" args={[isDark ? "#171A1F" : "#F5F4F0"]} />

            <hemisphereLight
              args={[
                "#FFFBEF",
                isDark ? "#2A3342" : "#D7E2FF",
                isDark ? 0.52 : 0.72,
              ]}
            />
            <directionalLight
              position={[-5.5, 10, 6]}
              intensity={1.65}
              color="#FFF0D8"
              castShadow
              shadow-mapSize-width={2048}
              shadow-mapSize-height={2048}
              shadow-bias={-0.0002}
              shadow-normalBias={0.015}
              shadow-radius={3}
              shadow-camera-near={0.5}
              shadow-camera-far={30}
              shadow-camera-left={-6}
              shadow-camera-right={6}
              shadow-camera-top={6}
              shadow-camera-bottom={-6}
            />
            <directionalLight position={[5, 4.5, -6]} intensity={1.1} color="#DFEDFF" />

            <Environment resolution={256} frames={1}>
              <Lightformer
                form="rect"
                intensity={2.2}
                position={[0, 7, 2]}
                rotation={[Math.PI / 2, 0, 0]}
                scale={[9, 4.5, 1]}
                color="#FFFDF8"
              />
              <Lightformer
                form="rect"
                intensity={1.5}
                position={[-6, 3.5, -2]}
                rotation={[0, Math.PI / 3, 0]}
                scale={[5.5, 3, 1]}
                color="#DCE8F8"
              />
              <Lightformer
                form="rect"
                intensity={1.0}
                position={[6, 2.5, -4]}
                rotation={[0, -Math.PI / 3, 0]}
                scale={[5, 2.5, 1]}
                color="#FFF2E2"
              />
            </Environment>

            <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.002, 0]} receiveShadow>
              <planeGeometry args={[26, 26]} />
              <meshStandardMaterial
                color={isDark ? "#191D23" : "#ECEBE6"}
                roughness={0.92}
                metalness={0.05}
              />
            </mesh>

            <ContactShadows
              position={[0, 0.002, 0]}
              opacity={isDark ? 0.58 : 0.34}
              scale={12}
              blur={2.1}
              far={3.8}
              color="#0A0D11"
            />

            {showGrid && (
              <Grid
                args={[14, 14]}
                cellSize={0.25}
                cellThickness={0.5}
                cellColor={isDark ? "#232932" : "#DFDFDA"}
                sectionSize={1.0}
                sectionThickness={1.0}
                sectionColor={isDark ? "#303845" : "#C5C7C0"}
                fadeDistance={16}
                position={[0, 0.003, 0]}
              />
            )}
            {studioMode === "engineer" && <axesHelper args={[0.7]} />}

            <CameraRig
              preset={cameraPreset}
              nonce={cameraNonce}
              zoomCommand={zoomCommand}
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

            <Suspense fallback={null}>
              {glbDataUrl ? (
                <RealGlbAssembly
                  glbUrl={glbDataUrl}
                  clippingPlanes={clippingPlanes}
                  interactions={activeInteractions}
                  keysPressedRef={keysPressedRef}
                  onHoverChange={setHoveredPart}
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

            <DimensionOverlay
              doc={cadIr}
              boundingBoxMm={boundingBoxMm}
              selectedComponentKey={selectedKey}
            />
          </Canvas>
        )}

        {/* 1. Hover Part Pill (Top-Center) */}
        {hoveredPart && (
          <div
            className="absolute top-3 left-1/2 -translate-x-1/2 px-2.5 py-1 border border-[#FF7139] text-[11px] font-tech pointer-events-none z-20"
            style={{ backgroundColor: "#171A1F", color: "#F5F4F0" }}
          >
            <span className="text-[#FF7139] mr-1.5">PART</span>
            <span>{hoveredPart.label}</span>
            <span className="opacity-60 ml-2">· Click to inspect</span>
          </div>
        )}

        {/* 2. Object-Specific Interactive Sliders (Top-Left, ONLY for THIS object's features!) */}
        {hasModel && (showExplodeBar || sectionEnabled || interactiveSliders.length > 0) && (
          <div className="absolute top-3 left-3 flex flex-col gap-2 z-20 w-[235px]">
            {interactiveSliders.map((sl) => (
              <div
                key={sl.id}
                className="px-3 py-2 border text-[11px] font-tech space-y-1.5"
                style={{ backgroundColor: surfaceBg, borderColor: surfaceBorder, color: surfaceFg }}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[#FF7139] font-semibold uppercase truncate">{sl.label}</span>
                  <span className="shrink-0">{sl.display}</span>
                </div>
                <input
                  type="range"
                  min={sl.min}
                  max={sl.max}
                  step={sl.step}
                  value={sl.value}
                  onChange={(e) => setInteractionNum(sl.id, parseFloat(e.target.value))}
                  className="w-full accent-[#FF7139] cursor-pointer"
                />
                {sl.hint && <div className="text-[10px] opacity-70">{sl.hint}</div>}
              </div>
            ))}

            {showExplodeBar && glbDataUrl && (
              <div
                className="px-3 py-2 border text-[11px] font-tech space-y-1.5"
                style={{ backgroundColor: surfaceBg, borderColor: surfaceBorder, color: surfaceFg }}
              >
                <div className="flex items-center justify-between">
                  <span className="text-[#FF7139] font-semibold">EXPLODE PARTS</span>
                  <span>{Math.round(explodeRatio * 100)}%</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.02}
                  value={explodeRatio}
                  onChange={(e) => setExplodeRatio(parseFloat(e.target.value))}
                  className="w-full accent-[#FF7139] cursor-pointer"
                />
              </div>
            )}

            {sectionEnabled && (
              <div
                className="px-3 py-2 border text-[11px] font-tech space-y-1.5"
                style={{ backgroundColor: surfaceBg, borderColor: surfaceBorder, color: surfaceFg }}
              >
                <div className="flex items-center justify-between">
                  <span className="text-[#FF7139] font-semibold">CUTAWAY SLICE</span>
                  <span>{Math.round(sectionHeightRatio * 100)}%</span>
                </div>
                <input
                  type="range"
                  min={0.05}
                  max={1.0}
                  step={0.02}
                  value={sectionHeightRatio}
                  onChange={(e) => setSectionHeightRatio(parseFloat(e.target.value))}
                  className="w-full accent-[#FF7139] cursor-pointer"
                />
              </div>
            )}
          </div>
        )}

        {/* 3. AcreOS-Style Slim Vertical Camera Rail (Right Edge) */}
        <div
          className="absolute right-3 top-1/2 -translate-y-1/2 flex flex-col border z-20"
          style={{ backgroundColor: surfaceBg, borderColor: surfaceBorder, color: surfaceFg }}
        >
          <button
            type="button"
            title="Zoom in"
            disabled={!hasModel}
            onClick={() => setZoomCommand({ dir: "in", nonce: Date.now() })}
            className="p-2 hover:text-[#FF7139] disabled:opacity-35 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
          </button>
          <button
            type="button"
            title="Zoom out"
            disabled={!hasModel}
            onClick={() => setZoomCommand({ dir: "out", nonce: Date.now() })}
            className="p-2 border-t hover:text-[#FF7139] disabled:opacity-35 cursor-pointer"
            style={{ borderColor: surfaceBorder }}
          >
            <Minus className="w-4 h-4" />
          </button>
          <button
            type="button"
            title="Recenter & fit view"
            disabled={!hasModel}
            onClick={() => triggerCameraPreset("fit")}
            className="p-2 border-t hover:text-[#FF7139] disabled:opacity-35 cursor-pointer"
            style={{ borderColor: surfaceBorder }}
          >
            <Crosshair className="w-4 h-4" />
          </button>
          <button
            type="button"
            title={`Switch camera angle (${cameraPreset.toUpperCase()})`}
            disabled={!hasModel}
            onClick={cycleCameraAngle}
            className="px-1.5 py-2 border-t text-[9px] font-tech font-semibold uppercase hover:text-[#FF7139] disabled:opacity-35 cursor-pointer"
            style={{ borderColor: surfaceBorder }}
          >
            {cameraPreset}
          </button>
          <button
            type="button"
            title="Toggle floor grid"
            onClick={toggleGrid}
            className="p-2 border-t hover:text-[#FF7139] cursor-pointer"
            style={{ borderColor: surfaceBorder, color: showGrid ? "#FF7139" : surfaceMuted }}
          >
            <Grid3x3 className="w-4 h-4" />
          </button>
          <button
            type="button"
            title="Toggle dark / daylight studio"
            onClick={() => setViewportTheme(isDark ? "light" : "dark")}
            className="p-2 border-t hover:text-[#FF7139] cursor-pointer"
            style={{ borderColor: surfaceBorder }}
          >
            {isDark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>
        </div>

        {/* 4. Unified Bottom Dock (Object/Paint Card + Dynamic Per-Object Play Bar) */}
        {hasModel && (
          <div className="absolute bottom-3 left-3 right-3 flex flex-wrap items-end justify-between gap-2 pointer-events-none z-20">
            <div
              className="pointer-events-auto border px-3 py-2 text-xs font-tech max-w-[340px]"
              style={{
                backgroundColor: surfaceBg,
                borderColor: selectedComp ? "#FF7139" : surfaceBorder,
                color: surfaceFg,
              }}
            >
              {selectedComp ? (
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <Paintbrush className="w-3.5 h-3.5 text-[#FF7139] shrink-0" />
                      <span className="font-semibold truncate">{selectedComp.name}</span>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        title="Isolate this part"
                        onClick={() => toggleIsolateComponent(selectedComp.component_key)}
                        className="p-1 border cursor-pointer"
                        style={{
                          borderColor: isolatedKey === selectedComp.component_key ? "#FF7139" : surfaceBorder,
                          color: isolatedKey === selectedComp.component_key ? "#FF7139" : surfaceMuted,
                        }}
                      >
                        <Eye className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        title="Deselect"
                        onClick={() => selectComponent(null)}
                        className="p-1 hover:text-[#FF7139] cursor-pointer"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 flex-wrap">
                    {QUICK_FINISH_SWATCHES.map((sw) => {
                      const active = selectedComp.color_hex.toLowerCase() === sw.color.toLowerCase();
                      return (
                        <button
                          key={sw.label}
                          type="button"
                          title={sw.label}
                          onClick={() =>
                            updateComponentAppearance(selectedComp.component_key, sw.color, sw.material)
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
                </div>
              ) : (
                <div className="flex items-center gap-3">
                  <div className="min-w-0">
                    <div className="font-semibold truncate max-w-[180px]">
                      {cadIr?.product_name ?? "3D Design"}
                    </div>
                    <div className="text-[10px] flex items-center gap-2 mt-0.5" style={{ color: surfaceMuted }}>
                      <span>{cadIr?.components.length ?? 0} parts</span>
                      {boundingBoxMm && (
                        <span>
                          · {boundingBoxMm.x.toFixed(0)}×{boundingBoxMm.y.toFixed(0)}×
                          {boundingBoxMm.z.toFixed(0)} mm
                        </span>
                      )}
                    </div>
                  </div>
                  <span className="inline-flex items-center gap-1.5 text-[10px] font-semibold shrink-0 text-[#267A61]">
                    <span className="w-2 h-2 bg-[#267A61]" />
                    {activeStatusLabel}
                  </span>
                </div>
              )}
            </div>

            {/* Dynamic Per-Object Interactive Buttons + Compact Showroom Tray */}
            <div className="pointer-events-auto flex flex-wrap items-center gap-1.5">
              {glbDataUrl &&
                activeInteractions.map((ix) => {
                  if (ix.type === "rotate" && !ix.continuous) {
                    // Angle sliders live cleanly in the top-left tray; show a subtle indicator button only if zeroed
                    return null;
                  }
                  const isOn =
                    ix.type === "light"
                      ? (boolState[ix.id] ?? ix.default_on)
                      : Boolean(boolState[ix.id]);
                  const label =
                    ix.type === "light"
                      ? `${ix.label}: ${isOn ? "ON" : "OFF"}`
                      : ix.type === "drive"
                        ? isOn
                          ? "STOP"
                          : ix.label
                        : ix.type === "slide"
                          ? isOn
                            ? ix.active_label || `Close ${ix.label}`
                            : ix.label
                          : isOn
                            ? `Stop ${ix.label}`
                            : ix.label;

                  const icon =
                    ix.type === "light" ? (
                      <Lightbulb className="w-3.5 h-3.5" />
                    ) : ix.type === "drive" ? (
                      isOn ? (
                        <Square className="w-3.5 h-3.5" />
                      ) : (
                        <Play className="w-3.5 h-3.5" />
                      )
                    ) : ix.type === "slide" ? (
                      <DoorOpen className="w-3.5 h-3.5" />
                    ) : ix.type === "rotate" && ix.continuous ? (
                      <Fan className={`w-3.5 h-3.5 ${isOn ? "animate-spin" : ""}`} />
                    ) : (
                      <SlidersHorizontal className="w-3.5 h-3.5" />
                    );

                  return (
                    <button
                      key={ix.id}
                      type="button"
                      onClick={() => toggleInteractionBool(ix.id)}
                      className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-tech font-semibold uppercase border cursor-pointer transition-colors"
                      style={{
                        backgroundColor: isOn ? "#FF7139" : surfaceBg,
                        borderColor: isOn ? "#FF7139" : surfaceBorder,
                        color: isOn ? "#171A1F" : surfaceFg,
                      }}
                    >
                      {icon}
                      <span>{label}</span>
                    </button>
                  );
                })}

              {/* Compact Square Icon-Only Showroom Tray */}
              <div
                className="inline-flex items-center border"
                style={{ backgroundColor: surfaceBg, borderColor: surfaceBorder, color: surfaceFg }}
              >
                <button
                  type="button"
                  title="Explode assembly to inspect every part"
                  disabled={!glbDataUrl}
                  onClick={() => {
                    const nextOpen = !showExplodeBar;
                    setShowExplodeBar(nextOpen);
                    if (nextOpen && explodeRatio === 0) setExplodeRatio(0.65);
                    if (!nextOpen) setExplodeRatio(0);
                  }}
                  className="p-2 hover:text-[#FF7139] disabled:opacity-35 cursor-pointer"
                  style={{ color: explodeRatio > 0 || showExplodeBar ? "#FF7139" : undefined }}
                >
                  <Expand className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  title="Turntable showroom spin"
                  onClick={toggleTurntable}
                  className="p-2 border-l hover:text-[#FF7139] cursor-pointer"
                  style={{
                    borderColor: surfaceBorder,
                    color: turntableEnabled ? "#FF7139" : undefined,
                  }}
                >
                  <RotateCw className={`w-4 h-4 ${turntableEnabled ? "animate-spin" : ""}`} />
                </button>
                <button
                  type="button"
                  title="Cutaway slice view"
                  onClick={() => setSectionEnabled(!sectionEnabled)}
                  className="p-2 border-l hover:text-[#FF7139] cursor-pointer"
                  style={{
                    borderColor: surfaceBorder,
                    color: sectionEnabled ? "#FF7139" : undefined,
                  }}
                >
                  <Scissors className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  title={`Cycle render style (${renderMode})`}
                  onClick={() =>
                    setRenderMode(
                      renderMode === "solid"
                        ? "shaded_edges"
                        : renderMode === "shaded_edges"
                          ? "wireframe"
                          : "solid"
                    )
                  }
                  className="p-2 border-l hover:text-[#FF7139] cursor-pointer"
                  style={{
                    borderColor: surfaceBorder,
                    color: renderMode !== "solid" ? "#FF7139" : undefined,
                  }}
                >
                  <Box className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  title="Toggle size callout"
                  onClick={toggleDimensions}
                  className="p-2 border-l hover:text-[#FF7139] cursor-pointer"
                  style={{
                    borderColor: surfaceBorder,
                    color: showDimensions ? "#FF7139" : undefined,
                  }}
                >
                  <Ruler className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  title="Save 3D Studio Snapshot PNG"
                  onClick={handleStudioSnapshot}
                  className="p-2 border-l hover:text-[#FF7139] cursor-pointer"
                  style={{
                    borderColor: surfaceBorder,
                    color: snapFeedback ? "#267A61" : undefined,
                  }}
                >
                  {snapFeedback ? <Check className="w-4 h-4" /> : <Camera className="w-4 h-4" />}
                </button>
                <button
                  type="button"
                  title="Reset camera framing"
                  onClick={() => triggerCameraPreset("iso")}
                  className="p-2 border-l hover:text-[#FF7139] cursor-pointer"
                  style={{ borderColor: surfaceBorder }}
                >
                  <Maximize2 className="w-4 h-4" />
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
