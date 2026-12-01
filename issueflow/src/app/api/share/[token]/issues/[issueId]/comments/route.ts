import { rateLimit } from "@/lib/rate-limit";
import { errorResponse, readJson } from "@/server/http";
import { shareComment } from "@/server/share";

export async function POST(request: Request, context: { params: Promise<{ token: string; issueId: string }> }) {
  try {
    const { token, issueId } = await context.params;
    rateLimit(`share-comment:${token}`, 30, 10 * 60 * 1000);
    const body = await readJson(request);
    return Response.json({ success: true, data: await shareComment(token, issueId, body) });
  } catch (error) {
    return errorResponse(error);
  }
}
