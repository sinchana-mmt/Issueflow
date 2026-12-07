export const NOTE_MARKERS = ["**Imported from Excel row:**", "**Legacy row:**"];

// Sections that describe the issue itself and stay visible to the customer.
const KEEP_HEADING = /^(issue\b|details$)/i;

/**
 * Splits an imported issue's old all-in-one description into the part a
 * customer may read (the issue text and details) and the staff-only note
 * (contact person, solution, comments, original cell text). Returns null for
 * descriptions that were not produced by an import, so it is safe to re-run.
 */
export function splitImportedDescription(description: string | null): { description: string; note: string } | null {
  if (!description || !NOTE_MARKERS.some((marker) => description.includes(marker))) return null;
  const [header, ...sections] = description.split(/^### /m);
  const kept: string[] = [];
  const moved: string[] = [];
  for (const section of sections) {
    const newline = section.indexOf("\n");
    const heading = (newline < 0 ? section : section.slice(0, newline)).trim();
    const body = newline < 0 ? "" : section.slice(newline + 1).trim();
    (KEEP_HEADING.test(heading) ? kept : moved).push(`### ${heading}\n${body}`.trim());
  }
  return { description: kept.join("\n\n"), note: [header.trim(), ...moved].filter(Boolean).join("\n\n") };
}
