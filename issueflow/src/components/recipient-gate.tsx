"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button, Field, Input } from "@/components/ui";
import { send } from "@/lib/ui";

/**
 * Shown instead of a share link's content when the link needs an email, an
 * access code, or both, and this visitor has not passed that gate yet.
 */
export function RecipientGate({ token, needsEmail, needsCode }: { token: string; needsEmail: boolean; needsCode: boolean }) {
  const router = useRouter();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const what = needsEmail && needsCode ? "your email address and the access code" : needsCode ? "the access code" : "the email address this was shared with";
  return (
    <main className="mx-auto flex min-h-screen max-w-sm flex-col justify-center bg-canvas px-4 py-8">
      <section className="rounded-2xl border border-line bg-panel p-6 shadow-card">
        <p className="text-xs uppercase tracking-[0.14em] text-faint">IssueFlow</p>
        <h1 className="mt-2 text-lg font-semibold">This link is restricted</h1>
        <p className="mt-1 text-sm text-muted">Enter {what}.</p>
        <form
          className="mt-4 space-y-3"
          onSubmit={async (event) => {
            event.preventDefault();
            const form = new FormData(event.currentTarget);
            const email = form.get("email");
            const code = form.get("code");
            setBusy(true);
            setError("");
            try {
              await send(`/api/share/${token}/verify`, {
                method: "POST",
                body: JSON.stringify({ email: typeof email === "string" && email ? email : undefined, code: typeof code === "string" && code ? code : undefined }),
              });
              router.refresh();
            } catch (reason) {
              setError(reason instanceof Error ? reason.message : "Could not verify those details");
            } finally {
              setBusy(false);
            }
          }}
        >
          {needsEmail ? <Field label="Email"><Input name="email" type="email" required autoFocus /></Field> : null}
          {needsCode ? <Field label="Access code"><Input name="code" required autoComplete="off" autoFocus={!needsEmail} className="font-mono uppercase" /></Field> : null}
          {error ? <p className="text-sm text-danger">{error}</p> : null}
          <Button type="submit" className="w-full" disabled={busy}>{busy ? "Checking" : "Continue"}</Button>
        </form>
      </section>
    </main>
  );
}
