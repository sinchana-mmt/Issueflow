import type { NotificationType, Prisma } from "@prisma/client";

export async function notify(
  tx: Prisma.TransactionClient,
  input: {
    userId: string;
    type: NotificationType;
    issueId?: string;
    title: string;
    body: string;
    dedupKey?: string;
  },
) {
  if (input.dedupKey) {
    await tx.notification.upsert({
      where: { dedupKey: input.dedupKey },
      update: {},
      create: input,
    });
    return;
  }
  await tx.notification.create({ data: input });
}

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * People @-mentioned in a comment, matched by full name (so "@Ada Lovelace"
 * works) and not only by a single word. Longer names are matched first and
 * their text is blanked out, so "@Ann Lee" does not also notify a user named "Ann".
 */
export function findMentions<T extends { name: string }>(text: string, people: T[]): T[] {
  const found: T[] = [];
  let rest = text;
  for (const person of [...people].sort((a, b) => b.name.length - a.name.length)) {
    const name = person.name.trim();
    if (!name) continue;
    const pattern = new RegExp(`(^|[\\s(])@${escapeRegExp(name)}(?![\\w])`, "i");
    const match = pattern.exec(rest);
    if (!match) continue;
    found.push(person);
    rest = rest.slice(0, match.index) + " ".repeat(match[0].length) + rest.slice(match.index + match[0].length);
  }
  return found;
}
