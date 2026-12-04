import { NextResponse } from "next/server";
import { rateLimit } from "@/lib/rate-limit";
import { shareRecipientSchema, parseBody } from "@/lib/validators";
import { errorResponse, readJson } from "@/server/http";
import { verifyShareRecipient } from "@/server/share";

export async function POST(request: Request, context: { params: Promise<{ token: string }> }) {
  try {
    const { token } = await context.params;
    // Guards against guessing which email is on the list — a handful of tries,
    // then wait, same budget as the comment/upload endpoints on this link.
    rateLimit(`share-verify:${token}`, 10, 10 * 60 * 1000);
    const body = await readJson(request);
    const { email } = parseBody(shareRecipientSchema, body);
    const { cookieName, cookieValue } = await verifyShareRecipient(token, email);
    const response = NextResponse.json({ success: true, data: { verified: true }, message: "Verified" });
    response.cookies.set(cookieName, cookieValue, {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      // Must reach both /share/[token] (the page) and /api/share/[token]/...
      // (comments, uploads, attachment downloads) — those don't share a path
      // prefix, so this can't be scoped narrower than the whole site. The
      // cookie name already embeds this link's token hash, so it can't be
      // replayed against any other link.
      path: "/",
      maxAge: 60 * 60 * 24 * 7,
    });
    return response;
  } catch (error) {
    return errorResponse(error);
  }
}
