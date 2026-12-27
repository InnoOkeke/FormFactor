-- FormFactor Reference Data Seed Migration
-- Populates authoritative, attributable generic material properties and configurable
-- manufacturing validation profiles. Values distinguish generic references from supplier datasheets.

insert into public.materials (
  code, name, category, density_g_cm3, tensile_strength_mpa, yield_strength_mpa,
  elastic_modulus_gpa, max_service_temp_c, compatible_processes,
  source_reference, is_generic_reference, limitations
) values
  -- Plastics
  (
    'pla', 'PLA (Polylactic Acid)', 'plastic', 1.2400, 50.00, 45.00, 3.500, 55.00,
    array['fdm'],
    'MatWeb / Generic FDM PLA Reference Datasheet', true,
    'Low heat deflection temperature (~55 C); brittle under impact; not suited for outdoor UV exposure.'
  ),
  (
    'petg', 'PETG (Glycol-Modified PET)', 'plastic', 1.2700, 50.00, 46.00, 2.100, 75.00,
    array['fdm'],
    'MatWeb / Generic FDM PETG Reference Datasheet', true,
    'More flexible and heat-resistant than PLA; prone to minor stringing and moisture absorption during printing.'
  ),
  (
    'abs', 'ABS (Acrylonitrile Butadiene Styrene)', 'plastic', 1.0400, 40.00, 38.00, 2.200, 95.00,
    array['fdm', 'injection_moulding'],
    'MatWeb / Generic ABS Engineering Reference', true,
    'Requires heated enclosure for FDM to prevent warping; degrades under prolonged UV without stabilizers.'
  ),
  (
    'asa', 'ASA (Acrylonitrile Styrene Acrylate)', 'plastic', 1.0700, 45.00, 42.00, 2.200, 95.00,
    array['fdm', 'injection_moulding'],
    'MatWeb / Generic ASA Engineering Reference', true,
    'UV- and weather-resistant alternative to ABS; requires enclosed heated build chamber for FDM.'
  ),
  (
    'nylon_pa12', 'Nylon PA12 (Polyamide 12)', 'plastic', 1.0100, 48.00, 42.00, 1.700, 110.00,
    array['fdm', 'injection_moulding', 'cnc'],
    'MatWeb / Generic PA12 Engineering Reference', true,
    'Hygroscopic filament requires drying before printing; high wear resistance and toughness.'
  ),
  (
    'tpu_95a', 'TPU 95A (Thermoplastic Polyurethane)', 'plastic', 1.2100, 35.00, null, 0.060, 80.00,
    array['fdm'],
    'MatWeb / Generic Shore 95A TPU Reference', true,
    'Flexible elastomer; avoid unsupported bridges and thin tall cantilevered structures in FDM.'
  ),
  (
    'sla_resin_standard', 'Standard Photopolymer Resin (SLA)', 'plastic', 1.1800, 55.00, 45.00, 2.500, 65.00,
    array['sla'],
    'Generic Standard SLA Photopolymer Reference', true,
    'High surface fidelity and fine features; hollow cavities require drain holes; brittle compared to engineering thermoplastics.'
  ),
  -- Metals
  (
    'al_6061_t6', 'Aluminium 6061-T6', 'metal', 2.7000, 310.00, 276.00, 68.900, 150.00,
    array['cnc'],
    'ASM Handbook / MatWeb Aluminum 6061-T6 Reference', true,
    'Excellent machinability and strength-to-weight ratio; not directly FDM-printable (requires CNC machining or metal additive).'
  ),
  (
    'ss_304', 'Stainless Steel 304', 'metal', 8.0000, 505.00, 215.00, 193.000, 400.00,
    array['cnc'],
    'ASM Handbook / MatWeb AISI 304 Stainless Steel Reference', true,
    'High corrosion resistance; work-hardens during CNC machining and increases part mass significantly.'
  ),
  (
    'mild_steel_a36', 'Mild Steel (ASTM A36)', 'metal', 7.8500, 400.00, 250.00, 200.000, 350.00,
    array['cnc'],
    'ASTM A36 / MatWeb Structural Carbon Steel Reference', true,
    'Requires surface coating (powder coat, zinc, paint) to prevent oxidation/rust.'
  ),
  (
    'brass_c360', 'Brass C36000 (Free-Machining)', 'metal', 8.4900, 385.00, 310.00, 97.000, 200.00,
    array['cnc'],
    'Copper Development Association / MatWeb C36000 Reference', true,
    'Superior CNC machinability and low friction; high density.'
  ),
  (
    'copper_c110', 'Copper C11000 (ETP)', 'metal', 8.9400, 220.00, 70.00, 117.000, 200.00,
    array['cnc'],
    'Copper Development Association / MatWeb C11000 Reference', true,
    'High thermal and electrical conductivity; soft/gummy to machine.'
  ),
  -- Other materials
  (
    'wood_birch_ply', 'Birch Plywood (Architectural Grade)', 'other', 0.6800, 45.00, null, 10.500, 80.00,
    array['cnc'],
    'USDA Wood Handbook Generic Birch Plywood Reference', true,
    'Anisotropic layered sheet material; suited for 2.5D CNC routing and laser cutting rather than complex 3D overhangs.'
  ),
  (
    'acrylic_pmma', 'Cast Acrylic (PMMA)', 'other', 1.1900, 70.00, 65.00, 3.100, 80.00,
    array['cnc'],
    'MatWeb / Generic Cast PMMA Sheet Reference', true,
    'Optical clarity for diffusers/windows; prone to stress cracking near sharp internal corners or overtightened fasteners.'
  ),
  (
    'carbon_fiber_epoxy', 'Carbon-Fibre Epoxy Composite (Quasi-Isotropic)', 'other', 1.5500, 600.00, null, 70.000, 120.00,
    array['cnc'],
    'Generic Quasi-Isotropic CFRP Laminate Reference', true,
    'Extremely stiff and lightweight; properties depend heavily on ply layup orientation; requires specialized composite tooling.'
  )
