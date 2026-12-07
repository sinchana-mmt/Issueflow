import { describe, expect, it } from "vitest";
import { issueOrder, issueWhere, parseIssueQuery } from "@/lib/issue-query";
import {
  dateTimeInputValue,
  dayEndInZone,
  dayStartInZone,
  localDate,
  localDateTime,
  localMonth,
  parseDateTimeInZone,
  zonedTime,
} from "@/lib/timezone";

const IST = "Asia/Kolkata";
// Reported at 01:00 IST on 5 Dec 2026 = 19:30 UTC on 4 Dec.
const REPORTED = new Date("2026-12-04T19:30:00.000Z");

describe("organisation timezone helpers", () => {
  it("turns wall time in a zone into the right instant", () => {
    expect(zonedTime(2026, 12, 5, 1, 0, IST).toISOString()).toBe(REPORTED.toISOString());
    expect(zonedTime(2026, 12, 5, 1, 0, "UTC").toISOString()).toBe("2026-12-05T01:00:00.000Z");
  });

  it("puts an issue reported 01:00 IST on 5 Dec on 5 Dec, not on 4 Dec as UTC would", () => {
    expect(REPORTED.toISOString().slice(0, 10)).toBe("2026-12-04");
    expect(localDate(REPORTED, IST)).toBe("2026-12-05");
    expect(localDateTime(REPORTED, IST)).toBe("2026-12-05 01:00");
    expect(localMonth(new Date("2026-11-30T19:00:00.000Z"), IST)).toBe("2026-12");
  });

  it("covers a whole local day", () => {
    expect(dayStartInZone("2026-12-05", IST).toISOString()).toBe("2026-12-04T18:30:00.000Z");
    expect(dayEndInZone("2026-12-05", IST).toISOString()).toBe("2026-12-05T18:29:59.999Z");
    expect(dayEndInZone("2026-12-31", IST).toISOString()).toBe("2026-12-31T18:29:59.999Z");
  });

  it("handles daylight saving changes", () => {
    // New York jumps from EST (-5) to EDT (-4) on 8 Mar 2026: that day is 23 hours long.
    const start = dayStartInZone("2026-03-08", "America/New_York");
    const end = dayEndInZone("2026-03-08", "America/New_York");
    expect(start.toISOString()).toBe("2026-03-08T05:00:00.000Z");
    expect(end.getTime() - start.getTime() + 1).toBe(23 * 3600 * 1000);
  });

  it("reads form input as wall time and accepts full ISO times", () => {
    expect(parseDateTimeInZone("2026-12-05T01:00", IST)?.toISOString()).toBe(REPORTED.toISOString());
    expect(parseDateTimeInZone("2026-12-04T19:30:00.000Z", IST)?.toISOString()).toBe(REPORTED.toISOString());
    expect(parseDateTimeInZone("2026-02-30T10:00", IST)).toBeNull();
    expect(parseDateTimeInZone("2026-12-05", IST)).toBeNull();
    expect(parseDateTimeInZone("yesterday", IST)).toBeNull();
    expect(dateTimeInputValue(REPORTED, IST)).toBe("2026-12-05T01:00");
  });
});

describe("issue list filters", () => {
  it("a Reported 5 Dec filter in IST includes the 01:00 IST issue", () => {
    const where = issueWhere(parseIssueQuery({ createdFrom: "2026-12-05", createdTo: "2026-12-05" }), undefined, IST);
    const range = where.reportedAt as { gte: Date; lte: Date };
    expect(range.gte.toISOString()).toBe("2026-12-04T18:30:00.000Z");
    expect(range.lte.toISOString()).toBe("2026-12-05T18:29:59.999Z");
    expect(REPORTED >= range.gte && REPORTED <= range.lte).toBe(true);
    expect(where.createdAt).toBeUndefined();
  });

  it("ignores malformed dates instead of failing", () => {
    expect(issueWhere(parseIssueQuery({ createdFrom: "05/12/2026" }), undefined, IST).reportedAt).toBeUndefined();
  });

  it("filters by branch, or by having no branch", () => {
    expect(issueWhere(parseIssueQuery({ branchId: "b1" })).branchId).toBe("b1");
    expect(issueWhere(parseIssueQuery({ branchId: "none" })).branchId).toBeNull();
  });

  it("sorts with an id tiebreaker and maps the old createdAt sort to reportedAt", () => {
    expect(issueOrder(parseIssueQuery({}))).toEqual([{ updatedAt: "desc" }, { id: "asc" }]);
    expect(issueOrder(parseIssueQuery({ sort: "createdAt", dir: "asc" }))).toEqual([{ reportedAt: "asc" }, { id: "asc" }]);
    expect(issueOrder(parseIssueQuery({ sort: "dueDate" }))).toEqual([{ dueDate: { sort: "desc", nulls: "last" } }, { id: "asc" }]);
  });
});
