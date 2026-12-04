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
    expect(drafts[0]).toMatchObject({ row: 2, title: "[K-09] MPN mismatch", status: "CLOSED", priority: "P3" });
    expect(drafts[0].createdAt?.getDate()).toBe(27);
    expect(drafts[0].description).toContain("**Contact person:** Arwin");
    expect(drafts[0].description).toContain("### Solution\nEnabled alternative MPN");
    expect(drafts[1]).toMatchObject({ title: "[K-01/K-09] Lot no", status: "IN_PROGRESS" });
    expect(drafts[1].createdAt?.getHours()).toBe(13);
    expect(drafts[2]).toMatchObject({ title: "Typo date", status: "CLOSED" });
    expect(drafts[2].createdAt?.getDate()).toBe(24);
    expect(drafts[3].title).toBe("Imported issue (row 5)");
    expect(drafts[3].status).toBe("OPEN");
    expect(drafts[3].createdAt).toBeNull();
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
    wb.getWorksheet("Issues")!.getRow(2).values = [1, "01/12/2026", "Kaynes(K-01)", "Arwin", "Label not found", "In progress", , , , "P2"];
    const drafts = await parseIssueWorkbook(Buffer.from(await wb.xlsx.writeBuffer()));
    expect(drafts).toHaveLength(1);
    expect(drafts[0]).toMatchObject({ title: "[K-01] Label not found", status: "IN_PROGRESS", priority: "P2" });
  });

  it("rejects a sheet without an issue/title column", async () => {
    await expect(parseIssueWorkbook(await workbook([["Foo", "Bar"], [1, 2]]))).rejects.toThrow(/No issue rows found/);
  });
});
