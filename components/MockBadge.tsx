import { isMock } from "@/lib/backend";

/** Corner label that only shows with NEXT_PUBLIC_API_MOCK=1, so nobody mistakes the mock for the real thing. */
export function MockBadge() {
  if (!isMock) return null;
  return (
    <div className="pointer-events-none fixed right-2 bottom-2 z-[60] rounded-full bg-fuchsia-700 px-3 py-1 text-xs font-bold text-white shadow-lg">
      MOCK DATA
    </div>
  );
}
