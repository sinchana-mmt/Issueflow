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
  archivedAt: string | null;
  company: { id: string; key: string; name: string; compId: string };
  assigneeId: string | null;
  assignee: Person | null;
  reporterId: string | null;
  reporter: Person;
  escalatedTo: Person | null;
};
