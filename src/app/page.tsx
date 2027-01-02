import Link from "next/link";
import { ArrowRight, Box, CheckSquare, Cpu, Download, Layers, ShieldCheck } from "lucide-react";
import { FormFactorLogo } from "@/components/brand/FormFactorLogo";
import { ThemeToggle } from "@/components/theme/ThemeToggle";

const PIPELINE_STAGES = [
  {
    index: "01",
    label: "DESCRIBE",
    title: "Natural-Language & Reference Interpretation",
    detail:
      "Describe the physical product in plain language or attach a reference photo. FormFactor separates confirmed requirements from engineering assumptions and asks targeted clarification questions before generating.",
  },
  {
    index: "02",
    label: "SPECIFY",
    title: "Versioned Parametric CAD Specification",
    detail:
      "Approved specifications compile into a strict, allowlisted CAD Intermediate Representation (IR) with explicit units, stable component IDs, datums, and material assignments.",
  },
  {
    index: "03",
    label: "CONSTRUCT",
    title: "Real OpenCascade B-Rep Geometry",
    detail:
      "An isolated CadQuery / OpenCascade worker builds genuine multi-component solid assemblies—never uneditable AI-hallucinated meshes—allowing individual part selection and parameter regeneration.",
  },
  {
    index: "04",
    label: "VALIDATE",
    title: "Deterministic Geometry & DFM Verification",
    detail:
      "Every design undergoes real B-Rep solid checks, STEP round-trip re-import validation, watertightness, collision/clearance, overhang, wall-thickness, and build-volume checks.",
  },
];

const EXPORT_FORMATS = [
  { ext: ".STEP", desc: "Verified OpenCascade B-Rep solid exchange" },
  { ext: ".STL", desc: "Configurable tolerance watertight mesh" },
  { ext: ".3MF", desc: "Assembly & material-aware 3D print archive" },
  { ext: ".GLB", desc: "Component-tagged interactive 3D preview" },
  { ext: ".PY", desc: "Editable native parametric CadQuery source" },
];

