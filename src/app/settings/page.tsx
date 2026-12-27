"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  Loader2,
  Shield,
  User,
} from "lucide-react";
import { FormFactorLogo } from "@/components/brand/FormFactorLogo";
import { ThemeToggle } from "@/components/theme/ThemeToggle";
import {
  formatAuthError,
  getBackendClient,
  isBackendConfigured,
} from "@/lib/amplify-client";

export default function SettingsPage() {
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [savingProfile, setSavingProfile] = useState(false);
  const [savingPassword, setSavingPassword] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    async function load() {
      if (!isBackendConfigured()) {
        if (active) setLoading(false);
        return;
      }
      try {
        const backend = getBackendClient();
        const { data } = await backend.auth.getSession();
        if (!data?.session?.user) {
          router.replace("/auth?mode=signin");
          return;
        }
        if (active) {
          setEmail(data.session.user.email ?? "");
          setName(data.session.user.name ?? "");
        }
      } finally {
        if (active) setLoading(false);
      }
    }
    load();
    return () => {
      active = false;
    };
  }, [router]);

  async function handleUpdateProfile(e: React.FormEvent) {
    e.preventDefault();
    setStatusMessage(null);
    setErrorMessage(null);
    if (!isBackendConfigured()) {
      setErrorMessage("Amplify backend is not connected in this environment.");
      return;
    }
    setSavingProfile(true);
    try {
      const backend = getBackendClient();
      const { error } = await backend.auth.updateUser({ name: name.trim() });
      if (error) {
        setErrorMessage(formatAuthError(error));
        return;
      }
      setStatusMessage("Profile name updated.");
    } finally {
      setSavingProfile(false);
    }
  }

  async function handleChangePassword(e: React.FormEvent) {
    e.preventDefault();
    setStatusMessage(null);
    setErrorMessage(null);
    if (!isBackendConfigured()) {
      setErrorMessage("Amplify backend is not connected in this environment.");
      return;
    }
    setSavingPassword(true);
    try {
      const backend = getBackendClient();
      const { error } = await backend.auth.changePassword({
        currentPassword,
        newPassword,
      });
      if (error) {
        setErrorMessage(formatAuthError(error));
        return;
      }
      setCurrentPassword("");
      setNewPassword("");
      setStatusMessage("Password changed successfully.");
    } finally {
      setSavingPassword(false);
    }
  }

  return (
    <div className="min-h-screen flex flex-col bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      <header className="border-b border-[var(--border-subtle)] bg-[var(--bg-surface)]">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <Link
              href="/dashboard"
              className="p-1.5 border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
            </Link>
            <FormFactorLogo size={22} />
            <span className="text-[var(--border-strong)]">/</span>
            <span className="text-xs font-tech tracking-wider text-[var(--text-secondary)]">
              ACCOUNT SETTINGS
            </span>
          </div>
          <ThemeToggle />
        </div>
      </header>

      <main className="flex-1 max-w-3xl w-full mx-auto px-4 sm:px-6 py-8 space-y-6">
        <div className="pb-4 border-b border-[var(--border-subtle)]">
          <h1 className="font-heading text-2xl font-bold tracking-tight">
            Account &amp; Security Settings
          </h1>
          <p className="text-xs text-[var(--text-muted)] mt-1">
            Manage your engineer profile, credentials, and workspace appearance.
          </p>
        </div>

        {errorMessage && (
          <div className="p-3 border border-[var(--status-failed-fg)] bg-[var(--status-failed-bg)] text-xs flex items-start gap-2">
            <AlertCircle className="w-4 h-4 text-[var(--status-failed-fg)] shrink-0 mt-0.5" />
            <span>{errorMessage}</span>
          </div>
        )}

        {statusMessage && (
          <div className="p-3 border border-[var(--status-passed-fg)] bg-[var(--status-passed-bg)] text-xs flex items-start gap-2">
            <CheckCircle2 className="w-4 h-4 text-[var(--status-passed-fg)] shrink-0 mt-0.5" />
            <span>{statusMessage}</span>
          </div>
        )}

        {loading ? (
          <div className="py-12 flex items-center justify-center gap-2 text-xs font-tech text-[var(--text-muted)]">
            <Loader2 className="w-4 h-4 animate-spin" />
            <span>Loading account…</span>
          </div>
        ) : (
          <div className="space-y-6">
            {/* Profile Form */}
            <form
              onSubmit={handleUpdateProfile}
              className="border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 space-y-4"
            >
              <div className="flex items-center gap-2 text-xs font-tech font-semibold text-[#FF7139]">
                <User className="w-4 h-4" />
                <span>PROFILE INFORMATION</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1">
                  <label className="block text-xs font-tech text-[var(--text-secondary)]">
                    EMAIL ADDRESS
                  </label>
                  <input
                    type="email"
                    disabled
                    value={email}
                    className="w-full px-3 py-2 text-sm font-tech border border-[var(--border-subtle)] bg-[var(--bg-canvas)] opacity-65"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block text-xs font-tech text-[var(--text-secondary)]">
                    DISPLAY NAME
                  </label>
                  <input
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-[var(--border-subtle)] bg-[var(--bg-canvas)] focus:border-[#FF7139] focus:outline-none"
                  />
                </div>
              </div>
              <button
                type="submit"
                disabled={savingProfile}
                className="px-4 py-2 text-xs font-semibold bg-[#FF7139] text-[#171A1F] hover:bg-[#E85E27] disabled:opacity-50 cursor-pointer"
              >
                {savingProfile ? "Saving…" : "Save profile"}
              </button>
            </form>

            {/* Security / Password Form */}
            <form
              onSubmit={handleChangePassword}
              className="border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 space-y-4"
            >
              <div className="flex items-center gap-2 text-xs font-tech font-semibold text-[#FF7139]">
                <Shield className="w-4 h-4" />
                <span>PASSWORD &amp; ACCESS SECURITY</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1">
                  <label className="block text-xs font-tech text-[var(--text-secondary)]">
                    CURRENT PASSWORD
                  </label>
                  <input
                    type="password"
                    required
                    value={currentPassword}
                    onChange={(e) => setCurrentPassword(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-[var(--border-subtle)] bg-[var(--bg-canvas)] focus:border-[#FF7139] focus:outline-none"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block text-xs font-tech text-[var(--text-secondary)]">
                    NEW PASSWORD (MIN 8 CHARS)
                  </label>
                  <input
                    type="password"
                    required
                    minLength={8}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-[var(--border-subtle)] bg-[var(--bg-canvas)] focus:border-[#FF7139] focus:outline-none"
                  />
                </div>
              </div>
              <button
                type="submit"
                disabled={savingPassword}
                className="px-4 py-2 text-xs font-semibold border border-[var(--border-strong)] bg-[var(--bg-canvas)] hover:border-[#FF7139] hover:text-[#FF7139] disabled:opacity-50 cursor-pointer"
              >
                {savingPassword ? "Updating…" : "Update password"}
              </button>
            </form>
          </div>
        )}
      </main>
    </div>
  );
}
