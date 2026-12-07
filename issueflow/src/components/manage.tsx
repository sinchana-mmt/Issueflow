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

function splitEmails(raw: string) {
  const seen = new Set<string>();
  for (const part of raw.split(/[\s,;]+/)) {
    const email = part.trim().toLowerCase();
    if (email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) seen.add(email);
  }
  return [...seen];
}

export function ShareForm({ companyId }: { companyId: string }) {
  const { error, run } = useRefresh();
  const [created, setCreated] = useState<{ token: string; accessCode: string | null } | null>(null);
  return (
    <form
      className="grid gap-3 rounded-xl border border-line bg-panel p-4 shadow-card md:grid-cols-2"
      onSubmit={(event) => {
        event.preventDefault();
        const data = Object.fromEntries(new FormData(event.currentTarget).entries());
        const expiresAt = typeof data.expiresAt === "string" && data.expiresAt ? new Date(data.expiresAt).toISOString() : null;
        const recipients = typeof data.recipients === "string" ? splitEmails(data.recipients) : [];
        void run(async () => {
          const result = await send<{ token: string; accessCode: string | null }>(`/api/v1/companies/${companyId}/share-links`, {
            method: "POST",
            body: JSON.stringify({ permission: data.permission, expiresAt, recipients, accessCode: data.accessCode === "on" }),
          });
          setCreated(result);
        });
      }}
    >
      <Field label="Permission">
        <Select name="permission" defaultValue="READ">{SHARE_PERMISSIONS.map((item) => <option key={item} value={item}>{SHARE_LABEL[item]}</option>)}</Select>
      </Field>
      <Field label="Expires"><Input name="expiresAt" type="datetime-local" /></Field>
      <div className="md:col-span-2">
        <Field label="Restrict to specific people (optional)">
          <Textarea name="recipients" placeholder="jane@customer.com, bob@customer.com" className="min-h-16" />
        </Field>
        <p className="mt-1 text-xs text-faint">Leave empty for the old behavior: anyone holding the link can open it. Add one or more emails to require a matching email before it opens.</p>
      </div>
      <label className="flex items-center gap-2 text-sm text-muted md:col-span-2">
        <input type="checkbox" name="accessCode" className="h-4 w-4 accent-accent" />
        Also require an access code (generated now; give it to the customer separately from the link)
      </label>
      {error ? <p className="text-sm text-danger md:col-span-2">{error}</p> : null}
      {created ? (
        <div className="space-y-1 text-sm text-ok md:col-span-2">
          <p className="break-all">Link created. Copy it now. It will not be shown again: {typeof window === "undefined" ? "" : `${window.location.origin}/share/${created.token}`}</p>
          {created.accessCode ? <p>Access code (shown once): <span className="font-mono text-base font-semibold">{created.accessCode}</span></p> : null}
        </div>
      ) : null}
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

export function ShareRecipients({ linkId, recipients }: { linkId: string; recipients: { id: string; email: string }[] }) {
  const { error, run } = useRefresh();
  return (
    <div className="mt-2 space-y-2 text-xs">
      {recipients.length === 0 ? (
        <p className="text-faint">Open to anyone holding the link.</p>
      ) : (
        <ul className="flex flex-wrap gap-2">
          {recipients.map((recipient) => (
            <li key={recipient.id} className="flex items-center gap-1.5 rounded-full bg-panel-2 px-2.5 py-1">
              <span>{recipient.email}</span>
              <button
                type="button"
                aria-label={`Remove ${recipient.email}`}
                className="text-faint hover:text-danger"
                onClick={() => void run(() => send(`/api/v1/share-links/${linkId}/recipients/${recipient.id}`, { method: "DELETE" }))}
              >
                ×
              </button>
            </li>
          ))}
        </ul>
      )}
      <form
        className="flex gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          const form = event.currentTarget;
          const email = new FormData(form).get("email");
          if (typeof email !== "string" || !email.trim()) return;
          void run(async () => {
            await send(`/api/v1/share-links/${linkId}/recipients`, { method: "POST", body: JSON.stringify({ email }) });
            form.reset();
          });
        }}
      >
        <Input name="email" type="email" placeholder="Add a recipient email" className="h-8 text-xs" />
        <Button type="submit" variant="ghost" className="h-8 px-2 text-xs">Add</Button>
      </form>
      {error ? <p className="text-danger">{error}</p> : null}
    </div>
  );
}

