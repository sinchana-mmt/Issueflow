"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { ISSUE_STATUSES, PRIORITIES, PRIORITY_LABEL, ROLE_LABEL, SHARE_PERMISSIONS, SHARE_LABEL, STATUS_LABEL, type Role } from "@/lib/constants";
import { MarkdownField } from "@/components/markdown-editor";
import { Button, Field, Input, Select, Textarea } from "@/components/ui";
import { send } from "@/lib/ui";

function useRefresh() {
  const router = useRouter();
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  async function run(work: () => Promise<void>) {
    setError("");
    setMessage("");
    try {
      await work();
      router.refresh();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Request failed");
    }
  }
  return { error, message, setMessage, run };
}

export function CompanyForm() {
  const { error, message, setMessage, run } = useRefresh();
  return (
    <form
      className="grid gap-3 rounded-xl border border-line bg-panel p-4 shadow-card md:grid-cols-2"
      onSubmit={(event) => {
        event.preventDefault();
        const form = event.currentTarget;
        const data = Object.fromEntries(new FormData(form).entries());
        void run(async () => {
          await send("/api/v1/companies", { method: "POST", body: JSON.stringify(data) });
          form.reset();
          setMessage("Company created.");
        });
      }}
    >
      <Field label="Comp ID"><Input name="compId" required placeholder="ACME-CORP" /></Field>
      <Field label="Company code"><Input name="key" required placeholder="ACME" /></Field>
      <Field label="Company name"><Input name="name" required /></Field>
      <Field label="Contact"><Input name="contact" /></Field>
      <div className="md:col-span-2"><Field label="Description"><Textarea name="description" /></Field></div>
      {error ? <p className="text-sm text-danger md:col-span-2">{error}</p> : null}
      {message ? <p className="text-sm text-ok md:col-span-2">{message}</p> : null}
      <Button type="submit">Create company</Button>
    </form>
  );
}

export function CompanyEditor({ company }: { company: { id: string; compId: string; name: string; key: string; description: string; contact: string; archivedAt: string | null } }) {
  const router = useRouter();
  const { error, message, setMessage, run } = useRefresh();
  return (
    <form
      className="grid gap-3 rounded-xl border border-line bg-panel p-4 shadow-card md:grid-cols-2"
      onSubmit={(event) => {
        event.preventDefault();
        const data = Object.fromEntries(new FormData(event.currentTarget).entries());
        void run(async () => {
          await send(`/api/v1/companies/${company.id}`, { method: "PATCH", body: JSON.stringify(data) });
          setMessage("Company saved.");
        });
      }}
    >
      <Field label="Comp ID"><Input name="compId" defaultValue={company.compId} required /></Field>
      <Field label="Company code"><Input name="key" defaultValue={company.key} required /></Field>
      <Field label="Company name"><Input name="name" defaultValue={company.name} required /></Field>
      <Field label="Contact"><Input name="contact" defaultValue={company.contact} /></Field>
      <div className="md:col-span-2"><Field label="Description"><Textarea name="description" defaultValue={company.description} /></Field></div>
      {error ? <p className="text-sm text-danger md:col-span-2">{error}</p> : null}
      {message ? <p className="text-sm text-ok md:col-span-2">{message}</p> : null}
      <div className="flex gap-2">
        <Button type="submit">Save</Button>
        <Button type="button" variant="danger" onClick={() => {
          if (!window.confirm("Delete this company and every issue that belongs to it? This cannot be undone.")) return;
          void run(async () => {
            await send(`/api/v1/companies/${company.id}`, { method: "DELETE" });
            router.push("/companies");
          });
        }}>Delete company</Button>
      </div>
    </form>
  );
}

export function EmployeeForm({ roles }: { roles: Role[] }) {
  const { error, message, setMessage, run } = useRefresh();
  return (
    <form
      className="grid gap-3 rounded-xl border border-line bg-panel p-4 shadow-card md:grid-cols-2"
      onSubmit={(event) => {
        event.preventDefault();
        const form = event.currentTarget;
        const data = Object.fromEntries(new FormData(form).entries());
        void run(async () => {
          await send("/api/v1/users", { method: "POST", body: JSON.stringify(data) });
          form.reset();
          setMessage("Employee created. They can sign in with the password you set.");
        });
      }}
    >
      <Field label="Name"><Input name="name" required /></Field>
      <Field label="Email"><Input name="email" type="email" required /></Field>
      <Field label="Password"><Input name="password" type="password" required minLength={8} /></Field>
      <Field label="Role">
        <Select name="role" defaultValue="HANDLER">{roles.map((role) => <option key={role} value={role}>{ROLE_LABEL[role]}</option>)}</Select>
      </Field>
      {error ? <p className="text-sm text-danger md:col-span-2">{error}</p> : null}
      {message ? <p className="text-sm text-ok md:col-span-2">{message}</p> : null}
      <Button type="submit">Create employee</Button>
    </form>
  );
}

