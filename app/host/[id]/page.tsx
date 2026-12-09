import { Suspense } from "react";
import { HostScreen } from "@/components/HostScreen";
import { LoadingScreen } from "@/components/LoadingScreen";

export const metadata = { title: "Host | Brainstorm Live" };

// In Next 16 `params` is a promise and request-time data, so it is read inside Suspense.
async function HostRoute({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <HostScreen sessionId={id} />;
}

export default function HostPage(props: { params: Promise<{ id: string }> }) {
  return (
    <Suspense fallback={<LoadingScreen label="Opening your session..." />}>
      <HostRoute params={props.params} />
    </Suspense>
  );
}
