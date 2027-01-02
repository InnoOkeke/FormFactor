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
  Car,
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
  Square,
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

// Curated tactile material & color swatches for instant one-click styling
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

type PartRole =
  | "wheel"
  | "steering"
  | "canopy"
  | "lid"
  | "lamp_lens"
  | "headlight"
  | "taillight"
  | "beacon"
  | "rotor"
  | "crank"
  | "gear"
  | "body";

function classifyPartRole(key: string, name: string): PartRole {
  const s = `${key} ${name}`.toLowerCase();
  if (/(prop|rotor|blade|fan_blade)/.test(s)) return "rotor";
  if (/(tire|tyre|wheel|rim|hub)/.test(s) && !/(steering|flywheel)/.test(s)) return "wheel";
  if (/(steering|handlebar|fork)/.test(s)) return "steering";
  if (/(crank|pedal)/.test(s)) return "crank";
  if (/(gear|sprocket|cog)/.test(s)) return "gear";
  if (/(canopy|cab_glass|cab_roof|windshield|greenhouse|roof)/.test(s)) return "canopy";
  if (/(lid|cap|cover)/.test(s) && !/(hub|center_cap|top_cap)/.test(s)) return "lid";
  if (/(diffuser|lamp_lens|bulb|led_panel|led_lens|light_bar)/.test(s)) return "lamp_lens";
  if (/(headlight|front_light)/.test(s)) return "headlight";
  if (/(taillight|rear_light|brake_light)/.test(s)) return "taillight";
  if (/(beacon|warning_light)/.test(s)) return "beacon";
  return "body";
}

interface DetectedCapabilities {
  isLamp: boolean;
  isVehicle: boolean;
  isBike: boolean;
  hasHeadlights: boolean;
  hasCanopy: boolean;
  hasLid: boolean;
  hasRotors: boolean;
  hasGears: boolean;
}

function detectCapabilities(cadIr: CadIrDocument | null): DetectedCapabilities {
  const empty: DetectedCapabilities = {
    isLamp: false,
    isVehicle: false,
    isBike: false,
    hasHeadlights: false,
    hasCanopy: false,
    hasLid: false,
    hasRotors: false,
    hasGears: false,
  };
  if (!cadIr) return empty;
  const meta = `${cadIr.product_name} ${cadIr.category}`.toLowerCase();
  const roles = cadIr.components.map((c) => classifyPartRole(c.component_key, c.name));
  const hasWheel = roles.includes("wheel");
  const isBike = /(bike|bicycle|cycle|moto)/.test(meta) || roles.includes("crank");
  const isLamp =
    /(lamp|light|lantern|sconce)/.test(meta) || roles.includes("lamp_lens");
  const isVehicle =
    hasWheel || /(car|coupe|supercar|tractor|truck|rover|vehicle|bike|bicycle)/.test(meta);

  return {
    isLamp,
    isVehicle,
    isBike,
    hasHeadlights: roles.includes("headlight") || roles.includes("taillight") || roles.includes("beacon") || (isVehicle && !isBike),
    hasCanopy: roles.includes("canopy"),
    hasLid: roles.includes("lid"),
    hasRotors: roles.includes("rotor") || /(drone|quad|heli|fan)/.test(meta),
    hasGears: roles.includes("gear"),
  };
}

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

/**
 * Smooth telephoto camera rig with zoom +/- imperative actions and AcreOS-style framing.
 */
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

interface InteractiveVehicleState {
  x: number;
  z: number;
  heading: number;
  speed: number;
  wheelAngle: number;
  steerRad: number;
}

/**
 * Interactive Digital-Twin Part Mesh:
 * Supports smooth Explode, wheel rolling, front-wheel steering, canopy lifting,
 * lid opening, rotor spinning, hover highlight, and real emissive glow (lamp/headlights/beacons)!
 */