export function EmployeeEditor({ user, roles, canDelete }: { user: { id: string; name: string; email: string; role: string; active: boolean }; roles: Role[]; canDelete: boolean }) {
  const router = useRouter();
  const { error, message, setMessage, run } = useRefresh();
  return (
    <form
      className="grid max-w-xl gap-3 rounded-xl border border-line bg-panel p-4 shadow-card"
      onSubmit={(event) => {
        event.preventDefault();
        const data = Object.fromEntries(new FormData(event.currentTarget).entries());
        void run(async () => {
          await send(`/api/v1/users/${user.id}`, { method: "PATCH", body: JSON.stringify(data) });
          setMessage("Employee saved.");
        });
      }}
    >
      <Field label="Name"><Input name="name" defaultValue={user.name} required /></Field>
      <Field label="Email"><Input name="email" type="email" defaultValue={user.email} required /></Field>
      <Field label="Role">
        <Select name="role" defaultValue={user.role}>{roles.map((role) => <option key={role} value={role}>{ROLE_LABEL[role]}</option>)}</Select>
      </Field>
      {error ? <p className="text-sm text-danger">{error}</p> : null}
      {message ? <p className="text-sm text-ok">{message}</p> : null}
      <div className="flex gap-2">
        <Button type="submit">Save</Button>
        {canDelete ? (
          <Button type="button" variant="danger" onClick={() => {
            if (!window.confirm("Delete this employee permanently? Their account is removed. Names already written on issues stay.")) return;
            void run(async () => {
              await send(`/api/v1/users/${user.id}`, { method: "DELETE" });
              router.push("/employees");
            });
          }}>Delete employee</Button>
        ) : null}
      </div>
    </form>
  );
}

export function ShareForm({ companyId }: { companyId: string }) {
  const { error, run } = useRefresh();
  const [token, setToken] = useState("");
  return (
    <form
      className="grid gap-3 rounded-xl border border-line bg-panel p-4 shadow-card md:grid-cols-2"
      onSubmit={(event) => {
        event.preventDefault();
        const data = Object.fromEntries(new FormData(event.currentTarget).entries());
        const expiresAt = typeof data.expiresAt === "string" && data.expiresAt ? new Date(data.expiresAt).toISOString() : null;
        void run(async () => {
          const created = await send<{ token: string }>(`/api/v1/companies/${companyId}/share-links`, {
            method: "POST",
            body: JSON.stringify({ permission: data.permission, expiresAt }),
          });
          setToken(created.token);
        });
      }}
    >
      <Field label="Permission">
        <Select name="permission" defaultValue="READ">{SHARE_PERMISSIONS.map((item) => <option key={item} value={item}>{SHARE_LABEL[item]}</option>)}</Select>
      </Field>
      <Field label="Expires"><Input name="expiresAt" type="datetime-local" /></Field>
      {error ? <p className="text-sm text-danger md:col-span-2">{error}</p> : null}
      {token ? <p className="text-sm text-ok md:col-span-2 break-all">Link created. Copy it now. It will not be shown again: {typeof window === "undefined" ? "" : `${window.location.origin}/share/${token}`}</p> : null}
      <Button type="submit">Create share link</Button>
    </form>
  );
}

export function RevokeShare({ id }: { id: string }) {
  const { error, run } = useRefresh();
  return (
    <span>
      <Button type="button" variant="ghost" onClick={() => void run(() => send(`/api/v1/share-links/${id}/revoke`, { method: "POST", body: "{}" }))}>Revoke</Button>
      {error ? <span className="ml-2 text-xs text-danger">{error}</span> : null}
    </span>
  );
}

export function ProfileForm({ userId, name }: { userId: string; name: string }) {
  const { error, message, setMessage, run } = useRefresh();
  return (
    <form className="space-y-3" onSubmit={(event) => {
      event.preventDefault();
      const data = Object.fromEntries(new FormData(event.currentTarget).entries());
      void run(async () => {
        await send(`/api/v1/users/${userId}`, { method: "PATCH", body: JSON.stringify(data) });
        setMessage("Profile saved.");
      });
    }}>
      <Field label="Name"><Input name="name" defaultValue={name} required /></Field>
      {error ? <p className="text-sm text-danger">{error}</p> : null}
      {message ? <p className="text-sm text-ok">{message}</p> : null}
      <Button type="submit">Save profile</Button>
    </form>
  );
}

