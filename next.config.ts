import type { NextConfig } from "next";

const backendOrigin = process.env.AMPLIFY_BACKEND_URL
  ? new URL(process.env.AMPLIFY_BACKEND_URL).origin
  : "";

const connectSrc = [
  "'self'",
  backendOrigin,
  "https://*.amazonaws.com",
  "https://*.amplifyapp.com",
  "http://localhost:*",
]
  .filter(Boolean)
  .join(" ");

const nextConfig: NextConfig = {
  // Inline Amplify Gen 3 backend URL & publishable key into browser bundle
  // (both are safe public client configuration; never inline secrets or service_role keys).
  env: {
    AMPLIFY_BACKEND_URL: process.env.AMPLIFY_BACKEND_URL ?? "",
    AMPLIFY_BACKEND_PUBLISHABLE_KEY:
      process.env.AMPLIFY_BACKEND_PUBLISHABLE_KEY ?? "",
  },
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: [
          { key: "X-Frame-Options", value: "DENY" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          {
            key: "Strict-Transport-Security",
            value: "max-age=63072000; includeSubDomains; preload",
          },
          {
            key: "Content-Security-Policy",
            value: [
              "default-src 'self'",
              "script-src 'self' 'unsafe-inline' 'unsafe-eval'",
              "style-src 'self' 'unsafe-inline'",
              "img-src 'self' data: blob: https://*.amazonaws.com",
              "font-src 'self' data:",
              `connect-src ${connectSrc}`,
              "worker-src 'self' blob:",
              "frame-ancestors 'none'",
            ].join("; "),
          },
        ],
      },
    ];
  },
};

export default nextConfig;
