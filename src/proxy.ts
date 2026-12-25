import { NextRequest, NextResponse } from "next/server";
import { isOperationalRole } from "@/lib/auth-helpers";
import { sanitizeNextPath } from "@/lib/checkin-url";
import {
  EVENTS_HOST_HEADER,
  getConfiguredPortalOrigin,
  isEventsHostname,
  isPortalHostname,
  resolveConfiguredEventsOrigin,
} from "@/lib/events-routing";
import {
  buildClearSessionCookieOptions,
  buildSessionCookieOptions,
  SESSION_COOKIE_NAME,
} from "@/lib/session-cookie";
import { MAIN_LEADERBOARDS_URL, MAIN_SITE_URL } from "@/lib/url";
import {
  decodeSessionToken,
  encodeSessionToken,
  renewSessionUser,
} from "@/services/session.service";
import type { SessionUser } from "@/types";

const AUTH_PAGES = new Set([
  "/login",
  "/access",
  "/member/access",
  "/attendee/access",
]);

function getLandingDestination(sessionUser: SessionUser): string {
  if (sessionUser.participantType === "attendee") {
    return "/attendee";
  }
  if (sessionUser.membershipRole && isOperationalRole(sessionUser.membershipRole)) {
    return "/hr";
  }
  return "/member";
}

function isMemberPortalPath(pathname: string): boolean {
  return (
    (pathname === "/member" || pathname.startsWith("/member/")) &&
    pathname !== "/member/access"
  );
}

function isAttendeePortalPath(pathname: string): boolean {
  return (
    (pathname === "/attendee" || pathname.startsWith("/attendee/")) &&
    pathname !== "/attendee/access"
  );
}

function isHrPortalPath(pathname: string): boolean {
  return pathname === "/hr" || pathname.startsWith("/hr/");
}

function isEventsAdminPath(pathname: string): boolean {
  return pathname === "/events-admin" || pathname.startsWith("/events-admin/");
}

function isPortalOnlyPath(pathname: string): boolean {
  return (
    AUTH_PAGES.has(pathname) ||
    pathname === "/checkin" ||
    isEventsAdminPath(pathname) ||
    isMemberPortalPath(pathname) ||
    isAttendeePortalPath(pathname) ||
    isHrPortalPath(pathname)
  );
}

function getRequestHost(request: NextRequest): string {
  return (
    request.headers.get("x-forwarded-host") ||
    request.headers.get("host") ||
    request.nextUrl.hostname
  );
}

