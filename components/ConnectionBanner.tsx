import type { ApiError } from "@/lib/errors";
import type { ChannelStatus } from "@/lib/types";

/** Thin bar shown only when something is off: the live channel dropped or the last refresh failed. */
export function ConnectionBanner({ status, error }: { status: ChannelStatus; error: ApiError | null }) {
  if (status !== "offline" && !error) return null;
  return (
    <div role="status" className="bg-amber-100 px-4 py-2 text-center text-sm font-medium text-amber-950">
      Connection is unstable. Reconnecting, nothing is lost.
    </div>
  );
}