export function PasswordForm() {
  const { error, message, setMessage, run } = useRefresh();
  return (
    <form className="space-y-3" onSubmit={(event) => {
      event.preventDefault();
      const form = event.currentTarget;
      const data = Object.fromEntries(new FormData(form).entries());
      void run(async () => {
        await send("/api/v1/users/me/password", { method: "POST", body: JSON.stringify(data) });
        form.reset();
        setMessage("Password changed.");
      });
    }}>
      <Field label="Current password"><Input name="currentPassword" type="password" required /></Field>
      <Field label="New password"><Input name="newPassword" type="password" required minLength={8} /></Field>
      {error ? <p className="text-sm text-danger">{error}</p> : null}
      {message ? <p className="text-sm text-ok">{message}</p> : null}
      <Button type="submit">Change password</Button>
    </form>
  );
}

export function OrgSettings({ organizationName, timezone }: { organizationName: string; timezone: string }) {
  const { error, message, setMessage, run } = useRefresh();
  return (
    <form className="space-y-3" onSubmit={(event) => {
      event.preventDefault();
      const data = Object.fromEntries(new FormData(event.currentTarget).entries());
      void run(async () => {
        await send("/api/v1/settings", { method: "PATCH", body: JSON.stringify(data) });
        setMessage("Settings saved.");
      });
    }}>
      <Field label="Organization name"><Input name="organizationName" defaultValue={organizationName} required /></Field>
      <Field label="Timezone"><Input name="timezone" defaultValue={timezone} required /></Field>
      {error ? <p className="text-sm text-danger">{error}</p> : null}
      {message ? <p className="text-sm text-ok">{message}</p> : null}
      <Button type="submit">Save settings</Button>
    </form>
  );
}

export function NotificationActions() {
  const { run } = useRefresh();
  return <Button type="button" variant="ghost" onClick={() => void run(() => send("/api/v1/notifications/read", { method: "POST", body: JSON.stringify({ all: true }) }))}>Mark all read</Button>;
}

export function ReadOne({ id }: { id: string }) {
  const { run } = useRefresh();
  return <Button type="button" variant="ghost" onClick={() => void run(() => send("/api/v1/notifications/read", { method: "POST", body: JSON.stringify({ id }) }))}>Mark read</Button>;
}

export function IssueForm({
  companies,
  people,
  defaultCompanyId,
  canAssign,
}: {
  companies: { id: string; name: string; key: string; archivedAt: string | null }[];
  people: { id: string; name: string }[];
  defaultCompanyId: string;
  canAssign: boolean;
}) {
  const router = useRouter();
  const [error, setError] = useState("");
  const active = companies.filter((company) => !company.archivedAt);
  return (
    <form
      className="grid max-w-3xl gap-3 rounded-xl border border-line bg-panel p-4 shadow-card"
      onSubmit={async (event) => {
        event.preventDefault();
        setError("");
        const data = Object.fromEntries(new FormData(event.currentTarget).entries());
        try {
          const issue = await send<{ id: string }>("/api/v1/issues", {
            method: "POST",
            body: JSON.stringify({
              ...data,
              assigneeId: data.assigneeId || null,
              dueDate: data.dueDate || null,
            }),
          });
          router.push(`/issues/${issue.id}`);
          router.refresh();
        } catch (reason) {
          setError(reason instanceof Error ? reason.message : "Could not create the issue");
        }
      }}
    >
      <Field label="Customer company">
        <Select name="companyId" defaultValue={defaultCompanyId || active[0]?.id} required>
          {active.map((company) => <option key={company.id} value={company.id}>{company.name} ({company.key})</option>)}
        </Select>
      </Field>
      <Field label="Title"><Input name="title" required /></Field>
      <p className="text-xs text-muted">The issue ID is assigned when you save it: the company code plus the next number, such as ACME-0001. Deleted numbers are not reused.</p>
      <Field label="Description"><MarkdownField name="description" /></Field>
      <div className="grid gap-3 md:grid-cols-2">
        <Field label="Status"><Select name="status" defaultValue="OPEN">{ISSUE_STATUSES.map((status) => <option key={status} value={status}>{STATUS_LABEL[status]}</option>)}</Select></Field>
        <Field label="Priority"><Select name="priority" defaultValue="P3">{PRIORITIES.map((priority) => <option key={priority} value={priority}>{PRIORITY_LABEL[priority]}</option>)}</Select></Field>
        <Field label="Assignee">
          <Select name="assigneeId" defaultValue="" disabled={!canAssign}>
            <option value="">Unassigned</option>
            {people.map((person) => <option key={person.id} value={person.id}>{person.name}</option>)}
          </Select>
        </Field>
        <Field label="Due date"><Input name="dueDate" type="date" /></Field>
      </div>
      {error ? <p className="text-sm text-danger">{error}</p> : null}
      <Button type="submit">Create issue</Button>
    </form>
  );
}
