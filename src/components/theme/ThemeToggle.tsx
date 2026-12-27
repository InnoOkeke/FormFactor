"use client";

import { Moon, Sun } from "lucide-react";
import { useTheme } from "./ThemeProvider";

export function ThemeToggle() {
  const { theme, toggleTheme } = useTheme();

  return (
    <button
      type="button"
      onClick={toggleTheme}
      aria-label={`Switch to ${theme === "dark" ? "light" : "dark"} theme`}
      title={`Switch to ${theme === "dark" ? "light" : "dark"} theme`}
      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-tech border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)] active:border-[var(--accent-primary)] transition-colors cursor-pointer"
    >
      {theme === "dark" ? (
        <>
          <Sun className="w-3.5 h-3.5" aria-hidden="true" />
          <span>LIGHT</span>
        </>
      ) : (
        <>
          <Moon className="w-3.5 h-3.5" aria-hidden="true" />
          <span>DARK</span>
        </>
      )}
    </button>
  );
}
