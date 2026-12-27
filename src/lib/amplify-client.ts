"use client";

import { createClient } from "@aws-amplifygen3/backend-client-js";

// Browser singleton client for Amplify Gen 3 backend (/auth + /rest).
// Uses sessionStore: 'cookie' so Next.js Server Components & Route Handlers
// can verify the signed-in user session via createServerAuth on deployed hosts too.
let client: ReturnType<typeof createClient> | undefined;

export function isBackendConfigured(): boolean {
  return Boolean(
    process.env.AMPLIFY_BACKEND_URL &&
      process.env.AMPLIFY_BACKEND_PUBLISHABLE_KEY
  );
}

export function getBackendClient() {
  if (typeof window === "undefined") {
    throw new Error(
      "getBackendClient() must only be called in browser code. Use server helpers on the server."
    );
  }
  const url = process.env.AMPLIFY_BACKEND_URL;
  const key = process.env.AMPLIFY_BACKEND_PUBLISHABLE_KEY;
  if (!url || !key) {
    throw new Error(
      "Amplify Gen 3 backend is not configured yet (missing AMPLIFY_BACKEND_URL or AMPLIFY_BACKEND_PUBLISHABLE_KEY)."
    );
  }
  if (!client) {
    client = createClient(url, key, {
      auth: {
        sessionStore: "cookie",
      },
    });
  }
  return client;
}

export function formatAuthError(error: {
  code?: string;
  status?: number;
  message?: string;
}): string {
  if (error.status === 0) {
    return "Cannot reach the FormFactor backend right now. Please verify the service is running and try again.";
  }
  switch (error.code) {
    case "INVALID_EMAIL_OR_PASSWORD":
      return "Invalid email address or password.";
    case "USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL":
      return "An account with this email already exists. Try signing in instead.";
    case "PASSWORD_TOO_SHORT":
      return "Password is too short. Use at least 8 characters.";
    case "EMAIL_NOT_VERIFIED":
      return "Please verify your email address before signing in.";
    case "TOO_MANY_REQUESTS":
      return "Too many attempts. Please wait a moment before trying again.";
    default:
      return error.message || "Authentication failed. Please try again.";
  }
}
