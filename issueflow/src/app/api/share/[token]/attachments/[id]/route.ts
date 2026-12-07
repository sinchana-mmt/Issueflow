import { errorResponse } from "@/server/http";
import { shareAttachment } from "@/server/share";

export async function GET(_request: Request, context: { params: Promise<{ token: string; id: string }> }) {
  try {
    const { token, id } = await context.params;
    const { file, bytes } = await shareAttachment(token, id);
    const filename = file.fileName.replace(/["\r\n]/g, "");
    return new Response(Buffer.from(bytes), {
      headers: {
        "content-type": file.mimeType,
        "content-disposition": `attachment; filename="${filename}"`,
        "x-content-type-options": "nosniff",
        "cache-control": "private, no-store",
      },
    });
  } catch (error) {
    return errorResponse(error);
  }
}