export function CompanyAccessPanel({
  companyId,
  employees,
}: {
  companyId: string;
  employees: { id: string; name: string; email: string; role: string; hasAccess: boolean }[];
}) {
  const { error, run } = useRefresh();
  return (
    <div className="space-y-2">
      {employees.length === 0 ? (
        <p className="text-sm text-muted">No Handler or Viewer employees exist yet.</p>
      ) : (
        <ul className="divide-y divide-line rounded-xl border border-line bg-panel shadow-card">
          {employees.map((employee) => (
            <li key={employee.id} className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm">
              <div className="min-w-0">
                <p className="truncate font-medium">{employee.name}</p>
                <p className="truncate text-xs text-faint">{employee.email} · {ROLE_LABEL[employee.role] || employee.role}</p>
              </div>
              <label className="flex shrink-0 items-center gap-2 text-xs text-muted">
                {employee.hasAccess ? "Can access" : "No access"}
                <input
                  type="checkbox"
                  defaultChecked={employee.hasAccess}
                  className="h-4 w-4 accent-accent"
                  onChange={(event) => {
                    const checked = event.target.checked;
                    void run(() =>
                      checked
                        ? send(`/api/v1/companies/${companyId}/access`, { method: "POST", body: JSON.stringify({ userId: employee.id }) })
                        : send(`/api/v1/companies/${companyId}/access/${employee.id}`, { method: "DELETE" }),
                    );
                  }}
                />
              </label>
            </li>
          ))}
        </ul>
      )}
      {error ? <p className="text-sm text-danger">{error}</p> : null}
    </div>
  );
}

type BranchRow = { id: string; code: string; name: string; contact: string; archivedAt: string | null; issueCount: number };

