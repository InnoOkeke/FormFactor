import assert from "node:assert/strict";
import test from "node:test";
import {
  inferFallbackInteractions,
  ObjectInteractionsArraySchema,
} from "../src/lib/cad-ir/interactions";

test("Desk Lamp NEVER receives Drive controls even with rim/hub/wheel part names", () => {
  const interactions = inferFallbackInteractions("Architectural Desk Lamp", "lighting", [
    { component_key: "base_rim", name: "Circular Base Rim" },
    { component_key: "usb_hub", name: "USB-C Hub Cutout" },
    { component_key: "dimmer_wheel", name: "Knurled Dimmer Wheel" },
    { component_key: "lamp_head", name: "Chamfered LED Lamp Head" },
    { component_key: "led_diffuser", name: "LED Diffuser Lens" },
  ]);

  assert.equal(
    interactions.some((i) => i.type === "drive"),
    false,
    "Lamp must NEVER have drive controls"
  );
  assert.equal(
    interactions.some((i) => i.type === "light" && i.dimmable),
    true,
    "Lamp should have a dimmable light control"
  );
  assert.equal(
    interactions.some((i) => i.type === "rotate" && !i.continuous),
    true,
    "Lamp should have a head-tilt angle slider"
  );
});

test("Delivery Van, Farm Tractor, and Sport Bike each receive tailored vehicle interactions", () => {
  const van = inferFallbackInteractions("Electric Cargo Van", "commercial_vehicle", [
    { component_key: "van_body", name: "Van Body" },
    { component_key: "front_tire_1", name: "Front Left Tyre" },
    { component_key: "rear_tire_1", name: "Rear Left Tyre" },
    { component_key: "steering_wheel", name: "Steering Wheel" },
    { component_key: "headlights", name: "LED Headlights" },
    { component_key: "cab_roof", name: "Van Roof" },
  ]);
  assert.equal(van.some((i) => i.type === "drive" && i.label === "Drive"), true);
  assert.equal(van.some((i) => i.type === "light"), true);
  assert.equal(van.some((i) => i.type === "slide"), true);

  const bike = inferFallbackInteractions("Gravel Sport Bicycle", "bicycle", [
    { component_key: "diamond_frame", name: "Frame" },
    { component_key: "front_tire", name: "Front Tyre" },
    { component_key: "rear_tire", name: "Rear Tyre" },
    { component_key: "handlebar", name: "Handlebar" },
    { component_key: "crank_pedals", name: "Crankset & Pedals" },
  ]);
  const ride = bike.find((i) => i.type === "drive");
  assert.ok(ride && ride.type === "drive");
  assert.equal(ride.label, "Ride Bike");
  assert.deepEqual(ride.crank_keys, ["crank_pedals"]);
});

test("Static decor like Fluted Planter receives zero fake interactive buttons", () => {
  const planter = inferFallbackInteractions("Sage Fluted Planter", "home_decor", [
    { component_key: "planter_body", name: "Fluted Planter Body" },
    { component_key: "saucer_rim", name: "Drainage Saucer Rim" },
  ]);
  assert.equal(planter.length, 0);
});

test("ObjectInteractionsArraySchema validates custom AI-authored interactions for arbitrary products", () => {
  const laptopInteractions = ObjectInteractionsArraySchema.parse([
    {
      id: "screen_hinge",
      type: "rotate",
      label: "Open Screen",
      target_keys: ["display_lid", "lcd_panel"],
      axis: "Y",
      continuous: false,
      min_deg: -115,
      max_deg: 0,
    },
    {
      id: "screen_glow",
      type: "light",
      label: "Screen Backlight",
      target_keys: ["lcd_panel"],
      color: "#DCEEFF",
      dimmable: true,
      cast_beam: false,
      default_on: true,
    },
  ]);
  assert.equal(laptopInteractions.length, 2);
});
