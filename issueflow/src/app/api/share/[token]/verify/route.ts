import { NextResponse } from "next/server";
import { runtimeEnv } from "@/lib/env";
import { rateLimitShare } from "@/lib/rate-limit";
import { errorResponse, readJson } from "@/server/http";
import { verifyShareVisitor } from "@/server/share";

export async function POST(request: Request, context: { params: Promise<{ token: string }> }) {
  try {
    const { token } = await context.params;
    // Guards against guessing an email or code: a handful of tries per visitor, then wait.
    rateLimitShare(request, "share-verify", token, 10, 10 * 60 * 1000);
    const body = await readJson(request);
    const { cookieName, cookieValue } = await verifyShareVisitor(token, body);
    const response = NextResponse.json({ success: true, data: { verified: true }, message: "Verified" });
    response.cookies.set(cookieName, cookieValue, {
      httpOnly: true,
      sameSite: "lax",
      // Secure cookies are dropped by browsers on plain http, so this follows
      // the public address in BETTER_AUTH_URL rather than NODE_ENV.
      secure: runtimeEnv.secureCookies(),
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