function InteractivePartMesh({
  item,
  explodeRatio,
  meshColor,
  pbr,
  isSelected,
  isHovered,
  renderMode,
  clippingPlanes,
  lampOn,
  lampBrightness,
  headlightsOn,
  canopyOpen,
  lidOpen,
  rotorsSpinning,
  vehicleRef,
  onSelect,
  onHover,
}: {
  item: {
    name: string;
    label: string;
    role: PartRole;
    isFront: boolean;
    geometry: THREE.BufferGeometry;
    centerMm: THREE.Vector3;
    explodeVecMm: [number, number, number];
  };
  explodeRatio: number;
  meshColor: string | THREE.Color;
  pbr: ReturnType<typeof materialPbrProps>;
  isSelected: boolean;
  isHovered: boolean;
  renderMode: ViewportRenderMode;
  clippingPlanes: THREE.Plane[];
  lampOn: boolean;
  lampBrightness: number;
  headlightsOn: boolean;
  canopyOpen: boolean;
  lidOpen: boolean;
  rotorsSpinning: boolean;
  vehicleRef: React.MutableRefObject<InteractiveVehicleState>;
  onSelect: () => void;
  onHover: (hovered: boolean) => void;
}) {
  const pivotRef = useRef<THREE.Group | null>(null);
  const spinRef = useRef<THREE.Group | null>(null);
  const matRef = useRef<THREE.MeshPhysicalMaterial | null>(null);
  const localSpin = useRef(0);

  // Recenter geometry around its own local pivot (in CAD mm space) so wheels, rotors, steering, and gears spin around their TRUE center!
  const centeredGeom = useMemo(() => {
    const g = item.geometry.clone();
    g.translate(-item.centerMm.x, -item.centerMm.y, -item.centerMm.z);
    return g;
  }, [item.geometry, item.centerMm]);

  useEffect(() => {
    return () => {
      centeredGeom.dispose();
    };
  }, [centeredGeom]);

  useFrame((state, delta) => {
    const dt = Math.min(delta, 0.05);
    if (!pivotRef.current || !spinRef.current) return;

    // 1. Base CAD center + explode offset + interactive open/lift offset
    let tx = item.centerMm.x + item.explodeVecMm[0] * explodeRatio;
    let ty = item.centerMm.y + item.explodeVecMm[1] * explodeRatio;
    let tz = item.centerMm.z + item.explodeVecMm[2] * explodeRatio;

    let targetRotX = 0;
    let targetRotY = 0;
    let targetRotZ = 0;

    if (item.role === "canopy" && canopyOpen) {
      tz += 34;
      tx -= 8;
      targetRotY = -0.32;
    }
    if (item.role === "lid" && lidOpen) {
      tz += 42;
      targetRotY = -0.18;
    }

    const alpha = Math.min(1, dt * 8);
    pivotRef.current.position.x = THREE.MathUtils.lerp(pivotRef.current.position.x, tx, alpha);
    pivotRef.current.position.y = THREE.MathUtils.lerp(pivotRef.current.position.y, ty, alpha);
    pivotRef.current.position.z = THREE.MathUtils.lerp(pivotRef.current.position.z, tz, alpha);

    // 2. Live mechanical animations (wheel spin, steering turn, rotors, crank, gears)
    if (item.role === "wheel") {
      // Front wheels steer around CAD Z axis; all wheels roll around CAD Y axis
      targetRotZ = item.isFront ? vehicleRef.current.steerRad : 0;
      spinRef.current.rotation.y = vehicleRef.current.wheelAngle;
    } else if (item.role === "steering") {
      // Steering wheel / handlebar rotates interactively with steer angle
      if (/handlebar|fork/.test(item.name.toLowerCase())) {
        targetRotZ = vehicleRef.current.steerRad;
      } else {
        targetRotX = vehicleRef.current.steerRad * 2.1;
      }
    } else if (item.role === "crank") {
      spinRef.current.rotation.y = vehicleRef.current.wheelAngle * 0.65;
    } else if (item.role === "rotor" && rotorsSpinning) {
      localSpin.current += dt * 32;
      spinRef.current.rotation.z = localSpin.current;
    } else if (item.role === "gear" && (rotorsSpinning || vehicleRef.current.speed !== 0)) {
      localSpin.current += dt * 4.5;
      spinRef.current.rotation.z = localSpin.current;
    }

    pivotRef.current.rotation.x = THREE.MathUtils.lerp(pivotRef.current.rotation.x, targetRotX, alpha);
    pivotRef.current.rotation.y = THREE.MathUtils.lerp(pivotRef.current.rotation.y, targetRotY, alpha);
    pivotRef.current.rotation.z = THREE.MathUtils.lerp(pivotRef.current.rotation.z, targetRotZ, alpha);

    // 3. Dynamic glowing beacon / emissive feedback
    if (matRef.current && item.role === "beacon") {
      const pulse = headlightsOn ? 0.6 + 0.4 * Math.sin(state.clock.elapsedTime * 7) : 0;
      matRef.current.emissiveIntensity = pulse * 2.2;
    }
  });

  // Emissive color & intensity for active lights
  const emissive = useMemo(() => {
    if (item.role === "lamp_lens" && lampOn) return "#FFF2D6";
    if (item.role === "headlight" && headlightsOn) return "#FFF7E2";
    if (item.role === "taillight" && headlightsOn) return "#FF2B2B";
    if (item.role === "beacon" && headlightsOn) return "#FF8C1A";
    if (isHovered && !isSelected) return "#382218";
    return "#000000";
  }, [item.role, lampOn, headlightsOn, isHovered, isSelected]);

  const emissiveIntensity = useMemo(() => {
    if (item.role === "lamp_lens" && lampOn) return 1.2 + lampBrightness * 2.6;
    if (item.role === "headlight" && headlightsOn) return 2.8;
    if (item.role === "taillight" && headlightsOn) return 2.2;
    if (item.role === "beacon" && headlightsOn) return 1.8;
    if (isHovered && !isSelected) return 0.35;
    return 0;
  }, [item.role, lampOn, lampBrightness, headlightsOn, isHovered, isSelected]);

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
            emissive={emissive}
            emissiveIntensity={emissiveIntensity}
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

/**
 * Interactive Digital-Twin Assembly: drives vehicles with WASD/Cruise, projects real lamp
 * and headlight beams onto the floor, hovers drones, and animates every sub-part!
 */
function RealGlbAssembly({
  glbUrl,
  clippingPlanes,
  capabilities,
  keysPressedRef,
  onHoverChange,
}: {
  glbUrl: string;
  clippingPlanes: THREE.Plane[];
  capabilities: DetectedCapabilities;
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
  const lampOn = useWorkspaceStore((s) => s.lampOn);
  const lampBrightness = useWorkspaceStore((s) => s.lampBrightness);
  const headlightsOn = useWorkspaceStore((s) => s.headlightsOn);
  const canopyOpen = useWorkspaceStore((s) => s.canopyOpen);
  const lidOpen = useWorkspaceStore((s) => s.lidOpen);
  const driveActive = useWorkspaceStore((s) => s.driveActive);
  const steerAngleDeg = useWorkspaceStore((s) => s.steerAngleDeg);
  const rotorsSpinning = useWorkspaceStore((s) => s.rotorsSpinning);
  const selectComponent = useWorkspaceStore((s) => s.selectComponent);

  const [hoveredKey, setHoveredKey] = useState<string | null>(null);
  const rootGroupRef = useRef<THREE.Group | null>(null);
  const vehicleRef = useRef<InteractiveVehicleState>({
    x: 0,
    z: 0,
    heading: 0,
    speed: 0,
    wheelAngle: 0,
    steerRad: 0,
  });

  // Reset drive transform when user toggles drive off or switches model
  useEffect(() => {
    if (!driveActive) {
      vehicleRef.current.speed = 0;
    }
  }, [driveActive]);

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

  const { items, lampAnchor, frontAnchor, wheelRadiusMm } = useMemo(() => {
    const raw: Array<{
      name: string;
      label: string;
      role: PartRole;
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
          role: classifyPartRole(key, label),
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

    let foundLamp: [number, number, number] | null = null;
    let avgWheelR = 16.5;
    const wheelRadii: number[] = [];

    const processed = raw.map((item, idx) => {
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

      if (item.role === "lamp_lens") {
        // Convert CAD mm to Three.js scene coords
        foundLamp = [
          item.centerMm.x * MM_TO_SCENE,
          (item.centerMm.z - 4) * MM_TO_SCENE,
          -item.centerMm.y * MM_TO_SCENE,
        ];
      }
      if (item.role === "wheel") {
        wheelRadii.push(Math.max(8, item.sizeMm.z * 0.5));
      }

      return {
        ...item,
        isFront: item.centerMm.x > asmCenter.x + maxSpan * 0.06,
        explodeVecMm,
      };
    });

    if (wheelRadii.length > 0) {
      avgWheelR = wheelRadii.reduce((a, b) => a + b, 0) / wheelRadii.length;
    }

    const frontPos: [number, number, number] = [
      (globalBox.max.x + 6) * MM_TO_SCENE,
      Math.max(0.18, (globalBox.min.z + asmSize.z * 0.36) * MM_TO_SCENE),
      0,
    ];

    const fallbackLamp: [number, number, number] = [
      asmCenter.x * MM_TO_SCENE,
      Math.max(0.6, (globalBox.max.z - 12) * MM_TO_SCENE),
      -asmCenter.y * MM_TO_SCENE,
    ];

    return {
      items: processed,
      lampAnchor: foundLamp ?? fallbackLamp,
      frontAnchor: frontPos,
      wheelRadiusMm: avgWheelR,
    };
  }, [gltf.scene, componentStyles]);

  useFrame((state, delta) => {
    const dt = Math.min(delta, 0.05);
    if (!rootGroupRef.current) return;

    const v = vehicleRef.current;
    const keys = keysPressedRef.current;

    // 1. Live Vehicle Steering + Driving (WASD / Arrow Keys OR Cruise Drive button!)
    const steerInput =
      (keys.has("a") || keys.has("arrowleft") ? 1 : 0) -
      (keys.has("d") || keys.has("arrowright") ? 1 : 0);
    const desiredSteerDeg = steerInput !== 0 ? steerInput * 26 : steerAngleDeg;
    v.steerRad = THREE.MathUtils.lerp(v.steerRad, desiredSteerDeg * DEG2RAD, Math.min(1, dt * 10));

    const throttle =
      (keys.has("w") || keys.has("arrowup") ? 1 : 0) -
      (keys.has("s") || keys.has("arrowdown") ? 1 : 0);

    if (capabilities.isVehicle && (driveActive || throttle !== 0)) {
      const targetSpeed = throttle !== 0 ? throttle * 1.45 : driveActive ? 0.95 : 0;
      v.speed = THREE.MathUtils.lerp(v.speed, targetSpeed, Math.min(1, dt * 5));
      if (Math.abs(v.speed) > 0.005) {
        // Turn vehicle cleanly along its steering arc
        v.heading += v.speed * Math.tan(v.steerRad) * dt * 1.15;
        // CAD +X maps to Three.js +X at heading=0
        v.x += Math.cos(v.heading) * v.speed * dt;
        v.z -= Math.sin(v.heading) * v.speed * dt;
        // Soft arena boundary wrap/clamp so vehicle stays in studio spotlight
        const limit = 3.8;
        if (Math.hypot(v.x, v.z) > limit) {
          v.heading += Math.PI * 0.65 * dt;
          v.x = THREE.MathUtils.clamp(v.x, -limit, limit);
          v.z = THREE.MathUtils.clamp(v.z, -limit, limit);
        }
        // Physically accurate wheel roll (v / radius)
        const rScene = Math.max(0.08, wheelRadiusMm * MM_TO_SCENE);
        v.wheelAngle += (v.speed / rScene) * dt;
      }
      rootGroupRef.current.position.x = v.x;
      rootGroupRef.current.position.z = v.z;
      rootGroupRef.current.rotation.y = v.heading;
    } else if (!driveActive && throttle === 0) {
      // Smoothly return to studio center when Drive is toggled off
      v.x = THREE.MathUtils.lerp(v.x, 0, Math.min(1, dt * 4));
      v.z = THREE.MathUtils.lerp(v.z, 0, Math.min(1, dt * 4));
      rootGroupRef.current.position.x = v.x;
      rootGroupRef.current.position.z = v.z;

      if (turntableEnabled) {
        rootGroupRef.current.rotation.y += dt * 0.42;
      }
    }

    // 2. Drone Hover Lift when Rotors are Spinning!
    const targetHoverY =
      capabilities.hasRotors && rotorsSpinning
        ? 0.55 + Math.sin(state.clock.elapsedTime * 3.2) * 0.06
        : 0;
    rootGroupRef.current.position.y = THREE.MathUtils.lerp(
      rootGroupRef.current.position.y,
      targetHoverY,
      Math.min(1, dt * 4)
    );
  });

  return (
    <group ref={rootGroupRef}>
      {/* Live Functional Desk Lamp Light Beam */}
      {capabilities.isLamp && lampOn && (
        <group position={lampAnchor}>
          <pointLight
            color="#FFE8C2"
            intensity={3.5 * lampBrightness}
            distance={6.5}
            decay={2}
          />
          <spotLight
            color="#FFF0D4"
            intensity={6.0 * lampBrightness}
            angle={0.82}
            penumbra={0.65}
            distance={8}
            position={[0, 0.04, 0]}
          />
        </group>
      )}

      {/* Live Vehicle Forward Headlight Glow */}
      {capabilities.isVehicle && capabilities.hasHeadlights && headlightsOn && (
        <pointLight
          position={[frontAnchor[0] + 0.12, frontAnchor[1], 0]}
          color="#FFF5DE"
          intensity={2.4}
          distance={4.2}
          decay={2}
        />
      )}

      <group rotation={[-Math.PI / 2, 0, 0]} scale={[MM_TO_SCENE, MM_TO_SCENE, MM_TO_SCENE]}>
        {items.map((item, idx) => {
          const isSelected = selectedKey === item.name;
          const isHidden = isolatedKey !== null && isolatedKey !== item.name;
          if (isHidden) return null;
          const style = componentStyles.get(item.name);
          const pbr = materialPbrProps(style?.materialCode ?? "pla");
          const meshColor = style?.colorHex ?? item.color;

          return (
            <InteractivePartMesh
              key={`${item.name}-${idx}`}
              item={item}
              explodeRatio={explodeRatio}
              meshColor={meshColor}
              pbr={pbr}
              isSelected={isSelected}
              isHovered={hoveredKey === item.name}
              renderMode={renderMode}
              clippingPlanes={clippingPlanes}
              lampOn={lampOn}
              lampBrightness={lampBrightness}
              headlightsOn={headlightsOn}
              canopyOpen={canopyOpen}
              lidOpen={lidOpen}
              rotorsSpinning={rotorsSpinning}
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

  // Interactive Digital-Twin State
  const lampOn = useWorkspaceStore((s) => s.lampOn);
  const lampBrightness = useWorkspaceStore((s) => s.lampBrightness);
  const headlightsOn = useWorkspaceStore((s) => s.headlightsOn);
  const canopyOpen = useWorkspaceStore((s) => s.canopyOpen);
  const lidOpen = useWorkspaceStore((s) => s.lidOpen);
  const driveActive = useWorkspaceStore((s) => s.driveActive);
  const steerAngleDeg = useWorkspaceStore((s) => s.steerAngleDeg);
  const rotorsSpinning = useWorkspaceStore((s) => s.rotorsSpinning);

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

  const toggleLamp = useWorkspaceStore((s) => s.toggleLamp);
  const setLampBrightness = useWorkspaceStore((s) => s.setLampBrightness);
  const toggleHeadlights = useWorkspaceStore((s) => s.toggleHeadlights);
  const toggleCanopyOpen = useWorkspaceStore((s) => s.toggleCanopyOpen);
  const toggleLidOpen = useWorkspaceStore((s) => s.toggleLidOpen);
  const toggleDriveActive = useWorkspaceStore((s) => s.toggleDriveActive);
  const setSteerAngleDeg = useWorkspaceStore((s) => s.setSteerAngleDeg);
  const toggleRotorsSpinning = useWorkspaceStore((s) => s.toggleRotorsSpinning);

  const controlsRef = useRef<OrbitControlsImpl | null>(null);
  const canvasHostRef = useRef<HTMLDivElement | null>(null);
  const keysPressedRef = useRef<Set<string>>(new Set());
  const [snapFeedback, setSnapFeedback] = useState(false);
  const [showExplodeBar, setShowExplodeBar] = useState(false);
  const [hoveredPart, setHoveredPart] = useState<{ key: string; label: string } | null>(null);
  const [zoomCommand, setZoomCommand] = useState<{ dir: "in" | "out"; nonce: number } | null>(null);

  const isDark = viewportTheme === "dark";
  const selectedComp = cadIr?.components.find((c) => c.component_key === selectedKey) ?? null;
  const capabilities = useMemo(() => detectCapabilities(cadIr), [cadIr]);
  const hasModel = Boolean(cadIr || glbDataUrl);

  // Live WASD / Arrow-Key driving listener when a vehicle is loaded
  useEffect(() => {
    if (!capabilities.isVehicle) return;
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
  }, [capabilities.isVehicle]);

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

  function cycleCameraAngle() {
    const order: CameraPreset[] = ["iso", "front", "side", "top"];
    const idx = order.indexOf(cameraPreset);
    triggerCameraPreset(order[(idx + 1) % order.length]);
  }

  // Live status readout for AcreOS-style bottom-left object card
  const liveStatusText = driveActive
    ? "Driving (WASD / Steer)"
    : rotorsSpinning
      ? "Rotors Active"
      : capabilities.isLamp
        ? lampOn
          ? `Lamp ON · ${Math.round(lampBrightness * 100)}%`
          : "Lamp OFF"
        : explodeRatio > 0
          ? `Exploded ${Math.round(explodeRatio * 100)}%`
          : canopyOpen
            ? "Interior Open"
            : lidOpen
              ? "Lid Open"
              : stepRoundtripVerified
                ? "Verified 3D Solid"
                : "Interactive Ready";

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
      {/* Three.js Full-Bleed Showroom Canvas (90%+ unobstructed, AcreOS-inspired!) */}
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
                Pick a starter idea on the left or describe anything you want to build — turn
                lamps on/off, drive &amp; steer cars or tractors, explode bikes to inspect every
                part, and download real 3D-printable files.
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

            {/* Warm-Key / Cool-Rim Product Photography Lighting (dimmed softly when lamp is ON in dark mode so the lamp beam shines!) */}
            <hemisphereLight
              args={[
                "#FFFBEF",
                isDark ? "#2A3342" : "#D7E2FF",
                capabilities.isLamp && lampOn && isDark ? 0.28 : isDark ? 0.55 : 0.72,
              ]}
            />
            <directionalLight
              position={[-5.5, 10, 6]}
              intensity={capabilities.isLamp && lampOn && isDark ? 0.85 : 1.75}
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

            {/* Ground plane that actually catches lamp & headlight illumination! */}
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
                  capabilities={capabilities}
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

        {/* ================================================================ */}
        {/* 1. HOVER PART PILL (TOP-CENTER) — Instant Part Discovery!         */}
        {/* ================================================================ */}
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

        {/* ================================================================ */}
        {/* 2. CONTEXTUAL SLIDERS (TOP-LEFT, ONLY WHEN ACTIVE)                */}
        {/* ================================================================ */}
        {hasModel && (showExplodeBar || sectionEnabled || (capabilities.isLamp && lampOn) || capabilities.isVehicle) && (
          <div className="absolute top-3 left-3 flex flex-col gap-2 z-20 max-w-[260px]">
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

            {capabilities.isLamp && glbDataUrl && lampOn && (
              <div
                className="px-3 py-2 border text-[11px] font-tech space-y-1.5"
                style={{ backgroundColor: surfaceBg, borderColor: surfaceBorder, color: surfaceFg }}
              >
                <div className="flex items-center justify-between">
                  <span className="text-[#FF7139] font-semibold">DIMMER</span>
                  <span>{Math.round(lampBrightness * 100)}%</span>
                </div>
                <input
                  type="range"
                  min={0.15}
                  max={1.0}
                  step={0.05}
                  value={lampBrightness}
                  onChange={(e) => setLampBrightness(parseFloat(e.target.value))}
                  className="w-full accent-[#FF7139] cursor-pointer"
                />
              </div>
            )}

            {capabilities.isVehicle && glbDataUrl && driveActive && (
              <div
                className="px-3 py-2 border text-[11px] font-tech space-y-1.5"
                style={{ backgroundColor: surfaceBg, borderColor: surfaceBorder, color: surfaceFg }}
              >
                <div className="flex items-center justify-between">
                  <span className="text-[#FF7139] font-semibold">STEERING WHEEL</span>
                  <span>{steerAngleDeg > 0 ? `L ${steerAngleDeg}°` : steerAngleDeg < 0 ? `R ${Math.abs(steerAngleDeg)}°` : "STRAIGHT"}</span>
                </div>
                <input
                  type="range"
                  min={-30}
                  max={30}
                  step={2}
                  value={steerAngleDeg}
                  onChange={(e) => setSteerAngleDeg(parseInt(e.target.value, 10))}
                  className="w-full accent-[#FF7139] cursor-pointer"
                />
                <div className="text-[10px] opacity-70">Use WASD or Arrow keys to steer &amp; drive</div>
              </div>
            )}
          </div>
        )}

        {/* ================================================================ */}
        {/* 3. ACREOS-STYLE SLIM VERTICAL CAMERA RAIL (RIGHT EDGE)            */}
        {/* ================================================================ */}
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
            style={{
              borderColor: surfaceBorder,
              color: showGrid ? "#FF7139" : surfaceMuted,
            }}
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

        {/* ================================================================ */}
        {/* 4. UNIFIED BOTTOM DOCK (ACREOS-STYLE OBJECT CARD + PLAY BAR)      */}
        {/* ================================================================ */}
        {hasModel && (
          <div className="absolute bottom-3 left-3 right-3 flex flex-wrap items-end justify-between gap-2 pointer-events-none z-20">
            {/* Bottom-Left: Live Object Card OR Selected Part Paint Card */}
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
                      const active =
                        selectedComp.color_hex.toLowerCase() === sw.color.toLowerCase();
                      return (
                        <button
                          key={sw.label}
                          type="button"
                          title={sw.label}
                          onClick={() =>
                            updateComponentAppearance(
                              selectedComp.component_key,
                              sw.color,
                              sw.material
                            )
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
                    {liveStatusText}
                  </span>
                </div>
              )}
            </div>

            {/* Bottom-Right: Context-Aware Interactive Digital-Twin Play Bar + Compact Tools */}
            <div className="pointer-events-auto flex flex-wrap items-center gap-1.5">
              {/* Smart Functional Controls — appear automatically for Lamps, Vehicles, Drones & Lids! */}
              {glbDataUrl && capabilities.isLamp && (
                <button
                  type="button"
                  onClick={toggleLamp}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-tech font-semibold border cursor-pointer transition-colors"
                  style={{
                    backgroundColor: lampOn ? "#FF7139" : surfaceBg,
                    borderColor: lampOn ? "#FF7139" : surfaceBorder,
                    color: lampOn ? "#171A1F" : surfaceFg,
                  }}
                >
                  <Lightbulb className="w-3.5 h-3.5" />
                  <span>{lampOn ? "LAMP ON" : "LAMP OFF"}</span>
                </button>
              )}

              {glbDataUrl && capabilities.isVehicle && (
                <>
                  <button
                    type="button"
                    onClick={toggleDriveActive}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-tech font-semibold border cursor-pointer transition-colors"
                    style={{
                      backgroundColor: driveActive ? "#FF7139" : surfaceBg,
                      borderColor: driveActive ? "#FF7139" : surfaceBorder,
                      color: driveActive ? "#171A1F" : surfaceFg,
                    }}
                  >
                    {driveActive ? <Square className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                    <span>{driveActive ? "STOP" : capabilities.isBike ? "RIDE BIKE" : "DRIVE"}</span>
                  </button>
                  {capabilities.hasHeadlights && (
                    <button
                      type="button"
                      title="Toggle headlights & beacons"
                      onClick={toggleHeadlights}
                      className="inline-flex items-center gap-1 px-2.5 py-2 text-xs font-tech font-semibold border cursor-pointer"
                      style={{
                        backgroundColor: surfaceBg,
                        borderColor: headlightsOn ? "#FF7139" : surfaceBorder,
                        color: headlightsOn ? "#FF7139" : surfaceFg,
                      }}
                    >
                      <Lightbulb className="w-3.5 h-3.5" />
                      <span className="hidden sm:inline">LIGHTS</span>
                    </button>
                  )}
                  {capabilities.hasCanopy && (
                    <button
                      type="button"
                      title="Open canopy to inspect seats & steering wheel inside"
                      onClick={toggleCanopyOpen}
                      className="inline-flex items-center gap-1 px-2.5 py-2 text-xs font-tech font-semibold border cursor-pointer"
                      style={{
                        backgroundColor: surfaceBg,
                        borderColor: canopyOpen ? "#FF7139" : surfaceBorder,
                        color: canopyOpen ? "#FF7139" : surfaceFg,
                      }}
                    >
                      <Car className="w-3.5 h-3.5" />
                      <span className="hidden sm:inline">{canopyOpen ? "CLOSE CAB" : "INTERIOR"}</span>
                    </button>
                  )}
                </>
              )}

              {glbDataUrl && capabilities.hasRotors && (
                <button
                  type="button"
                  onClick={toggleRotorsSpinning}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-tech font-semibold border cursor-pointer"
                  style={{
                    backgroundColor: rotorsSpinning ? "#FF7139" : surfaceBg,
                    borderColor: rotorsSpinning ? "#FF7139" : surfaceBorder,
                    color: rotorsSpinning ? "#171A1F" : surfaceFg,
                  }}
                >
                  <Fan className={`w-3.5 h-3.5 ${rotorsSpinning ? "animate-spin" : ""}`} />
                  <span>{rotorsSpinning ? "LAND" : "HOVER TEST"}</span>
                </button>
              )}

              {glbDataUrl && capabilities.hasLid && (
                <button
                  type="button"
                  onClick={toggleLidOpen}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-tech font-semibold border cursor-pointer"
                  style={{
                    backgroundColor: lidOpen ? "#FF7139" : surfaceBg,
                    borderColor: lidOpen ? "#FF7139" : surfaceBorder,
                    color: lidOpen ? "#171A1F" : surfaceFg,
                  }}
                >
                  <DoorOpen className="w-3.5 h-3.5" />
                  <span>{lidOpen ? "CLOSE LID" : "OPEN LID"}</span>
                </button>
              )}

              {/* Compact Square Icon-Only Showroom Tray (AcreOS style!) */}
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
