# FormFactor — Brand Identity & Visual Guidelines

**Core Promise:** *Describe it. Design it. Validate it. Manufacture it.*
**Primary Brand Mark:** **Axis Frame** (Viewport Calibration Brackets + Machined Interior F-Section + Industrial Orange Origin Datum Block).

---

## 1. Logo System

All FormFactor logos are built on a strict `64 × 64` integer coordinate grid using **100% solid fills and zero gradients**.

| Asset | File | Use Case |
|---|---|---|
| Primary Mark (Dark Surface) | `brand/logo/formfactor-mark-dark.svg` | Dark UI navbars, 3D viewport chrome, dark decks |
| Primary Mark (Light Surface) | `brand/logo/formfactor-mark-light.svg` | Light UI navbars, documentation, light surfaces |
| Monochrome Dark | `brand/logo/formfactor-mark-mono-dark.svg` | Single-ink print, technical drawings, CAD title blocks |
| Monochrome Light | `brand/logo/formfactor-mark-mono-light.svg` | Reversed single-ink overlays |
| Horizontal Wordmark (Dark / Light) | `brand/logo/formfactor-wordmark-dark.svg` / `-light.svg` | Website header, README header, marketing hero |
| Stacked Lockup (Dark / Light) | `brand/logo/formfactor-stacked-dark.svg` / `-light.svg` | Splash screens, slides, centered marketing blocks |
| App Tiles (Dark / Light / Orange) | `brand/logo/formfactor-tile-*.svg` | App launcher icons, social avatars, profile badges |
| Web Favicon & Raster Icons | `brand/web/favicon.svg`, `favicon.ico`, `favicon-32x32.png`, `apple-touch-icon.png`, `icon-192.png`, `icon-512.png` | Browser tabs, PWA, iOS/Android home screen |
| Social & Repo Banners | `brand/social/github-banner.svg`, `og-card.svg` | GitHub repository social card, README hero, OpenGraph |

### Clear Space & Minimum Sizing
- Maintain clear space around the mark equal to at least **0.5× the mark height** on all four sides.
- Minimum mark size: **16 px** (favicon / compact toolbar).
- Minimum horizontal wordmark width: **120 px**.
- Never apply gradients, drop shadows, glows, bevels, or non-palette fills to the mark.

---

## 2. Colour System (Solid Colours Only)

No gradients anywhere in the product or marketing materials.

### Primary Palette
| Token | Hex | Role |
|---|---|---|
| Graphite Black (`--ff-graphite`) | `#171A1F` | Dark mode canvas, light mode primary text, dark 3D viewport background |
| Warm White (`--ff-warm-white`) | `#F5F4F0` | Light mode canvas, dark mode primary text |
| Industrial Orange (`--ff-orange`) | `#FF7139` | Primary CTAs, focus rings, 3D component selection outlines, active datum markers |
| Slate (`--ff-slate`) | `#292E36` | Dark mode panels, technical borders, light mode secondary headings |
| Steel Grey (`--ff-steel`) | `#D8D9D5` | Light mode borders, dark mode secondary text & viewport brackets |

### Status Palette
| Token | Hex | Role |
|---|---|---|
| Verified Green (`--ff-verified`) | `#267A61` | Validation passed, watertight mesh confirmed, STEP verified |
| Error Red (`--ff-error`) | `#D94B45` | Validation failed, non-manifold geometry, build-volume violation, real API error |
| Warning Amber (`--ff-warning`) | `#C97A16` | Caution thresholds (e.g., overhang angle near limit, tight clearance) |

### Accessible Contrast Rules
- On **Industrial Orange (`#FF7139`)**, always set button/badge text in **Graphite Black (`#171A1F`)** (contrast ratio ~6.5:1, passes WCAG AA/AAA for bold UI labels) rather than pure white.
- On **Graphite Black (`#171A1F`)**, use **Warm White (`#F5F4F0`)** for primary text (~16:1) and **Steel Grey (`#D8D9D5`)** for secondary metadata (~12:1).

---

## 3. Typography

| Role | Typeface | Weights | Usage |
|---|---|---|---|
| Display & Major Headings | **Manrope** | 700, 800 | Landing headlines, page titles, wordmark |
| Body & Interface Controls | **Inter** | 400, 500, 600 | Navigation, assistant chat, labels, descriptions |
| Engineering & Technical Values | **IBM Plex Mono** | 400, 500, 600 | Dimensions (`140.0 mm`), coordinates, material codes, validation metrics, job states |

Always apply `font-variant-numeric: tabular-nums` to all dimensional readouts, coordinates, and validation tables so numbers never jitter when parameters update.

---

## 4. Theme & 3D Viewport Rules

1. **Dual Application Themes:** Both Light (`Warm White #F5F4F0` canvas) and Dark (`Graphite #171A1F` canvas) themes are first-class citizens via `brand/tokens.css`.
2. **Independent 3D Viewport Theme:** The Three.js viewport always defaults to **Dark Mode (`#171A1F` + subtle grid)** regardless of the surrounding app theme, with an explicit viewport-local toggle to switch to Light Mode.
3. **Industrial Geometry:** Keep border radii tight (`0px`–`4px`), use crisp `1px` solid borders instead of heavy shadows, and avoid glassmorphism, purple AI styling, or decorative animations.
