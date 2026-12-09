// Client-side checks, only for friendly messages. The database enforces the same rules (spec 2.1).

export const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export const CODE_RE = /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$/;
export const USERNAME_RE = /^[A-Za-z0-9ĀČĒĢĪĶĻŅŠŪŽāčēģīķļņšūž _.-]{2,24}$/;

/** Upper case, spaces removed: what the join RPC expects. */
export function normalizeCode(raw: string): string {
  return raw.replace(/\s+/g, "").toUpperCase();
}

export const MIN_PASSWORD = 8;
export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Fixed dummy origin so safeNext also runs on the server (no location there). ".invalid" never resolves.
const NEXT_BASE = "https://app.invalid";

/**
 * Only same-site paths: stops /login?next=https://evil.example from redirecting away.
 * The value is parsed the way the browser parses it (tabs and newlines are dropped, "\" counts as "/"),
 * so "/<tab>/evil.example" is seen for what it is: another origin. We return the parsed path, not the raw text.
 */
export function safeNext(raw: string | null | undefined): string {
  if (!raw || !raw.startsWith("/") || raw.startsWith("//") || raw.startsWith("/\\")) return "/";
  let url: URL;
  try {
    url = new URL(raw, NEXT_BASE);
  } catch {
    return "/";
  }
  if (url.origin !== NEXT_BASE) return "/";
  const path = url.pathname + url.search + url.hash;
  // "/..//evil.example" keeps the base origin but its path starts with "//", which a browser reads as another site.
  if (path.startsWith("//") || path.startsWith("/\\")) return "/";
  return path;
}

export const LIMITS = {
  title: 80,
  prompt: 200,
  secondsMin: 30,
  secondsMax: 1800,
  votesMin: 1,
  votesMax: 10,
} as const;
