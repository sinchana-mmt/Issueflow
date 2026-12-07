import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import { buildImportTemplate, parseIssueWorkbook } from "@/lib/issue-import";

async function workbook(rows: unknown[][], headerRow = 1) {
  const wb = new ExcelJS.Workbook();
  const sheet = wb.addWorksheet("Sheet1");
  for (let i = 1; i < headerRow; i += 1) sheet.addRow(["TRACKER TITLE"]);
  sheet.addRows(rows);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

const HEADER = ["Sl no", "Date and Time", "Customer", "Person contacted", "Issue", "Status", "Solution", "Comments", "frequency"];

describe("parseIssueWorkbook", () => {
  it("maps the legacy tracker columns", async () => {
    const drafts = await parseIssueWorkbook(await workbook([
      HEADER,
      [1, new Date(2026, 9, 27), "Kaynes(K-09)", "Arwin", "MPN mismatch", "completed", "Enabled alternative MPN", "ERP mistake", "2 times"],
      [2, "22/10/2026(1:06pm),22/10/2026(03:05pm)", "Kaynes(K-01) & Kaynes(K-09)", "Manjunatha", "Lot no", "In progress", null, null, null],
      [3, "24//11/2026", "(Kaynes)", null, "Typo date", "Compete", null, null, null],
      [4, null, null, "Padmini", null, "weird", null, null, null],
    ]));
    expect(drafts).toHaveLength(4);
    expect(drafts[0]).toMatchObject({ row: 2, title: "MPN mismatch", branch: "K-09", status: "CLOSED", priority: "P3" });
    expect(drafts[0].reportedAt?.toISOString()).toBe("2026-10-27T00:00:00.000Z");
    expect(drafts[0].note).toContain("**Contact person:** Arwin");
    expect(drafts[0].note).toContain("### Solution\nEnabled alternative MPN");
    expect(drafts[1]).toMatchObject({ title: "Lot no", branch: "", status: "IN_PROGRESS" });
    expect(drafts[1].warnings).toEqual([expect.stringMatching(/several sites \(K-01, K-09\)/)]);
    expect(drafts[1].reportedAt?.toISOString()).toBe("2026-10-22T13:06:00.000Z");
    expect(drafts[2]).toMatchObject({ title: "Typo date", branch: "", status: "CLOSED" });
    expect(drafts[2].reportedAt?.toISOString().slice(0, 10)).toBe("2026-11-24");
    expect(drafts[3].title).toBe("Imported issue (row 5)");
    expect(drafts[3].status).toBe("OPEN");
    expect(drafts[3].reportedAt).toBeNull();
    expect(drafts[3].warnings.length).toBe(2);
  });

  it("finds a header row below a title row and skips blank rows", async () => {
    const drafts = await parseIssueWorkbook(await workbook([["Title", "Priority", "Status"], [null, null, null], ["Printer down", "P1", "Pending"]], 3));
    expect(drafts).toHaveLength(1);
    expect(drafts[0]).toMatchObject({ row: 5, title: "Printer down", priority: "P1", status: "PENDING" });
  });

  it("the downloadable template round-trips once a row is filled in", async () => {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load((await buildImportTemplate()) as unknown as ExcelJS.Buffer);
    expect(wb.worksheets.map((sheet) => sheet.name)).toEqual(["Issues", "Instructions"]);
    await expect(parseIssueWorkbook(Buffer.from(await wb.xlsx.writeBuffer()))).rejects.toThrow(/No issue rows found/);
    wb.getWorksheet("Issues")!.getRow(2).values = [1, "01/12/2026", "Kaynes", "K-01", "Arwin", "Label not found", "In progress", , , , "P2"];
    const drafts = await parseIssueWorkbook(Buffer.from(await wb.xlsx.writeBuffer()));
    expect(drafts).toHaveLength(1);
    expect(drafts[0]).toMatchObject({ title: "Label not found", branch: "K-01", status: "IN_PROGRESS", priority: "P2" });
    expect(drafts[0].note).toContain("**Contact person:** Arwin");
    expect(drafts[0].description).toBe("");
  });

  it("reads sheet dates as wall time in the organisation timezone", async () => {
    // 01:00 IST on 5 Dec is 19:30 UTC on 4 Dec. Excel stores the wall time, so both forms must land on 5 Dec IST.
    const drafts = await parseIssueWorkbook(await workbook([
      ["Issue", "Date and Time"],
      ["Typed", "05/12/2026 (1:00am)"],
      ["Excel date", new Date(Date.UTC(2026, 11, 5, 1, 0))],
    ]), "Asia/Kolkata");
    expect(drafts.map((draft) => draft.reportedAt?.toISOString())).toEqual(["2026-12-04T19:30:00.000Z", "2026-12-04T19:30:00.000Z"]);
  });

  it("keeps Solution, Comments and Contact out of the customer-visible description", async () => {
    const [draft] = await parseIssueWorkbook(await workbook([
      ["Issue", "Details", "Person contacted", "Solution", "Comments", "Customer"],
      ["Scanner offline", "Since Monday", "Ravi", "Restarted the service", "Internal: blame ERP", "Acme(K-01)"],
    ]));
    expect(draft.description).toBe("### Details\nSince Monday");
    for (const secret of ["Ravi", "Restarted the service", "blame ERP", "Acme(K-01)"]) {
      expect(draft.description).not.toContain(secret);
      expect(draft.note).toContain(secret);
    }
  });

  it("rejects a sheet without an issue/title column", async () => {
    await expect(parseIssueWorkbook(await workbook([["Foo", "Bar"], [1, 2]]))).rejects.toThrow(/No issue rows found/);
  });
});