export default function LandingPage() {
  return (
    <div className="min-h-screen flex flex-col bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      {/* Top Navigation */}
      <header className="sticky top-0 z-30 border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-4">
          <Link href="/" className="flex items-center">
            <FormFactorLogo size={26} />
          </Link>

          <nav className="hidden md:flex items-center gap-6 text-xs font-tech tracking-wider text-[var(--text-secondary)]">
            <a href="#pipeline" className="hover:text-[var(--text-primary)] transition-colors">
              PIPELINE
            </a>
            <a href="#exports" className="hover:text-[var(--text-primary)] transition-colors">
              EXPORTS
            </a>
            <a href="#principles" className="hover:text-[var(--text-primary)] transition-colors">
              ENGINEERING
            </a>
          </nav>

          <div className="flex items-center gap-2.5">
            <ThemeToggle />
            <Link
              href="/auth?mode=signin"
              className="px-3 py-1.5 text-xs font-medium border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] transition-colors"
            >
              Sign in to save
            </Link>
            <Link
              href="/playground"
              className="px-3.5 py-1.5 text-xs font-semibold bg-[var(--accent-primary)] text-[var(--text-on-accent)] hover:bg-[var(--accent-primary-hover)] active:bg-[var(--accent-primary-active)] transition-colors"
            >
              Try Studio Free
            </Link>
          </div>
        </div>
      </header>

      {/* Hero Section */}
      <main className="flex-1">
        <section className="border-b border-[var(--border-subtle)]">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 py-14 lg:py-20 grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
            <div className="lg:col-span-6 space-y-6">
              <h1 className="font-heading text-4xl sm:text-5xl lg:text-[54px] font-extrabold tracking-tight leading-[1.06]">
                Your ideas deserve to become real.
              </h1>

              <p className="text-base sm:text-lg text-[var(--text-secondary)] leading-relaxed max-w-xl">
                Turn plain-language ideas into live interactive 3D models, editable CAD files,
                and 3D-print-ready designs — no sign-up required to try.
              </p>

              <div className="flex flex-wrap items-center gap-3 pt-1">
                <Link
                  href="/playground"
                  className="inline-flex items-center gap-2 px-5 py-3 text-sm font-semibold bg-[var(--accent-primary)] text-[var(--text-on-accent)] hover:bg-[var(--accent-primary-hover)] active:bg-[var(--accent-primary-active)] transition-colors"
                >
                  <span>Try Studio Now (No Sign-Up)</span>
                  <ArrowRight className="w-4 h-4" aria-hidden="true" />
                </Link>
                <Link
                  href="/auth?mode=signin"
                  className="inline-flex items-center gap-2 px-5 py-3 text-sm font-medium border border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] transition-colors"
                >
                  Sign in for Cloud Projects
                </Link>
              </div>

              <div className="pt-3 space-y-2">
                <div className="text-[11px] font-tech text-[var(--text-muted)]">
                  INSTANT 1-CLICK EXAMPLES:
                </div>
                <div className="flex flex-wrap gap-2 text-xs font-tech">
                  {[
                    { key: "tractor", label: "Farm Tractor" },
                    { key: "car", label: "GT Sports Car" },
                    { key: "bike", label: "Sport Bike" },
                    { key: "lamp", label: "Desk Lamp" },
                    { key: "drone", label: "Quad Drone" },
                    { key: "planter", label: "Fluted Planter" },
                  ].map((item) => (
                    <Link
                      key={item.key}
                      href={`/playground?preset=${item.key}`}
                      className="px-2.5 py-1 border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[#FF7139] hover:text-[#FF7139] transition-colors"
                    >
                      {item.label} →
                    </Link>
                  ))}
                </div>
              </div>

              <div className="pt-4 border-t border-[var(--border-subtle)] flex flex-wrap gap-x-6 gap-y-2 text-xs font-tech text-[var(--text-muted)]">
                <span>DESCRIBE IT.</span>
                <span>PLAY WITH IT.</span>
                <span>VALIDATE IT.</span>
                <span className="text-[var(--accent-primary)] font-semibold">MANUFACTURE IT.</span>
              </div>
            </div>

            {/* Right: Dark Engineering Viewport Architectural Schematic */}
            <div className="lg:col-span-6">
              <div
                data-viewport-theme="dark"
                className="border border-[#292E36] bg-[#171A1F] text-[#F5F4F0]"
              >
                {/* Viewport Chrome Bar */}
                <div className="flex items-center justify-between px-3.5 py-2.5 border-b border-[#292E36] bg-[#20242B]">
                  <div className="flex items-center gap-2 text-xs font-tech">
                    <span className="w-2 h-2 bg-[#FF7139]" aria-hidden="true" />
                    <span className="text-[#F5F4F0] font-semibold">VIEWPORT // ISO-01</span>
                    <span className="text-[#9BA1AA]">UNITS: MM</span>
                  </div>
                  <span className="px-2 py-0.5 text-[11px] font-tech font-semibold bg-[#267A61] text-[#F5F4F0]">
                    OPEN CASCADE B-REP
                  </span>
                </div>

                {/* Schematic Canvas */}
                <div className="cad-grid-viewport-dark p-6 sm:p-8 flex flex-col items-center justify-center relative min-h-[320px]">
                  <div className="absolute top-3 left-3.5 text-[11px] font-tech text-[#9BA1AA]">
                    SOLID · COMPONENT TREE · PARAMETRIC IR
                  </div>
                  <div className="absolute top-3 right-3.5 text-[11px] font-tech text-[#FF7139]">
                    SELECTED: base_housing
                  </div>

                  <svg
                    viewBox="0 0 360 220"
                    className="w-full max-w-[360px] h-auto"
                    fill="none"
                    role="img"
                    aria-label="Orthographic parametric desk lamp CAD schematic showing selected base component in Industrial Orange"
                  >
                    <line x1="28" y1="168" x2="332" y2="168" stroke="#292E36" strokeWidth="1.5" />
                    <line
                      x1="180"
                      y1="20"
                      x2="180"
                      y2="195"
                      stroke="#292E36"
                      strokeWidth="1"
                      strokeDasharray="4 4"
                    />
                    {/* Selected Base Housing (Industrial Orange outline) */}
                    <ellipse
                      cx="180"
                      cy="164"
                      rx="84"
                      ry="20"
                      fill="#292E36"
                      stroke="#FF7139"
                      strokeWidth="2"
                    />
                    <rect x="96" y="138" width="168" height="26" fill="#292E36" />
                    <line x1="96" y1="138" x2="96" y2="164" stroke="#FF7139" strokeWidth="2" />
                    <line x1="264" y1="138" x2="264" y2="164" stroke="#FF7139" strokeWidth="2" />
                    <ellipse
                      cx="180"
                      cy="138"
                      rx="84"
                      ry="20"
                      fill="#20242B"
                      stroke="#FF7139"
                      strokeWidth="2"
                    />
                    {/* USB-C cutout */}
                    <rect
                      x="210"
                      y="151"
                      width="20"
                      height="6"
                      fill="#171A1F"
                      stroke="#FF7139"
                      strokeWidth="1.5"
                    />
                    {/* Lower Arm */}
                    <polygon
                      points="170,136 188,136 146,66 132,72"
                      fill="#D8D9D5"
                      stroke="#171A1F"
                      strokeWidth="1.5"
                    />
                    {/* Pivot Joint 1 */}
                    <circle cx="139" cy="69" r="10" fill="#171A1F" stroke="#FF7139" strokeWidth="2" />
                    <circle cx="139" cy="69" r="3.5" fill="#FF7139" />
                    {/* Upper Arm */}
                    <polygon
                      points="145,62 240,34 244,46 149,74"
                      fill="#F5F4F0"
                      stroke="#171A1F"
                      strokeWidth="1.5"
                    />
                    {/* Pivot Joint 2 */}
                    <circle cx="242" cy="40" r="7" fill="#292E36" stroke="#D8D9D5" strokeWidth="1.5" />
                    {/* LED Head + Diffuser */}
                    <polygon
                      points="228,28 296,42 288,64 220,50"
                      fill="#F5F4F0"
                      stroke="#171A1F"
                      strokeWidth="1.5"
                    />
                    <polygon points="224,52 284,65 281,71 221,58" fill="#FF7139" />
                    {/* Dimension annotation */}
                    <line x1="96" y1="196" x2="264" y2="196" stroke="#FF7139" strokeWidth="1.25" />
                    <line x1="96" y1="189" x2="96" y2="203" stroke="#FF7139" strokeWidth="1.25" />
                    <line x1="264" y1="189" x2="264" y2="203" stroke="#FF7139" strokeWidth="1.25" />
                    <rect
                      x="136"
                      y="186"
                      width="88"
                      height="20"
                      fill="#171A1F"
                      stroke="#FF7139"
                      strokeWidth="1.25"
                    />
                    <text
                      x="180"
                      y="200"
                      textAnchor="middle"
                      fill="#FF7139"
                      fontFamily="IBM Plex Mono, monospace"
                      fontSize="11"
                    >
                      Ø 140.0 mm
                    </text>
                  </svg>
                </div>

                {/* Viewport Bottom Telemetry Strip */}
                <div className="grid grid-cols-3 border-t border-[#292E36] bg-[#20242B] text-xs font-tech">
                  <div className="px-3.5 py-2.5 border-r border-[#292E36]">
                    <div className="text-[#9BA1AA] text-[11px]">KERNEL</div>
                    <div className="text-[#F5F4F0] mt-0.5">CadQuery / OCCT</div>
                  </div>
                  <div className="px-3.5 py-2.5 border-r border-[#292E36]">
                    <div className="text-[#9BA1AA] text-[11px]">AI ORCHESTRATION</div>
                    <div className="text-[#F5F4F0] mt-0.5">Amazon Bedrock</div>
                  </div>
                  <div className="px-3.5 py-2.5">
                    <div className="text-[#9BA1AA] text-[11px]">EXPORTS</div>
                    <div className="text-[#FF7139] mt-0.5">STEP · STL · PY</div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Pipeline Section */}
        <section id="pipeline" className="border-b border-[var(--border-subtle)] py-16">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 space-y-8">
            <div className="max-w-2xl space-y-2">
              <div className="text-xs font-tech tracking-widest text-[var(--accent-primary)] font-semibold">
                HOW FORMFACTOR WORKS
              </div>
              <h2 className="font-heading text-2xl sm:text-3xl font-bold tracking-tight">
                An end-to-end engineering pipeline, not a 3D mockup generator.
              </h2>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
              {PIPELINE_STAGES.map((stage) => (
                <div
                  key={stage.index}
                  className="border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 flex flex-col justify-between space-y-4"
                >
                  <div className="space-y-3">
                    <div className="flex items-center justify-between text-xs font-tech">
                      <span className="text-[var(--accent-primary)] font-semibold">
                        {stage.index} // {stage.label}
                      </span>
                    </div>
                    <h3 className="font-heading text-base font-bold leading-snug">
                      {stage.title}
                    </h3>
                    <p className="text-sm text-[var(--text-secondary)] leading-relaxed">
                      {stage.detail}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Exports & Engineering Principles */}
        <section id="exports" className="border-b border-[var(--border-subtle)] py-16">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 grid grid-cols-1 lg:grid-cols-12 gap-8">
            <div className="lg:col-span-5 space-y-4">
              <div className="text-xs font-tech tracking-widest text-[var(--accent-primary)] font-semibold">
                GENUINE ENGINEERING FILES
              </div>
              <h2 className="font-heading text-2xl sm:text-3xl font-bold tracking-tight">
                Export solids you can open in SolidWorks, Fusion, FreeCAD, or your slicer.
              </h2>
              <p className="text-sm text-[var(--text-secondary)] leading-relaxed">
                Every exported file originates directly from OpenCascade solid geometry and is
                version-tracked against your project. STEP preserves neutral B-Rep solid geometry;
                native CadQuery Python preserves editable parametric construction logic.
              </p>
            </div>

            <div className="lg:col-span-7 grid grid-cols-1 sm:grid-cols-2 gap-3">
              {EXPORT_FORMATS.map((fmt) => (
                <div
                  key={fmt.ext}
                  className="border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 flex items-start gap-3"
                >
                  <Download
                    className="w-4 h-4 text-[var(--accent-primary)] mt-0.5 shrink-0"
                    aria-hidden="true"
                  />
                  <div>
                    <div className="font-tech text-sm font-semibold">{fmt.ext}</div>
                    <div className="text-xs text-[var(--text-secondary)] mt-1">{fmt.desc}</div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Engineering Integrity Principles */}
        <section id="principles" className="py-16">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 grid grid-cols-1 md:grid-cols-3 gap-5">
            <div className="border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 space-y-2.5">
              <Layers className="w-5 h-5 text-[var(--accent-primary)]" aria-hidden="true" />
              <h3 className="font-heading text-base font-bold">Component-Level Editing</h3>
              <p className="text-sm text-[var(--text-secondary)] leading-relaxed">
                Modify individual parts conversationally or via exact numeric parameters without
                destroying unrelated assembly components.
              </p>
            </div>
            <div className="border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 space-y-2.5">
              <CheckSquare className="w-5 h-5 text-[#267A61]" aria-hidden="true" />
              <h3 className="font-heading text-base font-bold">Zero Fabricated Validation</h3>
              <p className="text-sm text-[var(--text-secondary)] leading-relaxed">
                Designs are never marked manufacturing-ready by AI guesswork. Every report reflects
                real geometry checks and explicit tolerances.
              </p>
            </div>
            <div className="border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 space-y-2.5">
              <ShieldCheck className="w-5 h-5 text-[var(--accent-primary)]" aria-hidden="true" />
              <h3 className="font-heading text-base font-bold">Private-by-Default IP</h3>
              <p className="text-sm text-[var(--text-secondary)] leading-relaxed">
                PostgreSQL row-level security, isolated CAD execution containers, and short-lived
                presigned S3 URLs keep your designs strictly under your control.
              </p>
            </div>
          </div>
        </section>
      </main>

      {/* Footer */}
      <footer className="border-t border-[var(--border-subtle)] bg-[var(--bg-surface)]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6 flex flex-wrap items-center justify-between gap-4 text-xs font-tech text-[var(--text-muted)]">
          <div className="flex items-center gap-3">
            <FormFactorLogo size={20} showWordmark={false} />
            <span>FORMFACTOR // PARAMETRIC CAD &amp; MANUFACTURING STUDIO</span>
          </div>
          <div className="flex items-center gap-4">
            <span className="inline-flex items-center gap-1.5">
              <Cpu className="w-3.5 h-3.5" aria-hidden="true" />
              AWS AMPLIFY GEN 3 · BEDROCK · OPENCASCADE
            </span>
            <Link href="/dashboard" className="text-[var(--text-primary)] hover:text-[var(--accent-primary)]">
              WORKSPACE
            </Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
