export type Person = { id: string; name: string };

export type IssueCard = {
  id: string;
  key: string;
  number: number;
  title: string;
  description: string;
  status: string;
  priority: string;
  dueDate: string | null;
  closedAt: string | null;
  updatedAt: string;
  createdAt: string;
  /** When the customer raised it. Lists, filters and reports use this, not createdAt. */
  reportedAt: string;
  archivedAt: string | null;
  company: { id: string; key: string; name: string; compId: string };
  branch: { id: string; code: string; name: string } | null;
  assigneeId: string | null;
  assignee: Person | null;
  reporterId: string | null;
  reporter: Person;
  escalatedTo: Person | null;
};
