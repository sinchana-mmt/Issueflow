import { redirect } from "next/navigation";

export default async function LegacyRedirect({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  const mine = params.mine === "1" ? "?mine=1" : "";
  redirect(`/issues${mine}`);
}
