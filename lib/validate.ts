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

/** Only same-site paths: stops /login?next=https://evil.example from redirecting away. */
export function safeNext(raw: string | null | undefined): string {
  if (!raw || !raw.startsWith("/") || raw.startsWith("//") || raw.startsWith("/\\")) return "/";
  return raw;
}

export const LIMITS = {
  title: 80,
  prompt: 200,
  secondsMin: 30,
  secondsMax: 1800,
  votesMin: 1,
  votesMax: 10,
} as const;
