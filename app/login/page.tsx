import { Suspense } from "react";
import { LoginForm } from "@/components/LoginForm";
import { LoadingScreen } from "@/components/LoadingScreen";

export const metadata = { title: "Sign in | Brainstorm Live" };

export default function LoginPage() {
  // LoginForm reads ?next=, which is request-time data, so it sits behind Suspense.
  return (
    <Suspense fallback={<LoadingScreen />}>
      <LoginForm />
    </Suspense>
  );
}
