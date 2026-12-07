"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button, Field, Input, Textarea } from "@/components/ui";
import { send } from "@/lib/ui";

export function ShareComposer({
  token,
  issueId,
  canComment,
  canUpload,
  askName,
}: {
  token: string;
  issueId: string;
  canComment: boolean;
  canUpload: boolean;
  askName: boolean;
}) {
  const router = useRouter();
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  return (
    <div className="space-y-4">
      {error ? <p className="text-sm text-danger">{error}</p> : null}
      {message ? <p className="text-sm text-ok">{message}</p> : null}
      {canComment ? (
        <form className="space-y-2" onSubmit={async (event) => {
          event.preventDefault();
          const form = event.currentTarget;
          const data = Object.fromEntries(new FormData(form).entries());
          setError("");
          try {
            await send(`/api/share/${token}/issues/${issueId}/comments`, { method: "POST", body: JSON.stringify(data) });
            form.reset();
            setMessage("Comment sent.");
            router.refresh();
          } catch (reason) {
            setError(reason instanceof Error ? reason.message : "Could not send the comment");
          }
        }}>
          {askName ? <Field label="Your name"><Input name="authorName" required /></Field> : null}
          <Textarea name="body" required placeholder="Comment" />
          <Button type="submit">Comment</Button>
        </form>
      ) : null}
      {canUpload ? (
        <form className="flex flex-wrap items-end gap-2" onSubmit={async (event) => {
          event.preventDefault();
          const form = event.currentTarget;
          const data = new FormData(form);
          setError("");
          try {
            await send(`/api/share/${token}/issues/${issueId}/attachments`, { method: "POST", body: data });
            form.reset();
            setMessage("File uploaded.");
            router.refresh();
          } catch (reason) {
            setError(reason instanceof Error ? reason.message : "Could not upload the file");
          }
        }}>
          {askName ? <Field label="Your name"><Input name="authorName" required /></Field> : null}
          <Input name="file" type="file" required />
          <Button type="submit">Upload</Button>
        </form>
      ) : null}
    </div>
  );
}
