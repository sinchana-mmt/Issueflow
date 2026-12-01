import { prisma } from "../src/lib/prisma";

const legacyRole: Record<string, string> = {
  USER: "HANDLER",
  MEMBER: "HANDLER",
  MANAGER: "ADMIN",
};

async function main() {
  const users = await prisma.user.findMany({ select: { id: true, role: true } });
  for (const user of users) {
    const role = legacyRole[user.role];
    if (role) await prisma.user.update({ where: { id: user.id }, data: { role } });
  }
  console.log("Legacy roles mapped. Passwords were not changed.");
}

main()
  .catch((error) => {
    console.error(error);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
