"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { PriorityBadge, StatusBadge, Button, Field, Select } from "@/components/ui";
import { send } from "@/lib/ui";

type Company = { id: string; name: string; key: string };

type Result = {
  dryRun: boolean;
  total: number;
  imported: number;
  willImport: number;
  duplicates: number;
  warningCount: number;
  truncated: boolean;
  rows: { row: number; key: string | null; title: string; status: string; priority: string; createdAt: string | null; duplicate: boolean; warnings: string[] }[];
};

export function ImportIssues({ companies, defaultCompanyId }: { companies: Company[]; defaultCompanyId: string }) {
  const router = useRouter();
  const [companyId, setCompanyId] = useState(defaultCompanyId || companies[0]?.id || "");
  const [file, setFile] = useState<File | null>(null);
  const [previewed, setPreviewed] = useState("");
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const signature = file ? `${companyId}|${file.name}|${file.size}|${file.lastModified}` : "";

  async function run(dryRun: boolean, chosen: File | null = file, chosenCompany = companyId) {
    if (!chosen) return;
    setBusy(true);
    setError("");
    try {
      const body = new FormData();
      body.set("file", chosen);
      body.set("companyId", chosenCompany);
      body.set("dryRun", String(dryRun));
      const data = await send<Result>("/api/v1/issues/import", { method: "POST", body });
      setResult(data);
      setPreviewed(dryRun ? `${chosenCompany}|${chosen.name}|${chosen.size}|${chosen.lastModified}` : "");
      if (!dryRun) router.refresh();
    } catch (reason) {
      setResult(null);
      setPreviewed("");
      setError(reason instanceof Error ? reason.message : "Import failed");
    } finally {
      setBusy(false);
    }
  }

  const ready = Boolean(file) && previewed === signature && (result?.willImport ?? 0) > 0;

  return (
    <section className="rounded-xl border border-line bg-panel p-4 shadow-card">
      <h3 className="text-sm font-semibold">Upload Excel issue tracker</h3>
      <div className="mt-3 space-y-3">
        <p className="text-xs text-muted">
          <a className="text-accent-2 underline" href="/api/v1/issues/import-template.xlsx">Download the Excel template</a>, fill it in, then upload it here. Columns: Issue (required), Status, Priority, Date and Time, Customer, Person contacted, Solution, Comments, frequency, Sl no.
          Everything is added to the company chosen below; the person contacted, solution and comments go into each issue&apos;s description. Choosing a file shows a preview automatically; nothing is saved until you click Import.
        </p>
        <div className="grid gap-3 md:grid-cols-2">
          <Field label="Company">
            <Select value={companyId} onChange={(event) => { setCompanyId(event.target.value); setPreviewed(""); setResult(null); if (file) void run(true, file, event.target.value); }}>
              {companies.map((company) => <option key={company.id} value={company.id}>{company.name} ({company.key})</option>)}
            </Select>
          </Field>
          <Field label="Excel file (.xlsx, up to 5 MB, 1000 rows)">
            <input
              type="file"
              accept=".xlsx"
              className="block h-10 w-full rounded-[10px] border border-line bg-canvas px-3 py-2 text-sm"
              onChange={(event) => { const next = event.target.files?.[0] ?? null; setFile(next); setResult(null); setPreviewed(""); setError(""); if (next) void run(true, next); }}
            />
          </Field>
        </div>
        <div className="flex gap-2">
          <Button type="button" variant="ghost" disabled={!file || busy} onClick={() => void run(true)}>Preview again</Button>
          <Button type="button" disabled={!ready || busy} onClick={() => void run(false)}>
            {result?.willImport ? `Import ${result.willImport} issue${result.willImport === 1 ? "" : "s"}` : "Import"}
          </Button>
        </div>
        {error ? <p className="text-sm text-danger">{error}</p> : null}
        {result ? (
          <div className="space-y-2">
            <p className="text-sm">
              {result.dryRun
                ? `Preview: ${result.total} rows read, ${result.willImport} will be added, ${result.duplicates} already exist and will be skipped, ${result.warningCount} warning${result.warningCount === 1 ? "" : "s"}.`
                : `Imported ${result.imported} issue${result.imported === 1 ? "" : "s"}; skipped ${result.duplicates} duplicate${result.duplicates === 1 ? "" : "s"}.`}
            </p>
            <div className="max-h-96 overflow-auto rounded-lg border border-line">
              <table className="w-full min-w-[640px] text-left text-xs">
                <thead className="bg-sidebar uppercase tracking-wide text-muted">
                  <tr><th className="px-2 py-1">Row</th><th className="px-2 py-1">ID</th><th className="px-2 py-1">Title</th><th className="px-2 py-1">Status</th><th className="px-2 py-1">Priority</th><th className="px-2 py-1">Date</th><th className="px-2 py-1">Notes</th></tr>
                </thead>
                <tbody>
                  {result.rows.map((row) => (
                    <tr key={row.row} className="border-t border-line align-top">
                      <td className="px-2 py-1">{row.row}</td>
                      <td className="px-2 py-1 font-mono">{row.key ?? "-"}</td>
                      <td className="px-2 py-1">{row.title}</td>
                      <td className="px-2 py-1"><StatusBadge status={row.status} /></td>
                      <td className="px-2 py-1"><PriorityBadge priority={row.priority} /></td>
                      <td className="px-2 py-1">{row.createdAt ?? "import time"}</td>
                      <td className="px-2 py-1 text-muted">{[row.duplicate ? "Already exists, skipped" : "", ...row.warnings].filter(Boolean).join("; ")}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {result.truncated ? <p className="text-xs text-muted">Showing the first {result.rows.length} rows; all {result.total} are processed.</p> : null}
          </div>
        ) : null}
      </div>
    </section>
  );
}
