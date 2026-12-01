export function formatIssueKey(companyKey: string, number: number) {
  return `${companyKey}-${String(number).padStart(4, "0")}`;
}

export function parseIssueKey(value: string) {
  const match = value.trim().toUpperCase().match(/^([A-Z][A-Z0-9]{1,9})-(\d+)$/);
  if (!match) return null;
  return { companyKey: match[1], number: Number(match[2]) };
}
