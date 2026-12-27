"use client";

import React, { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { AlertCircle, CheckCircle2, Loader2 } from "lucide-react";
import { FormFactorLogo } from "@/components/brand/FormFactorLogo";
import { ThemeToggle } from "@/components/theme/ThemeToggle";
import {
  formatAuthError,
  getBackendClient,
  isBackendConfigured,
} from "@/lib/amplify-client";

type AuthMode = "signin" | "signup" | "reset";

function AuthFormInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const initialMode =
    searchParams.get("mode") === "signup"
      ? "signup"
      : searchParams.get("mode") === "reset"
        ? "reset"
        : "signin";

  const [mode, setMode] = useState<AuthMode>(initialMode);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [checkingSession, setCheckingSession] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [infoMessage, setInfoMessage] = useState<string | null>(null);

  const configured = isBackendConfigured();

  useEffect(() => {
    let active = true;
    async function check() {
      if (!configured) {
        if (active) setCheckingSession(false);
        return;
      }
      try {
        const backend = getBackendClient();
        const { data } = await backend.auth.getSession();
        if (active && data?.session?.user) {
          router.replace("/dashboard");
          return;
        }
      } catch {
        // Ignore initial check failure; surface clearly on submit.
      } finally {
        if (active) setCheckingSession(false);
      }
    }
    check();
    return () => {
      active = false;
    };
  }, [configured, router]);

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    setErrorMessage(null);
    setInfoMessage(null);

    if (!configured) {
      setErrorMessage(
        "Amplify Gen 3 backend is not connected to this environment yet. Run `aws amplifygen3 local run` or deploy to Amplify."
      );
      return;
    }

    setSubmitting(true);
    try {
      const backend = getBackendClient();

      if (mode === "signin") {
        const { error } = await backend.auth.signIn.email({
          email: email.trim(),
          password,
        });
        if (error) {
          setErrorMessage(formatAuthError(error));
          return;
        }
        router.push("/dashboard");
        return;
      }

      if (mode === "signup") {
        const { data, error } = await backend.auth.signUp.email({
          email: email.trim(),
          password,
          name: name.trim() || email.split("@")[0],
          callbackURL: `${window.location.origin}/dashboard`,
        });
        if (error) {
          setErrorMessage(formatAuthError(error));
          return;
        }
        if (data?.session) {
          router.push("/dashboard");
        } else {
          setInfoMessage(
            "Account created. Check your inbox for the verification link before signing in."
          );
          setMode("signin");
        }
        return;
      }

      const { error } = await backend.auth.requestPasswordReset({
        email: email.trim(),
        redirectTo: `${window.location.origin}/auth?mode=signin`,
      });
      if (error) {
        setErrorMessage(formatAuthError(error));
        return;
      }
      setInfoMessage(
        "If an account exists for that email, a password reset link has been sent."
      );
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Unexpected authentication error."
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-screen flex flex-col bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      <header className="border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between">
          <Link href="/">
            <FormFactorLogo size={24} />
          </Link>
          <ThemeToggle />
        </div>
      </header>

      <main className="flex-1 flex items-center justify-center p-4 sm:p-6">
        <div className="w-full max-w-md border border-[var(--border-subtle)] bg-[var(--bg-surface)]">
          {/* Mode Tabs */}
          <div className="grid grid-cols-2 border-b border-[var(--border-subtle)] text-xs font-tech">
            <button
              type="button"
              onClick={() => {
                setMode("signin");
                setErrorMessage(null);
                setInfoMessage(null);
              }}
              className={`py-3 font-semibold transition-colors cursor-pointer ${
                mode === "signin"
                  ? "bg-[var(--bg-canvas)] text-[var(--text-primary)] border-b-2 border-b-[#FF7139]"
                  : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              }`}
            >
              SIGN IN
            </button>
            <button
              type="button"
              onClick={() => {
                setMode("signup");
                setErrorMessage(null);
                setInfoMessage(null);
              }}
              className={`py-3 font-semibold border-l border-[var(--border-subtle)] transition-colors cursor-pointer ${
                mode === "signup"
                  ? "bg-[var(--bg-canvas)] text-[var(--text-primary)] border-b-2 border-b-[#FF7139]"
                  : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              }`}
            >
              CREATE ACCOUNT
            </button>
          </div>

          <div className="p-6 space-y-5">
            <div>
              <h1 className="font-heading text-xl font-bold tracking-tight">
                {mode === "signin" && "Sign in to FormFactor"}
                {mode === "signup" && "Create your engineering workspace"}
                {mode === "reset" && "Reset your password"}
              </h1>
              <p className="text-xs text-[var(--text-muted)] mt-1">
                {mode === "signin" && "Access your private projects, CAD versions, and exports."}
                {mode === "signup" && "Projects are private by default and protected by row-level security."}
                {mode === "reset" && "Enter your email to request a password recovery link."}
              </p>
            </div>

            {!configured && (
              <div className="p-3 border border-[var(--status-warning-fg)] bg-[var(--status-warning-bg)] text-xs text-[var(--text-primary)]">
                Backend environment variables (`AMPLIFY_BACKEND_URL`, `AMPLIFY_BACKEND_PUBLISHABLE_KEY`)
                are not active yet. Start the local Amplify stack or deploy the backend to authenticate.
              </div>
            )}

            {errorMessage && (
              <div
                role="alert"
                className="p-3 border border-[var(--status-failed-fg)] bg-[var(--status-failed-bg)] text-xs flex items-start gap-2"
              >
                <AlertCircle className="w-4 h-4 text-[var(--status-failed-fg)] shrink-0 mt-0.5" />
                <span>{errorMessage}</span>
              </div>
            )}

            {infoMessage && (
              <div
                role="status"
                className="p-3 border border-[var(--status-passed-fg)] bg-[var(--status-passed-bg)] text-xs flex items-start gap-2"
              >
                <CheckCircle2 className="w-4 h-4 text-[var(--status-passed-fg)] shrink-0 mt-0.5" />
                <span>{infoMessage}</span>
              </div>
            )}

            {checkingSession ? (
              <div className="py-6 flex items-center justify-center gap-2 text-xs font-tech text-[var(--text-muted)]">
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Checking session…</span>
              </div>
            ) : (
              <form onSubmit={handleSubmit} className="space-y-4">
                {mode === "signup" && (
                  <div className="space-y-1.5">
                    <label htmlFor="name" className="block text-xs font-tech text-[var(--text-secondary)]">
                      FULL NAME
                    </label>
                    <input
                      id="name"
                      type="text"
                      required
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="Ada Lovelace"
                      className="w-full px-3 py-2 text-sm border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--text-primary)] focus:border-[var(--accent-primary)] focus:outline-none"
                    />
                  </div>
                )}

                <div className="space-y-1.5">
                  <label htmlFor="email" className="block text-xs font-tech text-[var(--text-secondary)]">
                    EMAIL ADDRESS
                  </label>
                  <input
                    id="email"
                    type="email"
                    required
                    autoComplete="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="engineer@company.com"
                    className="w-full px-3 py-2 text-sm border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--text-primary)] focus:border-[var(--accent-primary)] focus:outline-none"
                  />
                </div>

                {mode !== "reset" && (
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <label
                        htmlFor="password"
                        className="block text-xs font-tech text-[var(--text-secondary)]"
                      >
                        PASSWORD
                      </label>
                      {mode === "signin" && (
                        <button
                          type="button"
                          onClick={() => {
                            setMode("reset");
                            setErrorMessage(null);
                            setInfoMessage(null);
                          }}
                          className="text-xs text-[var(--text-muted)] hover:text-[var(--accent-primary)] cursor-pointer"
                        >
                          Forgot password?
                        </button>
                      )}
                    </div>
                    <input
                      id="password"
                      type="password"
                      required
                      minLength={8}
                      autoComplete={mode === "signin" ? "current-password" : "new-password"}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Minimum 8 characters"
                      className="w-full px-3 py-2 text-sm border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--text-primary)] focus:border-[var(--accent-primary)] focus:outline-none"
                    />
                  </div>
                )}

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full py-2.5 text-sm font-semibold bg-[var(--accent-primary)] text-[var(--text-on-accent)] hover:bg-[var(--accent-primary-hover)] active:bg-[var(--accent-primary-active)] disabled:opacity-50 disabled:cursor-not-allowed transition-colors flex items-center justify-center gap-2 cursor-pointer"
                >
                  {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
                  <span>
                    {mode === "signin" && (submitting ? "Signing in…" : "Sign in")}
                    {mode === "signup" && (submitting ? "Creating account…" : "Create account")}
                    {mode === "reset" && (submitting ? "Sending link…" : "Send reset link")}
                  </span>
                </button>

                {mode === "reset" && (
                  <button
                    type="button"
                    onClick={() => setMode("signin")}
                    className="w-full py-2 text-xs font-tech text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                  >
                    RETURN TO SIGN IN
                  </button>
                )}
              </form>
            )}
          </div>
        </div>
      </main>
    </div>
  );
}

export default function AuthPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen flex items-center justify-center bg-[var(--bg-canvas)] text-xs font-tech text-[var(--text-muted)]">
          Loading authentication…
        </div>
      }
    >
      <AuthFormInner />
    </Suspense>
  );
}
