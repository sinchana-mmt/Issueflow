import { AppError } from "@/lib/errors";
import { rateLimitShare } from "@/lib/rate-limit";
import { errorResponse } from "@/server/http";
import { shareUpload } from "@/server/share";

export async function POST(request: Request, context: { params: Promise<{ token: string; issueId: string }> }) {
  try {
    const { token, issueId } = await context.params;
    rateLimitShare(request, "share-upload", token, 20, 10 * 60 * 1000);
    const form = await request.formData();
    const file = form.get("file");
    const authorName = String(form.get("authorName") || "");
    if (!(file instanceof File)) throw new AppError(400, "VALIDATION_ERROR", "Choose a file to upload");
    return Response.json({ success: true, data: await shareUpload(token, issueId, file, authorName) });
  } catch (error) {
    return errorResponse(error);
  }
}
