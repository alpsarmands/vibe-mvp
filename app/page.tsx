import Link from "next/link";
import { AuthStatus } from "@/components/AuthStatus";
import { PageShell } from "@/components/PageShell";
import { buttonClass } from "@/components/ui/button";

export default function Home() {
  return (
    <PageShell>
      <div className="flex flex-col gap-8 text-center">
        <div className="flex flex-col gap-3">
          <h1 className="text-4xl font-bold tracking-tight">Brainstorm Live</h1>
          <p className="text-lg text-muted-foreground">
            Everyone writes ideas privately. Then the team sees which ideas many people had, and votes.
          </p>
        </div>
        <div className="flex flex-col gap-3">
          <Link href="/host/new" className={buttonClass("default", "lg")}>
            Host a session
          </Link>
          <Link href="/join" className={buttonClass("outline", "lg")}>
            Join with a code
          </Link>
        </div>
        <AuthStatus />
      </div>
    </PageShell>
  );
}
