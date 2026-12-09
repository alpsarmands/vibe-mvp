import type { NextConfig } from "next";

// B9: basic security headers on every route (spec section 7).
const securityHeaders = [
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
];

const nextConfig: NextConfig = {
  // Always defined at build time, so "0" is inlined and the bundler can drop lib/api.mock.ts from real builds.
  env: { NEXT_PUBLIC_API_MOCK: process.env.NEXT_PUBLIC_API_MOCK === "1" ? "1" : "0" },
  // Dev only: lets a second browser identity (127.0.0.1 next to localhost) load the dev scripts, so one person can test host + 2 participants.
  allowedDevOrigins: ["127.0.0.1"],
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": { loaders: ["@tailwindcss/turbopack"], as: "*.css" },
    },
  },
  async headers() {
    return [{ source: "/(.*)", headers: securityHeaders }];
  },
};

export default nextConfig;
