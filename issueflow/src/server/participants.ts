import type { Prisma } from "@prisma/client";
import { formatIssueKey } from "@/lib/keys";
import { notify } from "@/server/notifications";

export async function notifyParticipants(
  tx: Prisma.TransactionClient,
  issue: { id: string; assigneeId: string | null; reporterId: string | null; escalatedToId: string | null; number: number; company: { key: string } },
  actorId: string | null,
  input: { type: Parameters<typeof notify>[1]["type"]; title: string; body: string; also?: Array<string | null | undefined> },
) {
  const recipients = new Set<string>([issue.assigneeId, issue.reporterId, issue.escalatedToId, ...(input.also || [])].filter((id): id is string => Boolean(id)));
  if (actorId) recipients.delete(actorId);
  const key = formatIssueKey(issue.company.key, issue.number);
  for (const userId of recipients) {
    await notify(tx, {
      userId,
      type: input.type,
      issueId: issue.id,
      title: input.title.includes(key) ? input.title : `${key}: ${input.title}`,
      body: input.body,
    });
  }
}
