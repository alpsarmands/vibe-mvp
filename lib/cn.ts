// Joins class names, skipping falsy values. Stands in for clsx so we add no dependency.
export function cn(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(" ");
}
