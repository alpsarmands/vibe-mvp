import type { ComponentProps } from "react";
import { cn } from "@/lib/cn";

const FIELD =
  "w-full rounded-xl border border-input bg-background px-4 text-base text-foreground " +
  "placeholder:text-muted-foreground disabled:opacity-50";

export function Label({ className, ...props }: ComponentProps<"label">) {
  return <label className={cn("mb-1.5 block text-sm font-medium text-foreground", className)} {...props} />;
}

export function Input({ className, ...props }: ComponentProps<"input">) {
  return <input className={cn(FIELD, "h-12", className)} {...props} />;
}

export function Textarea({ className, ...props }: ComponentProps<"textarea">) {
  return <textarea className={cn(FIELD, "min-h-24 resize-none py-3", className)} {...props} />;
}

export function Hint({ children, className }: { children: React.ReactNode; className?: string }) {
  return <p className={cn("mt-1.5 text-sm text-muted-foreground", className)}>{children}</p>;
}

/** Switch built on a real checkbox, so it works with the keyboard and screen readers. */
export function Toggle({
  checked,
  onChange,
  label,
  description,
  id,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  description?: string;
  id: string;
}) {
  return (
    <div className="flex items-start gap-3">
      <input
        id={id}
        type="checkbox"
        role="switch"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="peer sr-only"
      />
      <label
        htmlFor={id}
        className={cn(
          "relative mt-0.5 h-7 w-12 shrink-0 cursor-pointer rounded-full border transition-colors",
          "peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-ring",
          checked ? "border-primary bg-primary" : "border-input bg-muted",
        )}
      >
        <span className="sr-only">{label}</span>
        <span
          aria-hidden
          className={cn(
            "absolute top-0.5 h-5.5 w-5.5 rounded-full bg-white shadow transition-all",
            checked ? "left-5.5" : "left-0.5 bg-zinc-500",
          )}
        />
      </label>
      <div>
        <p className="text-base font-medium">{label}</p>
        {description ? <p className="text-sm text-muted-foreground">{description}</p> : null}
      </div>
    </div>
  );
}
