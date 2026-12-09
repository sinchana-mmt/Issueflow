"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState } from "react";
import { Bell, Building2, LayoutDashboard, List, LogOut, Menu, Plus, Search, Settings, Users, X, BarChart3 } from "lucide-react";
import { authClient } from "@/lib/auth-client";
import { ROLE_LABEL } from "@/lib/constants";
import { can, type Action, type Actor } from "@/lib/permissions";
import { ThemeToggle } from "@/components/theme-toggle";
import { cn, send } from "@/lib/ui";

const links: { href: string; label: string; icon: typeof Bell; action?: Action }[] = [
  { href: "/", label: "Dashboard", icon: LayoutDashboard },
  { href: "/issues", label: "Issues", icon: List },
  { href: "/companies", label: "Customer Companies", icon: Building2, action: "company.manage" },
  { href: "/employees", label: "Employees", icon: Users, action: "user.manage" },
  { href: "/reports", label: "Reports", icon: BarChart3, action: "report.read" },
  { href: "/notifications", label: "Notifications", icon: Bell },
  { href: "/settings", label: "Administration", icon: Settings },
];

export function Shell({
  actor,
  unread,
  companies,
  companyId,
  children,
}: {
  actor: Actor;
  unread: number;
  companies: { id: string; name: string }[];
  companyId: string;
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  // Handlers and viewers get the issue pages only; admin areas stay hidden.
  const visible = links.filter((link) => !link.action || can(actor, link.action));
  const title = visible.find((link) => (link.href === "/" ? pathname === "/" : pathname.startsWith(link.href)))?.label || "IssueFlow";

  return (
    <div className="min-h-screen md:grid md:grid-cols-[240px_1fr]">
      <aside className={cn("fixed inset-y-0 left-0 z-30 w-[240px] border-r border-line bg-sidebar p-4 transition md:static", open ? "translate-x-0" : "-translate-x-full md:translate-x-0")}>
        <div className="mb-6 flex items-center justify-between px-2">
          <Link href="/" className="flex items-center gap-2 text-sm font-semibold tracking-tight">
            <span className="grid h-7 w-7 place-items-center rounded-lg bg-accent text-[13px] font-bold text-on-accent">IF</span>
            IssueFlow
          </Link>
          <button className="md:hidden" onClick={() => setOpen(false)} aria-label="Close menu"><X size={18} /></button>
        </div>
        <nav className="space-y-1">
          {visible.map((link) => {
            const active = link.href === "/" ? pathname === "/" : pathname.startsWith(link.href);
            const Icon = link.icon;
            return (
              <Link key={link.href} href={link.href} onClick={() => setOpen(false)} className={cn("flex items-center gap-2 rounded-lg px-3 py-2 text-sm text-muted transition hover:bg-sidebar-active hover:text-ink", active && "bg-sidebar-active font-medium text-ink shadow-[inset_3px_0_0_0_var(--accent)]")}>
                <Icon size={16} />
                {link.label}
              </Link>
            );
          })}
        </nav>
      </aside>
      {open ? <button className="fixed inset-0 z-20 bg-black/50 md:hidden" aria-label="Close menu" onClick={() => setOpen(false)} /> : null}
      <div className="min-w-0">
        <header className="sticky top-0 z-10 flex h-14 items-center gap-3 border-b border-line bg-panel px-4 md:px-6">
          <button className="md:hidden" onClick={() => setOpen(true)} aria-label="Open menu"><Menu size={18} /></button>
          <h1 className="hidden text-sm font-medium sm:block">{title}</h1>
          <select
            aria-label="Customer company"
            className="h-9 max-w-[220px] rounded-[10px] border border-line bg-canvas px-2 text-sm"
            value={companyId || "all"}
            onChange={async (event) => {
              await send("/api/company", { method: "POST", body: JSON.stringify({ id: event.target.value }) });
              router.refresh();
            }}
          >
            <option value="all">All Customer Companies</option>
            {companies.map((company) => <option key={company.id} value={company.id}>{company.name}</option>)}
          </select>
          <form action="/issues" className="mx-auto hidden w-full max-w-md items-center gap-2 rounded-[10px] border border-line bg-canvas px-3 sm:flex">
            <Search size={15} className="text-faint" />
            <input name="q" placeholder="Search issues" className="h-9 w-full bg-transparent text-sm outline-none placeholder:text-faint" />
          </form>
          <ThemeToggle />
          <Link href="/notifications" className="relative rounded-[10px] p-2 text-muted hover:bg-panel-2 hover:text-ink" aria-label="Notifications">
            <Bell size={18} />
            {unread > 0 ? <span className="absolute right-1 top-1 grid h-4 min-w-4 place-items-center rounded-full bg-danger px-1 text-[10px] font-medium text-on-danger">{unread}</span> : null}
          </Link>
          <Link href="/settings" className="hidden text-right sm:block">
            <div className="text-sm">{actor.name}</div>
            <div className="text-xs text-faint">{ROLE_LABEL[actor.role]}</div>
          </Link>
          <button
            className="rounded-[10px] p-2 text-muted hover:bg-panel-2 hover:text-ink"
            aria-label="Sign out"
            onClick={async () => {
              await authClient.signOut();
              router.push("/login");
              router.refresh();
            }}
          >
            <LogOut size={18} />
          </button>
          {can(actor, "issue.create") ? (
            <Link href="/issues/new" className="inline-flex h-9 items-center gap-1 rounded-[10px] bg-accent px-3 text-sm font-medium text-on-accent transition hover:bg-accent-2">
              <Plus size={15} /> Create issue
            </Link>
          ) : null}
        </header>
        <main className="bg-canvas px-4 py-6 md:px-6">
          <div className="mx-auto w-full max-w-[1400px]">{children}</div>
        </main>
      </div>
    </div>
  );
}
