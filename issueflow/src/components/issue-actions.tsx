"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { ISSUE_STATUSES, PRIORITIES, PRIORITY_LABEL, STATUS_LABEL } from "@/lib/constants";
import { Eye, Lock } from "lucide-react";
import { Badge, Button, Field, Input, Select, Textarea } from "@/components/ui";
import { dateTimeInputValue, localDateTime } from "@/lib/timezone";
import { send } from "@/lib/ui";

type Person = { id: string; name: string };
type BranchOption = { id: string; code: string; name: string };

export function IssueActions({
  issue,
  people,
  canEdit,
  canStatus,
  canAssign,
  canEscalate,
  canDelete,
  canComment,
  canUpload,
  actorId,
  canDeleteAny,
  canDeleteFiles,
  branches,
  timeZone,
}: {
  issue: {
    id: string;
    title: string;
    description: string;
    status: string;
    priority: string;
    dueDate: string | null;
    reportedAt: string;
    branch: BranchOption | null;
    archivedAt: string | null;
    updatedAt: string;
    assignee: Person | null;
    comments: { id: string; body: string; authorName: string; authorId: string | null; createdAt: string; customer: boolean; internal: boolean }[];
    attachments: { id: string; fileName: string; sizeBytes: number; mimeType: string; uploadedByName: string; uploadedById: string | null; createdAt: string; shareable: boolean }[];
  };
  people: Person[];
  canEdit: boolean;
  canStatus: boolean;
  canAssign: boolean;
  canEscalate: boolean;
  canDelete: boolean;
  canComment: boolean;
  canUpload: boolean;
  actorId: string;
  canDeleteAny: boolean;
  canDeleteFiles: boolean;
  /** Active branches of the issue's company. */
  branches: BranchOption[];
  /** Organisation timezone: reported date and comment times are shown in it. */
  timeZone: string;
}) {
  const reportedInput = dateTimeInputValue(issue.reportedAt, timeZone);
  // An archived branch is still shown for the issue that uses it.
  const branchOptions = issue.branch && !branches.some((branch) => branch.id === issue.branch?.id) ? [issue.branch, ...branches] : branches;
  const router = useRouter();
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [shared, setShared] = useState(false);

  async function run(work: () => Promise<void>, success: string) {
    setError("");
    setMessage("");
    try {
      await work();
      setMessage(success);
      router.refresh();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Request failed");
    }
  }

  return (
    <div className="space-y-4">
      {error ? <p className="text-sm text-danger">{error}</p> : null}
      {message ? <p className="text-sm text-ok">{message}</p> : null}
      <form className="grid gap-3 rounded-xl border border-line bg-panel p-4 shadow-card md:grid-cols-2" onSubmit={(event) => {
        event.preventDefault();
        const data: Record<string, unknown> = Object.fromEntries(new FormData(event.currentTarget).entries());
        if ("branchId" in data) data.branchId = data.branchId || null;
        // Send the reported date only when it was changed: the input drops seconds.
        if (data.reportedAt === reportedInput || !data.reportedAt) delete data.reportedAt;
        void run(() => send(`/api/v1/issues/${issue.id}`, { method: "PATCH", body: JSON.stringify({ ...data, dueDate: data.dueDate || null, updatedAt: issue.updatedAt }) }), "Issue saved.");
      }}>
        <div className="md:col-span-2"><Field label="Title"><Input name="title" defaultValue={issue.title} disabled={!canEdit} required /></Field></div>
        <Field label="Status">
          <Select name="status" defaultValue={issue.status} disabled={!canStatus}>{ISSUE_STATUSES.map((status) => <option key={status} value={status}>{STATUS_LABEL[status]}</option>)}</Select>
        </Field>
        <Field label="Priority">
          <Select name="priority" defaultValue={issue.priority} disabled={!canStatus}>{PRIORITIES.map((priority) => <option key={priority} value={priority}>{PRIORITY_LABEL[priority]}</option>)}</Select>
        </Field>
        <Field label="Branch">
          <Select name="branchId" defaultValue={issue.branch?.id || ""} disabled={!canEdit}>
            <option value="">No branch</option>
            {branchOptions.map((branch) => <option key={branch.id} value={branch.id}>{branch.code}{branch.name !== branch.code ? ` · ${branch.name}` : ""}</option>)}
          </Select>
        </Field>
        <Field label={`Reported on (${timeZone})`}><Input name="reportedAt" type="datetime-local" defaultValue={reportedInput} disabled={!canEdit} required /></Field>
        <Field label="Due date"><Input name="dueDate" type="date" defaultValue={issue.dueDate || ""} disabled={!canEdit} /></Field>
        <div className="flex items-end gap-2">
          {canEdit || canStatus ? <Button type="submit">Save changes</Button> : null}
          {canDelete ? (
            <Button type="button" variant="danger" onClick={() => {
              if (!window.confirm("Delete this issue and its comments, files, and history? This cannot be undone. The issue ID is not reused.")) return;
              void run(async () => {
                await send(`/api/v1/issues/${issue.id}`, { method: "DELETE" });
                router.push("/issues");
              }, "Issue deleted.");
            }}>Delete issue</Button>
          ) : null}
        </div>
      </form>

      {canAssign ? (
        <form className="flex flex-wrap items-end gap-2 rounded-xl border border-line bg-panel p-4 shadow-card" onSubmit={(event) => {
          event.preventDefault();
          const data = Object.fromEntries(new FormData(event.currentTarget).entries());
          void run(() => send(`/api/v1/issues/${issue.id}/assign`, { method: "POST", body: JSON.stringify({ assigneeId: data.assigneeId || null }) }), "Assignment saved.");
        }}>
          <Field label="Assignee">
            <Select name="assigneeId" defaultValue={issue.assignee?.id || ""}>
              <option value="">Unassigned</option>
              {people.map((person) => <option key={person.id} value={person.id}>{person.name}</option>)}
            </Select>
          </Field>
          <Button type="submit">Assign</Button>
        </form>
      ) : null}

      {canEscalate ? (
        <form className="grid gap-3 rounded-xl border border-line bg-panel p-4 shadow-card md:grid-cols-[1fr_2fr_auto]" onSubmit={(event) => {
          event.preventDefault();
          const data = Object.fromEntries(new FormData(event.currentTarget).entries());
          void run(() => send(`/api/v1/issues/${issue.id}/escalate`, { method: "POST", body: JSON.stringify(data) }), "Issue escalated.");
        }}>
          <Field label="Escalate to">
            <Select name="toUserId" required defaultValue="">{people.map((person) => <option key={person.id} value={person.id}>{person.name}</option>)}</Select>
          </Field>
          <Field label="Reason"><Input name="reason" required /></Field>
          <Button type="submit">Escalate</Button>
        </form>
      ) : null}

      <section className="rounded-xl border border-line bg-panel p-4 shadow-card">
        <h3 className="text-sm font-medium">Comments</h3>
        <div className="mt-3 space-y-3">
          {issue.comments.length === 0 ? <p className="text-sm text-faint">No comments yet.</p> : null}
          {issue.comments.map((comment) => (
            <article key={comment.id} className="border-t border-line pt-3">
              <div className="flex items-center justify-between gap-3 text-xs text-faint">
                <span className="flex flex-wrap items-center gap-2">
                  <span>{comment.authorName} · {localDateTime(comment.createdAt, timeZone)}</span>
                  {comment.customer ? (
                    <Badge tone="medium">From customer</Badge>
                  ) : comment.internal ? (
                    <Badge tone="neutral"><Lock size={11} className="mr-1" /> Staff only</Badge>
                  ) : (
                    <Badge tone="ok"><Eye size={11} className="mr-1" /> Shared with customer</Badge>
                  )}
                </span>
                {comment.authorId === actorId || canDeleteAny ? <button className="text-danger" onClick={() => void run(() => send(`/api/v1/comments/${comment.id}`, { method: "DELETE" }), "Comment deleted.")}>Delete</button> : null}
              </div>
              <p className="mt-1 whitespace-pre-wrap text-sm">{comment.body}</p>
            </article>
          ))}
        </div>
        {canComment && !issue.archivedAt ? (
          <form className="mt-4 space-y-2" onSubmit={(event) => {
            event.preventDefault();
            const form = event.currentTarget;
            const data = new FormData(form);
            void run(async () => {
              await send(`/api/v1/issues/${issue.id}/comments`, {
                method: "POST",
                body: JSON.stringify({ body: data.get("body"), internal: !shared }),
              });
              form.reset();
              setShared(false);
            }, shared ? "Reply sent to the customer." : "Comment added.");
          }}>
            <Textarea name="body" required placeholder={shared ? "Write a reply the customer will see" : "Write a staff-only comment"} />
            <label className="flex items-start gap-2 text-sm text-muted">
              <input
                type="checkbox"
                name="shared"
                checked={shared}
                onChange={(event) => setShared(event.target.checked)}
                className="mt-0.5 h-4 w-4 accent-accent"
              />
              <span>
                Share this reply with the customer
                <span className="block text-xs text-faint">
                  {shared
                    ? "Anyone holding a share link for this company will see it."
                    : "Leave unchecked to keep it staff-only."}
                </span>
              </span>
            </label>
            <Button type="submit">{shared ? "Send reply to customer" : "Add comment"}</Button>
          </form>
        ) : null}
      </section>

      <section className="rounded-xl border border-line bg-panel p-4 shadow-card">
        <h3 className="text-sm font-medium">Attachments</h3>
        <ul className="mt-3 space-y-2 text-sm">
          {issue.attachments.length === 0 ? <li className="text-faint">No attachments.</li> : null}
          {issue.attachments.map((file) => (
            <li key={file.id} className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-2">
              <a className="text-accent-2" href={`/api/v1/attachments/${file.id}`}>{file.fileName}</a>
              <span className="flex items-center gap-3 text-xs text-faint">
                <span>{file.uploadedByName} · {Math.ceil(file.sizeBytes / 1024)} KB{file.shareable ? " · visible to customer" : ""}</span>
                {canDeleteFiles || file.uploadedById === actorId ? (
                  <button className="text-danger" onClick={() => {
                    if (!window.confirm(`Delete ${file.fileName}?`)) return;
                    void run(() => send(`/api/v1/attachments/${file.id}`, { method: "DELETE" }), "File deleted.");
                  }}>Delete</button>
                ) : null}
              </span>
            </li>
          ))}
        </ul>
        {canUpload && !issue.archivedAt ? (
          <form className="mt-4 flex items-center gap-2" onSubmit={(event) => {
            event.preventDefault();
            const form = event.currentTarget;
            const data = new FormData(form);
            void run(async () => {
              await send(`/api/v1/issues/${issue.id}/attachments`, { method: "POST", body: data });
              form.reset();
            }, "File uploaded.");
          }}>
            <Input name="file" type="file" required />
            <label className="flex shrink-0 items-center gap-2 text-xs text-muted">
              <input type="checkbox" name="shareable" value="true" className="h-4 w-4 accent-accent" />
              Share with customer
            </label>
            <Button type="submit">Upload</Button>
          </form>
        ) : null}
      </section>
    </div>
  );
}
