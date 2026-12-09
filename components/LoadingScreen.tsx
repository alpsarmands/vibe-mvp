import { CenterMessage } from "./ui/feedback";

export function LoadingScreen({ label = "Loading..." }: { label?: string }) {
  return (
    <div className="flex min-h-dvh flex-1 flex-col">
      <CenterMessage title={label} loading />
    </div>
  );
}
