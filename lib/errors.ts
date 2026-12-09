import type {
  ApiErrorCode,
  JoinErrorCode,
  RpcErrorCode,
} from "./types";
import { RPC_ERROR_CODES } from "./types";

/** Error thrown by every function in lib/api.ts and lib/api.mock.ts. */
export class ApiError extends Error {
  readonly code: ApiErrorCode;

  constructor(code: ApiErrorCode) {
    super(code);
    this.name = "ApiError";
    this.code = code;
  }
}

// Friendly text for every code (spec section 5: "mapped to friendly text in lib/errors.ts").
const MESSAGES: Record<ApiErrorCode, string> = {
  not_member: "You are not part of this session. Join it with the code first.",
  not_host: "Only the host can do that.",
  wrong_phase: "That is not possible in this step of the session.",
  session_ended: "This session has ended.",
  invalid_input: "That input is not valid. Check the text and try again.",
  rate_limited: "Too many tries in a short time. Wait a moment and try again.",
  vote_limit: "You have used all your votes. Take one back to vote somewhere else.",
  not_found: "That item no longer exists.",
  invalid_credentials: "Wrong email or password.",
  user_exists: "An account with this email already exists. Sign in instead.",
  weak_password: "Choose a password with at least 8 characters.",
  invalid_email: "That email address does not look right.",
  email_not_confirmed: "Confirm your email first, then sign in.",
  confirm_email: "Check your inbox to confirm your email, then sign in.",
  auth_rate_limited: "Too many sign-in attempts. Wait a minute and try again.",
  network: "Cannot reach the server. Check your connection and try again.",
  unknown: "Something went wrong. Try again.",
};

const JOIN_MESSAGES: Record<JoinErrorCode, string> = {
  invalid_code: "No session has that code. Check it and try again.",
  session_closed: "This session is already closed.",
  username_taken: "Someone already uses that name in this session. Pick another.",
  invalid_username:
    "Use 2 to 24 letters, numbers, spaces, dots, dashes or underscores.",
  rate_limited: "Too many tries. Wait a minute and try again.",
};

export function joinErrorMessage(code: JoinErrorCode): string {
  return JOIN_MESSAGES[code];
}

/** Friendly text for anything that was thrown. Never shows raw server text. */
export function friendlyError(error: unknown): string {
  if (error instanceof ApiError) return MESSAGES[error.code];
  return MESSAGES.unknown;
}

export function errorCode(error: unknown): ApiErrorCode {
  return error instanceof ApiError ? error.code : "unknown";
}

const RPC_CODE_SET: ReadonlySet<string> = new Set(RPC_ERROR_CODES);

/** Turns a Postgres exception message (`raise exception '<code>'`) into an ApiError. */
export function fromRpcMessage(message: string | undefined | null): ApiError {
  const text = (message ?? "").trim();
  if (RPC_CODE_SET.has(text)) return new ApiError(text as RpcErrorCode);
  if (/failed to fetch|network|load failed|fetch failed/i.test(text)) {
    return new ApiError("network");
  }
  return new ApiError("unknown");
}

export function toApiError(error: unknown): ApiError {
  return error instanceof ApiError ? error : new ApiError("unknown");
}
