import { describe, expect, it } from "vitest";
import { formatIssueKey, parseIssueKey } from "@/lib/keys";
import { can, type Actor } from "@/lib/permissions";
import { addCalendarDays, classifyDue, reminderDedupKey, todayIso } from "@/lib/reminders";
import { canTransition } from "@/lib/workflow";

function actor(role: Actor["role"], active = true): Actor {
  return { id: "u1", name: "Ada", email: "ada@example.com", role, active };
}

describe("permissions", () => {
  it("keeps administration and exports with admins", () => {
    expect(can(actor("VIEWER"), "issue.create")).toBe(false);
    expect(can(actor("VIEWER"), "issue.update")).toBe(false);
    expect(can(actor("VIEWER"), "report.read")).toBe(false);
    expect(can(actor("HANDLER"), "issue.create")).toBe(true);
    expect(can(actor("HANDLER"), "issue.assign")).toBe(true);
    expect(can(actor("HANDLER"), "report.read")).toBe(false);
    expect(can(actor("HANDLER"), "company.manage")).toBe(false);
    expect(can(actor("HANDLER"), "user.manage")).toBe(false);
    expect(can(actor("HANDLER"), "export")).toBe(false);
    expect(can(actor("ADMIN"), "report.read")).toBe(true);
    expect(can(actor("ADMIN"), "company.manage")).toBe(true);
    expect(can(actor("ADMIN"), "user.role")).toBe(false);
    expect(can(actor("ADMIN"), "settings.update")).toBe(false);
    expect(can(actor("SUPERADMIN"), "settings.update")).toBe(true);
    expect(can(actor("SUPERADMIN"), "audit.read")).toBe(true);
    expect(can(actor("SUPERADMIN", false), "issue.update")).toBe(false);
  });
});

describe("issue keys", () => {
  it("pads company numbers to four digits", () => {
    expect(formatIssueKey("ACME", 1)).toBe("ACME-0001");
    expect(formatIssueKey("NOVA", 2)).toBe("NOVA-0002");
    expect(formatIssueKey("ACME", 10000)).toBe("ACME-10000");
    expect(parseIssueKey("acme-0001")).toEqual({ companyKey: "ACME", number: 1 });
  });
});

describe("status transitions", () => {
  it("allows the primary lifecycle, including reopen", () => {
    expect(canTransition("OPEN", "IN_PROGRESS")).toBe(true);
    expect(canTransition("IN_PROGRESS", "CLOSED")).toBe(true);
    expect(canTransition("CLOSED", "OPEN")).toBe(true);
    expect(canTransition("OPEN", "OPEN")).toBe(true);
  });
});

describe("due reminders", () => {
  const now = new Date("2026-11-23T07:30:00.000Z");

  it("classifies dates in the organization timezone", () => {
    expect(todayIso("UTC", now)).toBe("2026-11-23");
    expect(todayIso("America/Los_Angeles", now)).toBe("2026-11-22");
    expect(classifyDue("2026-11-23", "UTC", now)).toBe("today");
    expect(classifyDue("2026-11-24", "UTC", now)).toBe("tomorrow");
    expect(classifyDue("2026-11-22", "UTC", now)).toBe("overdue");
    expect(addCalendarDays("2026-12-31", 1)).toBe("2027-01-01");
  });

  it("builds a stable dedup key", () => {
    expect(reminderDedupKey("user", "issue", "today", "2026-11-23")).toBe("user:issue:today:2026-11-23");
  });
});
