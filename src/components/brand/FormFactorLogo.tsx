import React from "react";

interface FormFactorLogoProps {
  variant?: "auto" | "dark" | "light" | "mono";
  size?: number;
  showWordmark?: boolean;
  className?: string;
}

/**
 * FormFactor "Axis Frame" brand mark (Concept C).
 * Built on a strict 64x64 integer coordinate grid. Solid fills only; zero gradients.
 */
export function FormFactorLogo({
  variant = "auto",
  size = 28,
  showWordmark = true,
  className = "",
}: FormFactorLogoProps) {
  const bracketFill =
    variant === "dark"
      ? "#D8D9D5"
      : variant === "light"
        ? "#292E36"
        : variant === "mono"
          ? "currentColor"
          : "var(--text-secondary)";

  const fFill =
    variant === "dark"
      ? "#F5F4F0"
      : variant === "light"
        ? "#171A1F"
        : variant === "mono"
          ? "currentColor"
          : "var(--text-primary)";

  const accentFill = variant === "mono" ? "currentColor" : "#FF7139";

  return (
    <span className={`inline-flex items-center gap-2.5 select-none ${className}`}>
      <svg
        xmlns="http://www.w3.org/2000/svg"
        viewBox="0 0 64 64"
        width={size}
        height={size}
        fill="none"
        aria-hidden="true"
        className="shrink-0"
      >
        <polygon points="6,6 22,6 22,10 10,10 10,22 6,22" fill={bracketFill} />
        <polygon points="42,6 58,6 58,22 54,22 54,10 42,10" fill={bracketFill} />
        <polygon points="54,42 58,42 58,58 42,58 42,54 54,54" fill={bracketFill} />
        <polygon points="6,42 10,42 10,54 22,54 22,58 6,58" fill={bracketFill} />
        <polygon
          points="17,17 47,17 47,24 25,24 25,30 39,30 39,37 25,37 25,47 17,47"
          fill={fFill}
        />
        <rect x="37" y="39" width="10" height="8" fill={accentFill} />
      </svg>
      {showWordmark && (
        <span
          className="font-heading font-extrabold tracking-[0.14em] leading-none"
          style={{
            fontSize: `${Math.max(13, Math.round(size * 0.56))}px`,
            color: fFill,
          }}
        >
          FORMFACTOR
        </span>
      )}
    </span>
  );
}
