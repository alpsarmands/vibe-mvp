// Unit test for safeNext (review C1, decision D11). No dependency: plain node:assert.
// Run: node --experimental-strip-types tests/safe_next.test.mjs
import assert from "node:assert/strict";
import { safeNext } from "../lib/validate.ts";

// Every one of these must fall back to "/" (a redirect target on another site, or nothing).
const rejected = [
  ["tab between the slashes", "/\t/evil.example"],
  ["newline between the slashes", "/\n/evil.example"],
  ["carriage return between the slashes", "/\r/evil.example"],
  ["protocol-relative", "//evil.example"],
  ["backslash after the slash", "/\\evil.example"],
  ["backslash after a tab", "/\t\\evil.example"],
  ["absolute URL", "https://evil.example"],
  ["absolute URL, other scheme", "javascript:alert(1)"],
  ["empty string", ""],
  ["null", null],
  ["undefined", undefined],
  ["no leading slash", "host/abc"],
  ["dot segments leave a leading //", "/..//evil.example"],
  ["dot segments in the middle", "/a/..//evil.example"],
  ["encoded dot segments", "/%2e%2e//evil.example"],
];
for (const [label, raw] of rejected) {
  assert.equal(safeNext(raw), "/", `must reject: ${label} (${JSON.stringify(raw)})`);
}

// Normal same-site paths stay as they are.
const kept = [
  ["/", "/"],
  ["/host/abc", "/host/abc"],
  ["/s/abc?x=1#y", "/s/abc?x=1#y"],
  ["/join?code=ABC234", "/join?code=ABC234"],
  ["/%09/..", "/"], // an encoded tab is just a path segment, and ".." steps back out of it
  ["/%2f/evil", "/%2f/evil"], // an encoded slash stays inside the path
];
for (const [raw, want] of kept) {
  assert.equal(safeNext(raw), want, `must keep: ${JSON.stringify(raw)}`);
}

// Whatever comes back is always a single-slash path on our own site.
for (const [, raw] of [...rejected, ...kept.map(([r]) => ["", r])]) {
  const out = safeNext(raw);
  assert.ok(out.startsWith("/") && !out.startsWith("//") && !out.startsWith("/\\"), `unsafe output ${JSON.stringify(out)}`);
}

console.log(`safe_next: ${rejected.length} rejected cases and ${kept.length} kept cases passed`);
