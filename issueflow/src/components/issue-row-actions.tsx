"use client";

import { Pencil, Trash2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { send } from "@/lib/ui";

/**
 * Edit and delete controls for one row of the issues table. Edit is a plain link
 * to the issue page, where the edit form lives; delete calls the API and
 * refreshes the list in place.
 */
export function IssueRowActions({
  issueId,
  issueKey,
  title,
  canDelete,
}: {
  issueId: string;
  issueKey: string;
  title: string;
  canDelete: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function remove() {
    const confirmed = window.confirm(
      `Delete ${issueKey} — ${title}?\n\nIts comments, files, and history go with it. This cannot be undone, and the issue ID is not reused.`,
    );
    if (!confirmed) return;
    setBusy(true);
    setError("");
    try {
      await send(`/api/v1/issues/${issueId}`, { method: "DELETE" });
      router.refresh();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not delete the issue");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex items-center justify-end gap-1">
      <Link
        href={`/issues/${issueId}`}
        aria-label={`Edit ${issueKey}`}
        title="Edit issue"
        className="grid h-8 w-8 place-items-center rounded-lg text-muted transition hover:bg-accent-soft hover:text-accent-2"
      >
        <Pencil size={15} />
      </Link>
      {canDelete ? (
        <button
          type="button"
          onClick={() => void remove()}
          disabled={busy}
          aria-label={`Delete ${issueKey}`}
          title="Delete issue"
          className="grid h-8 w-8 place-items-center rounded-lg text-muted transition hover:bg-danger/10 hover:text-danger disabled:cursor-not-allowed disabled:opacity-40"
        >
          <Trash2 size={15} />
        </button>
      ) : null}
      {error ? <span className="ml-1 text-xs text-danger">{error}</span> : null}
    </div>
  );
}
