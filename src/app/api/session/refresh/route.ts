import { NextRequest, NextResponse } from "next/server";
import { getRoleLandingPath } from "@/lib/auth-helpers";
import {
  buildClearLastContextCookieOptions,
  buildClearSessionCookieOptions,
  buildLastContextCookieOptions,
  buildSessionCookieOptions,
  encodeLastContextCookie,
  LAST_CONTEXT_COOKIE_NAME,
  SESSION_COOKIE_NAME,
  validateSessionAgainstDb,
} from "@/lib/session-cookie";
import {
  decodeSessionToken,
  encodeSessionToken,
  renewSessionUser,
} from "@/services/session.service";

function redirectToInvalidLogin(request: NextRequest): NextResponse {
  const response = NextResponse.redirect(
    new URL("/login?session=invalid", request.url)
  );
  response.headers.set("Cache-Control", "no-store");
  response.cookies.set(SESSION_COOKIE_NAME, "", buildClearSessionCookieOptions());
  response.cookies.set(
    LAST_CONTEXT_COOKIE_NAME,
    "",
    buildClearLastContextCookieOptions()
  );
  return response;
}

export async function GET(request: NextRequest) {
  const rawToken = request.cookies.get(SESSION_COOKIE_NAME)?.value;
  if (!rawToken) {
    return redirectToInvalidLogin(request);
  }

  const decoded = decodeSessionToken(rawToken);
  if (!decoded) {
    return redirectToInvalidLogin(request);
  }

  const liveUser = await validateSessionAgainstDb(decoded);
  if (!liveUser) {
    return redirectToInvalidLogin(request);
  }

  const renewed = renewSessionUser(liveUser);
  const destination =
    renewed.participantType === "attendee"
      ? "/attendee"
      : getRoleLandingPath(renewed.membershipRole);

  const response = NextResponse.redirect(new URL(destination, request.url));
  response.headers.set("Cache-Control", "no-store");
  response.cookies.set(
    SESSION_COOKIE_NAME,
    encodeSessionToken(renewed),
    buildSessionCookieOptions()
  );
  response.cookies.set(
    LAST_CONTEXT_COOKIE_NAME,
    encodeLastContextCookie(renewed.participantId, renewed.trackedCommitteeId),
    buildLastContextCookieOptions()
  );
  return response;
}
