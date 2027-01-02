import { z } from "zod";

/**
 * Universal per-object interactive feature definitions authored dynamically by Engine v3
 * for each specific user product (lamp, car, tractor, van, bike, laptop, fan, drone, case, etc.).
 */
export const ObjectInteractionSchema = z.discriminatedUnion("type", [
  z.object({
    id: z.string().min(1).max(40),
    type: z.literal("light"),
    label: z.string().min(1).max(36),
    target_keys: z.array(z.string().min(1)).min(1).max(8),
    color: z
      .string()
      .regex(/^#[0-9A-Fa-f]{6}$/)
      .default("#FFF0D4"),
    dimmable: z.boolean().default(false),
    cast_beam: z.boolean().default(true),
    pulse: z.boolean().default(false),
    default_on: z.boolean().default(true),
  }),
  z.object({
    id: z.string().min(1).max(40),
    type: z.literal("drive"),
    label: z.string().min(1).max(36),
    wheel_keys: z.array(z.string().min(1)).min(1).max(16),
    front_wheel_keys: z.array(z.string().min(1)).max(8).default([]),
    steering_keys: z.array(z.string().min(1)).max(6).default([]),
    crank_keys: z.array(z.string().min(1)).max(4).default([]),
    max_steer_deg: z.number().min(8).max(40).default(28),
  }),
  z.object({
    id: z.string().min(1).max(40),
    type: z.literal("slide"),
    label: z.string().min(1).max(36),
    active_label: z.string().min(1).max(36).optional(),
    target_keys: z.array(z.string().min(1)).min(1).max(8),
    offset_mm: z.tuple([z.number(), z.number(), z.number()]).default([0, 0, 38]),
    tilt_deg: z.tuple([z.number(), z.number(), z.number()]).default([0, -15, 0]),
  }),
  z.object({
    id: z.string().min(1).max(40),
    type: z.literal("rotate"),
    label: z.string().min(1).max(36),
    target_keys: z.array(z.string().min(1)).min(1).max(10),
    axis: z.enum(["X", "Y", "Z"]).default("Y"),
    continuous: z.boolean().default(false),
    rpm: z.number().min(5).max(1200).default(120),
    min_deg: z.number().min(-180).max(0).default(-35),
    max_deg: z.number().min(0).max(180).default(35),
    hover_lift_mm: z.number().min(0).max(120).default(0),
  }),
]);

export type ObjectInteraction = z.infer<typeof ObjectInteractionSchema>;

export const ObjectInteractionsArraySchema = z.array(ObjectInteractionSchema).max(6);

/**
 * Safe fallback inference ONLY for legacy saved designs created before AI-authored interactions.
 * Strictly category-guarded so a lamp, planter, mug, or enclosure can NEVER receive vehicle controls!
 */
export function inferFallbackInteractions(
  productName: string,
  category: string,
  components: Array<{ component_key: string; name: string }>
): ObjectInteraction[] {
  const meta = `${productName} ${category}`.toLowerCase();
  const keys = components.map((c) => ({
    key: c.component_key,
    text: `${c.component_key} ${c.name}`.toLowerCase(),
  }));

  const isLamp = /\b(lamp|light|lantern|sconce|flashlight|torch)\b/.test(meta);
  const isDrone = /\b(drone|quadcopter|helicopter|uav)\b/.test(meta);
  const isBike = /\b(bike|bicycle|cycle|motorcycle|scooter)\b/.test(meta);
  const isVehicle =
    !isLamp &&
    !isDrone &&
    (/\b(car|coupe|supercar|tractor|truck|van|bus|suv|rover|buggy|jeep|tank|vehicle|wagon|train)\b/.test(
      meta
    ) ||
      isBike);
  const isFan = /\b(fan|turbine|windmill)\b/.test(meta);
  const isEnclosure = /\b(enclosure|case|box|jar|container|chest|housing|laptop)\b/.test(meta);

  const out: ObjectInteraction[] = [];

  if (isLamp) {
    const lensKeys = keys
      .filter((k) => /(diffuser|lens|bulb|led|lamp_head|shade)/.test(k.text))
      .map((k) => k.key);
    out.push({
      id: "lamp_power",
      type: "light",
      label: "Lamp Light",
      target_keys: lensKeys.length > 0 ? lensKeys : keys.slice(-1).map((k) => k.key),
      color: "#FFE8C2",
      dimmable: true,
      cast_beam: true,
      pulse: false,
      default_on: true,
    });
    const headKeys = keys
      .filter((k) => /(lamp_head|head|diffuser|shade)/.test(k.text))
      .map((k) => k.key);
    if (headKeys.length > 0) {
      out.push({
        id: "tilt_head",
        type: "rotate",
        label: "Tilt Lamp Head",
        target_keys: headKeys,
        axis: "Y",
        continuous: false,
        rpm: 60,
        min_deg: -30,
        max_deg: 30,
        hover_lift_mm: 0,
      });
    }
    return out;
  }

  if (isVehicle) {
    const wheelKeys = keys
      .filter((k) => /(tire|tyre|wheel|rim|brake_disc)/.test(k.text) && !/steering/.test(k.text))
      .map((k) => k.key);
    const frontWheelKeys = wheelKeys.filter((k) => /front|_1|_2/.test(k.toLowerCase()));
    const steerKeys = keys
      .filter((k) => /(steering|handlebar|fork)/.test(k.text))
      .map((k) => k.key);
    const crankKeys = keys.filter((k) => /(crank|pedal)/.test(k.text)).map((k) => k.key);

    if (wheelKeys.length > 0) {
      out.push({
        id: "vehicle_drive",
        type: "drive",
        label: isBike ? "Ride Bike" : "Drive",
        wheel_keys: wheelKeys,
        front_wheel_keys: frontWheelKeys,
        steering_keys: steerKeys,
        crank_keys: crankKeys,
        max_steer_deg: 28,
      });
    }

    const lightKeys = keys
      .filter((k) => /(headlight|taillight|beacon|light_bar)/.test(k.text))
      .map((k) => k.key);
    if (lightKeys.length > 0) {
      out.push({
        id: "vehicle_lights",
        type: "light",
        label: "Headlights",
        target_keys: lightKeys,
        color: "#FFF5DE",
        dimmable: false,
        cast_beam: true,
        pulse: lightKeys.some((k) => k.toLowerCase().includes("beacon")),
        default_on: true,
      });
    }

    const cabKeys = keys
      .filter((k) => /(canopy|cab_glass|cab_roof|roof|hood|door)/.test(k.text))
      .map((k) => k.key);
    if (cabKeys.length > 0) {
      out.push({
        id: "open_interior",
        type: "slide",
        label: "Interior View",
        active_label: "Close Cabin",
        target_keys: cabKeys,
        offset_mm: [-6, 0, 36],
        tilt_deg: [0, -16, 0],
      });
    }
    return out;
  }

  if (isDrone || isFan) {
    const rotorKeys = keys
      .filter((k) => /(prop|rotor|blade|fan)/.test(k.text))
      .map((k) => k.key);
    if (rotorKeys.length > 0) {
      out.push({
        id: "spin_rotors",
        type: "rotate",
        label: isDrone ? "Hover Test" : "Spin Fan",
        target_keys: rotorKeys,
        axis: "Z",
        continuous: true,
        rpm: isDrone ? 700 : 320,
        min_deg: 0,
        max_deg: 0,
        hover_lift_mm: isDrone ? 55 : 0,
      });
    }
    return out;
  }

  if (isEnclosure) {
    const lidKeys = keys
      .filter((k) => /(lid|cover|top_plate|cap)/.test(k.text) && !/hub/.test(k.text))
      .map((k) => k.key);
    if (lidKeys.length > 0) {
      out.push({
        id: "open_lid",
        type: "slide",
        label: "Open Lid",
        active_label: "Close Lid",
        target_keys: lidKeys,
        offset_mm: [0, 0, 42],
        tilt_deg: [0, -12, 0],
      });
    }
  }

  return out;
}
