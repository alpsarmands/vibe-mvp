import type { HTMLAttributes } from "react";
import { cn } from "@/lib/cn";

export function Card({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("rounded-2xl border border-border bg-card p-6 shadow-sm", className)} {...props} />;
}

export function Badge({
  className,
  tone = "neutral",
  ...props
}: HTMLAttributes<HTMLSpanElement> & { tone?: "neutral" | "dark" | "success" }) {
  const tones = {
    neutral: "bg-muted text-foreground border-border",
    dark: "bg-primary text-primary-foreground border-primary",
    success: "bg-green-100 text-green-900 border-green-300",
  };
  return (
    <span
      className={cn("inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-sm font-medium", tones[tone], className)}
      {...props}
    />
  );
}
