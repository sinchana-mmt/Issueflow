"use client";

import { useState } from "react";

export function SelectedExport() {
  const [error, setError] = useState("");

  function open(format: "csv" | "json" | "xlsx") {
    const ids = [...document.querySelectorAll<HTMLInputElement>("input[data-issue-select]:checked")].map((input) => input.value);
    if (ids.length === 0) {
      setError("Select at least one issue.");
      return;
    }
    setError("");
    const link = document.createElement("a");
    link.href = `/api/v1/exports/issues.${format}?ids=${encodeURIComponent(ids.join(","))}&archived=all`;
    link.download = "";
    link.click();
  }

  return (
    <span className="flex flex-wrap items-center gap-2 text-xs">
      <button type="button" className="text-accent-2" onClick={() => open("csv")}>Selected CSV</button>
      <button type="button" className="text-accent-2" onClick={() => open("json")}>Selected JSON</button>
      <button type="button" className="text-accent-2" onClick={() => open("xlsx")}>Selected Excel</button>
      {error ? <span className="text-danger">{error}</span> : null}
    </span>
  );
}
