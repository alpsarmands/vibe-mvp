// Picks the backend once, at build time: NEXT_PUBLIC_API_MOCK=1 gives the in-memory mock.
// The `typeof real` annotation makes the build fail if the mock ever drifts from lib/api.ts.
import * as real from "./api";
import type * as mockModule from "./api.mock";

export const isMock = process.env.NEXT_PUBLIC_API_MOCK === "1";

// A plain require inside the build-time flag lets the bundler drop the mock (and its demo codes)
// from production builds. A static `import` of the mock would always ship it.
export const api: typeof real =
  process.env.NEXT_PUBLIC_API_MOCK === "1" ? (require("./api.mock") as typeof mockModule) : real;