export function proxy(request: NextRequest) {
  const { pathname, searchParams, search } = request.nextUrl;
  const requestHost = getRequestHost(request);

  // Dedicated events subdomain (e.g. events.embs.ieeecusb.org):
  // Serves public event pages at `/<slug>/*` by internally rewriting to `/e/<slug>/*`.
  if (isEventsHostname(requestHost)) {
    if (pathname === "/" || pathname === "/e" || pathname === "/e/") {
      return NextResponse.redirect(MAIN_SITE_URL);
    }

    if (pathname === "/leaderboards" || pathname.startsWith("/leaderboards/")) {
      return NextResponse.redirect(MAIN_LEADERBOARDS_URL);
    }

    if (pathname.startsWith("/e/")) {
      const canonicalPath = pathname.slice(2);
      return NextResponse.redirect(
        new URL(`${canonicalPath}${search}`, request.url),
        308
      );
    }

    if (isPortalOnlyPath(pathname)) {
      return NextResponse.redirect(
        new URL(`${pathname}${search}`, getConfiguredPortalOrigin())
      );
    }

    const requestHeaders = new Headers(request.headers);
    requestHeaders.set(EVENTS_HOST_HEADER, "1");
    const rewriteUrl = request.nextUrl.clone();
    rewriteUrl.pathname = `/e${pathname}`;
    return NextResponse.rewrite(rewriteUrl, {
      request: { headers: requestHeaders },
    });
  }

  const rawToken = request.cookies.get(SESSION_COOKIE_NAME)?.value;
  const sessionUser = rawToken ? decodeSessionToken(rawToken) : null;

  const clearCookie = (response: NextResponse) => {
    response.cookies.set(
      SESSION_COOKIE_NAME,
      "",
      buildClearSessionCookieOptions()
    );
    return response;
  };

  const attachSessionCookie = (response: NextResponse) => {
    if (sessionUser) {
      const renewed = renewSessionUser(sessionUser);
      response.cookies.set(
        SESSION_COOKIE_NAME,
        encodeSessionToken(renewed),
        buildSessionCookieOptions()
      );
    } else if (rawToken) {
      clearCookie(response);
    }
    return response;
  };

  // On the portal host, redirect public `/e/*` links to the dedicated events
  // subdomain once EVENTS_ORIGIN is configured — EXCEPT organizer draft previews
  // (`?preview=1`), which stay on portal so the host-only session cookie works.
  if (
    isPortalHostname(requestHost) &&
    (pathname === "/e" || pathname.startsWith("/e/"))
  ) {
    const configuredEventsOrigin = resolveConfiguredEventsOrigin();
    if (configuredEventsOrigin && searchParams.get("preview") !== "1") {
      if (pathname === "/e" || pathname === "/e/") {
        return NextResponse.redirect(MAIN_SITE_URL);
      }
      const targetPath = pathname.slice(2);
      return NextResponse.redirect(
        new URL(`${targetPath}${search}`, configuredEventsOrigin),
        308
      );
    }
    return attachSessionCookie(NextResponse.next());
  }

  // Root "/" is login-gated: send authenticated users to their dashboard, otherwise /login
  if (pathname === "/") {
    const destination = sessionUser
      ? getLandingDestination(sessionUser)
      : "/login";
    return attachSessionCookie(
      NextResponse.redirect(new URL(destination, request.url))
    );
  }

  // Legacy portal leaderboard routes redirect to the main website leaderboards
  if (pathname === "/leaderboards" || pathname.startsWith("/leaderboards/")) {
    return NextResponse.redirect(MAIN_LEADERBOARDS_URL);
  }

  // If visiting login/access page while already authenticated:
  // If explicitly bounced with ?session=invalid, clear the stale cookie to prevent redirect loops.
  if (AUTH_PAGES.has(pathname)) {
    if (searchParams.get("session") === "invalid") {
      const response = NextResponse.next();
      return rawToken ? clearCookie(response) : response;
    }
    if (sessionUser) {
      const safeNext = sanitizeNextPath(searchParams.get("next"));
      const destination = safeNext ?? getLandingDestination(sessionUser);
      return attachSessionCookie(
        NextResponse.redirect(new URL(destination, request.url))
      );
    }
    return attachSessionCookie(NextResponse.next());
  }

  // QR Check-In Deep-Link Guard — preserve scanned code across login
  if (pathname === "/checkin") {
    if (!sessionUser) {
      const fullPath = `${pathname}${request.nextUrl.search}`;
      const loginUrl = new URL("/login", request.url);
      loginUrl.searchParams.set("next", fullPath);
      return attachSessionCookie(NextResponse.redirect(loginUrl));
    }
    return attachSessionCookie(NextResponse.next());
  }

  // Events Workspace Guard — preserve scanned QR attendee URL across login
  if (isEventsAdminPath(pathname)) {
    if (!sessionUser) {
      const fullPath = `${pathname}${request.nextUrl.search}`;
      const loginUrl = new URL("/login", request.url);
      loginUrl.searchParams.set("next", fullPath);
      return attachSessionCookie(NextResponse.redirect(loginUrl));
    }
    return attachSessionCookie(NextResponse.next());
  }

  // Member Portal Guard
  if (isMemberPortalPath(pathname)) {
    if (!sessionUser) {
      return attachSessionCookie(
        NextResponse.redirect(new URL("/login", request.url))
      );
    }
    if (sessionUser.participantType !== "member") {
      return attachSessionCookie(
        NextResponse.redirect(new URL("/attendee", request.url))
      );
    }
    if (
      sessionUser.membershipRole &&
      isOperationalRole(sessionUser.membershipRole) &&
      sessionUser.membershipRole !== "committee_head" &&
      sessionUser.membershipRole !== "hr_member"
    ) {
      return attachSessionCookie(
        NextResponse.redirect(new URL("/hr", request.url))
      );
    }
    return attachSessionCookie(NextResponse.next());
  }

  // Attendee Portal Guard
  if (isAttendeePortalPath(pathname)) {
    if (!sessionUser) {
      return attachSessionCookie(
        NextResponse.redirect(new URL("/login", request.url))
      );
    }
    if (sessionUser.participantType !== "attendee") {
      return attachSessionCookie(
        NextResponse.redirect(
          new URL(getLandingDestination(sessionUser), request.url)
        )
      );
    }
    return attachSessionCookie(NextResponse.next());
  }

  // HR Portal Guard — fail closed unless membershipRole is an operational role
  if (isHrPortalPath(pathname)) {
    if (!sessionUser) {
      return attachSessionCookie(
        NextResponse.redirect(new URL("/login", request.url))
      );
    }
    if (sessionUser.participantType !== "member") {
      return attachSessionCookie(
        NextResponse.redirect(new URL("/attendee", request.url))
      );
    }
    if (
      !sessionUser.membershipRole ||
      (!isOperationalRole(sessionUser.membershipRole) &&
        !sessionUser.instructedCommitteeId)
    ) {
      return attachSessionCookie(
        NextResponse.redirect(new URL("/member", request.url))
      );
    }
    return attachSessionCookie(NextResponse.next());
  }

  return attachSessionCookie(NextResponse.next());
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|api/|favicon\\.ico|robots\\.txt|sitemap\\.xml|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|css|js|map|woff|woff2|ttf|eot)$).*)",
  ],
};
