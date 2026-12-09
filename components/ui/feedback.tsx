import Link from "next/link";
import type { ReactNode } from "react";
import { cn } from "@/lib/cn";
import { buttonClass } from "./button";

export function Spinner({ className }: { className?: string }) {
  return (
    <span
      role="status"
      aria-label="Loading"
      className={cn("inline-block size-6 animate-spin rounded-full border-2 border-border border-t-primary", className)}
    />
  );
}

export function Alert({
  children,
  tone = "error",
  className,
}: {
  children: ReactNode;
  tone?: "error" | "info";
  className?: string;
}) {
  return (
    <div
      role={tone === "error" ? "alert" : "status"}
      className={cn(
        "rounded-xl border px-4 py-3 text-base",
        tone === "error" ? "border-red-300 bg-red-50 text-red-900" : "border-border bg-muted text-foreground",
        className,
      )}
    >
      {children}
    </div>
  );
}

/** Centered message for loading, empty and error states. */
export function CenterMessage({
  title,
  children,
  loading,
  action,
  className,
}: {
  title: string;
  children?: ReactNode;
  loading?: boolean;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex flex-1 flex-col items-center justify-center gap-4 p-8 text-center", className)}>
      {loading ? <Spinner className="size-8" /> : null}
      <h2 className="text-2xl font-semibold">{title}</h2>
      {children ? <p className="max-w-md text-lg text-muted-foreground">{children}</p> : null}
      {action}
    </div>
  );
}

export function LinkButton({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link href={href} className={buttonClass("default", "md")}>
      {children}
    </Link>
  );
}
