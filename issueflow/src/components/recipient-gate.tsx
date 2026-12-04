"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button, Field, Input } from "@/components/ui";
import { send } from "@/lib/ui";

/**
 * Shown instead of a share link's content when the link is restricted to
 * named recipients and this visitor hasn't verified an email yet.
 */
export function RecipientGate({ token }: { token: string }) {
  const router = useRouter();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <main className="mx-auto flex min-h-screen max-w-sm flex-col justify-center bg-canvas px-4 py-8">
      <section className="rounded-2xl border border-line bg-panel p-6 shadow-card">
        <p className="text-xs uppercase tracking-[0.14em] text-faint">IssueFlow</p>
        <h1 className="mt-2 text-lg font-semibold">This link is restricted</h1>
        <p className="mt-1 text-sm text-muted">Enter the email address this was shared with.</p>
        <form
          className="mt-4 space-y-3"
          onSubmit={async (event) => {
            event.preventDefault();
            const email = new FormData(event.currentTarget).get("email");
            if (typeof email !== "string") return;
            setBusy(true);
            setError("");
            try {
              await send(`/api/share/${token}/verify`, { method: "POST", body: JSON.stringify({ email }) });
              router.refresh();
            } catch (reason) {
              setError(reason instanceof Error ? reason.message : "Could not verify that email");
            } finally {
              setBusy(false);
            }
          }}
        >
          <Field label="Email"><Input name="email" type="email" required autoFocus /></Field>
          {error ? <p className="text-sm text-danger">{error}</p> : null}
          <Button type="submit" className="w-full" disabled={busy}>{busy ? "Checking" : "Continue"}</Button>
        </form>
      </section>
    </main>
  );
}
