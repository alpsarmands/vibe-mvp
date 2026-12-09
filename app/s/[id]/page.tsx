import { Suspense } from "react";
import { LoadingScreen } from "@/components/LoadingScreen";
import { ParticipantScreen } from "@/components/ParticipantScreen";

export const metadata = { title: "Brainstorm | Brainstorm Live" };

// In Next 16 `params` is a promise and request-time data, so it is read inside Suspense.
async function SessionRoute({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <ParticipantScreen sessionId={id} />;
}

export default function SessionPage(props: { params: Promise<{ id: string }> }) {
  return (
    <Suspense fallback={<LoadingScreen />}>
      <SessionRoute params={props.params} />
    </Suspense>
  );
}
