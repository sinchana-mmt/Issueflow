import type { IssueStatus } from "@/lib/constants";
import { AppError } from "@/lib/errors";

const NEXT: Record<IssueStatus, IssueStatus[]> = {
  OPEN: ["PENDING", "IN_PROGRESS", "CLOSED"],
  PENDING: ["OPEN", "IN_PROGRESS", "CLOSED"],
  IN_PROGRESS: ["OPEN", "PENDING", "CLOSED"],
  CLOSED: ["OPEN", "PENDING", "IN_PROGRESS"],
};

export function canTransition(from: IssueStatus, to: IssueStatus) {
  if (from === to) return true;
  return NEXT[from].includes(to);
}

export function assertTransition(from: IssueStatus, to: IssueStatus) {
  if (!canTransition(from, to)) {
    throw new AppError(400, "VALIDATION_ERROR", `Cannot change status from ${from} to ${to}`);
  }
}
