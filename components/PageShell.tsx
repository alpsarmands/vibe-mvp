import Link from "next/link";
import type { ReactNode } from "react";

/** Plain page frame for the entry routes (/, /login, /join, /host/new): small header, centered column. */
export function PageShell({ children, width = "max-w-md" }: { children: ReactNode; width?: string }) {
  return (
    <div className="flex min-h-dvh flex-1 flex-col">
      <header className="border-b border-border px-5 py-4">
        <Link href="/" className="text-lg font-bold tracking-tight">
          Brainstorm Live
        </Link>
      </header>
      <main className={`mx-auto flex w-full flex-1 flex-col justify-center px-5 py-10 ${width}`}>{children}</main>
    </div>
  );
}