on conflict (code) do nothing;

insert into public.manufacturing_profiles (
  code, name, process,
  build_volume_x_mm, build_volume_y_mm, build_volume_z_mm,
  min_wall_thickness_mm, max_overhang_deg, min_clearance_mm,
  is_validated_in_mvp, notes
) values
  (
    'fdm_standard_220',
    'Standard Desktop FDM (220×220×250 mm, 0.4 mm nozzle)',
    'fdm',
    220.00, 220.00, 250.00,
    1.200, 45.00, 0.300,
    true,
    'Baseline desktop FDM thresholds: >=1.2 mm walls (3 perimeters at 0.4 mm), <=45 deg unsupported overhangs, >=0.30 mm moving/assembly clearance.'
  ),
  (
    'fdm_large_300',
    'Large-Format FDM (300×300×350 mm, 0.4 mm nozzle)',
    'fdm',
    300.00, 300.00, 350.00,
    1.600, 45.00, 0.350,
    true,
    'Larger build envelope for desk lamps, monitor stands, and full enclosures with conservative 1.6 mm minimum wall thickness.'
  ),
  (
    'sla_desktop_145',
    'Desktop Resin SLA (145×145×175 mm)',
    'sla',
    145.00, 145.00, 175.00,
    0.800, 35.00, 0.200,
    true,
    'High-resolution SLA resin printing: finer 0.8 mm supported walls and 0.20 mm clearance; requires supports on overhangs beyond 35 deg.'
  ),
  (
    'cnc_3axis_framework',
    '3-Axis CNC Milling (Extensible Framework — Partial Checks)',
    'cnc',
    400.00, 300.00, 150.00,
    1.500, 90.00, 0.150,
    false,
    'Extensible profile placeholder. Full tool-accessibility, internal corner radius, and undercut verification are not yet claimed as complete in MVP.'
  ),
  (
    'injection_moulding_framework',
    'Injection Moulding (Planned — Not Validated in MVP)',
    'injection_moulding',
    300.00, 300.00, 200.00,
    1.000, 90.00, 0.200,
    false,
    'Planned future support for draft angle, wall uniformity, parting line, and undercut validation. Marked Not Checked in MVP.'
  )
on conflict (code) do nothing;
