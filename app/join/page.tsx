import { Suspense } from "react";
import { JoinForm } from "@/components/JoinForm";
import { LoadingScreen } from "@/components/LoadingScreen";

export const metadata = { title: "Join a session | Brainstorm Live" };

export default function JoinPage() {
  // JoinForm reads ?code=, which is request-time data, so it sits behind Suspense.
  return (
    <Suspense fallback={<LoadingScreen />}>
      <JoinForm />
    </Suspense>
  );
}