/** Create, rename and archive the branches (sites/plants) of a customer company. */
export function BranchPanel({ companyId, branches, canManage }: { companyId: string; branches: BranchRow[]; canManage: boolean }) {
  const { error, message, setMessage, run } = useRefresh();
  const [editing, setEditing] = useState("");
  return (
    <div className="space-y-2">
      {branches.length === 0 ? <p className="text-sm text-muted">No branches. Issues of this company have no branch.</p> : (
        <ul className="divide-y divide-line rounded-xl border border-line bg-panel shadow-card">
          {branches.map((branch) => (
            <li key={branch.id} className="px-4 py-2.5 text-sm">
              {editing === branch.id ? (
                <form
                  className="grid gap-2 md:grid-cols-[120px_1fr_1fr_auto]"
                  onSubmit={(event) => {
                    event.preventDefault();
                    const data = Object.fromEntries(new FormData(event.currentTarget).entries());
                    void run(async () => {
                      await send(`/api/v1/branches/${branch.id}`, { method: "PATCH", body: JSON.stringify({ ...data, contact: data.contact || null }) });
                      setEditing("");
                      setMessage("Branch saved.");
                    });
                  }}
                >
                  <Input name="code" defaultValue={branch.code} required aria-label="Branch code" />
                  <Input name="name" defaultValue={branch.name} required aria-label="Branch name" />
                  <Input name="contact" defaultValue={branch.contact} aria-label="Contact" placeholder="Contact" />
                  <div className="flex gap-2">
                    <Button type="submit" className="h-9 px-3 text-xs">Save</Button>
                    <Button type="button" variant="ghost" className="h-9 px-3 text-xs" onClick={() => setEditing("")}>Cancel</Button>
                  </div>
                </form>
              ) : (
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="truncate font-medium"><span className="font-mono">{branch.code}</span> · {branch.name}{branch.archivedAt ? " (archived)" : ""}</p>
                    <p className="truncate text-xs text-faint">{branch.issueCount} issue{branch.issueCount === 1 ? "" : "s"}{branch.contact ? ` · ${branch.contact}` : ""}</p>
                  </div>
                  {canManage ? (
                    <div className="flex shrink-0 gap-2 text-xs">
                      <button type="button" className="text-accent-2" onClick={() => setEditing(branch.id)}>Edit</button>
                      <button
                        type="button"
                        className="text-accent-2"
                        onClick={() => void run(() => send(`/api/v1/branches/${branch.id}`, { method: "PATCH", body: JSON.stringify({ archived: !branch.archivedAt }) }))}
                      >
                        {branch.archivedAt ? "Restore" : "Archive"}
                      </button>
                    </div>
                  ) : null}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {canManage ? (
        <form
          className="grid gap-2 rounded-xl border border-line bg-panel p-3 shadow-card md:grid-cols-[120px_1fr_1fr_auto]"
          onSubmit={(event) => {
            event.preventDefault();
            const form = event.currentTarget;
            const data = Object.fromEntries(new FormData(form).entries());
            void run(async () => {
              await send(`/api/v1/companies/${companyId}/branches`, { method: "POST", body: JSON.stringify({ ...data, contact: data.contact || null }) });
              form.reset();
              setMessage("Branch added.");
            });
          }}
        >
          <Input name="code" required placeholder="Code, e.g. K-01" aria-label="New branch code" />
          <Input name="name" required placeholder="Name, e.g. Mysore plant" aria-label="New branch name" />
          <Input name="contact" placeholder="Contact (optional)" aria-label="New branch contact" />
          <Button type="submit" className="h-10 px-3 text-sm">Add branch</Button>
        </form>
      ) : null}
      {error ? <p className="text-sm text-danger">{error}</p> : null}
      {message ? <p className="text-sm text-ok">{message}</p> : null}
    </div>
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
  branches,
  people,
  defaultCompanyId,
  canAssign,
  reportedDefault,
  timeZone,
}: {
  companies: { id: string; name: string; key: string; archivedAt: string | null }[];
  /** Active branches of the active companies; the dropdown shows those of the chosen company. */
  branches: { id: string; companyId: string; code: string; name: string }[];
  people: { id: string; name: string }[];
  defaultCompanyId: string;
  canAssign: boolean;
  /** "Now" in the organisation timezone, as YYYY-MM-DDTHH:mm. */
  reportedDefault: string;
  timeZone: string;
}) {
  const router = useRouter();
  const [error, setError] = useState("");
  const active = companies.filter((company) => !company.archivedAt);
  const [companyId, setCompanyId] = useState(active.some((company) => company.id === defaultCompanyId) ? defaultCompanyId : active[0]?.id || "");
  const companyBranches = branches.filter((branch) => branch.companyId === companyId);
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
              branchId: data.branchId || null,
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
        <Select name="companyId" value={companyId} onChange={(event) => setCompanyId(event.target.value)} required>
          {active.map((company) => <option key={company.id} value={company.id}>{company.name} ({company.key})</option>)}
        </Select>
      </Field>
      <div className="grid gap-3 md:grid-cols-2">
        <Field label="Branch">
          <Select key={companyId} name="branchId" defaultValue="">
            <option value="">{companyBranches.length ? "No branch" : "This company has no branches"}</option>
            {companyBranches.map((branch) => <option key={branch.id} value={branch.id}>{branch.code}{branch.name !== branch.code ? ` · ${branch.name}` : ""}</option>)}
          </Select>
        </Field>
        <Field label={`Reported on (${timeZone})`}><Input name="reportedAt" type="datetime-local" defaultValue={reportedDefault} max={reportedDefault} required /></Field>
      </div>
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
