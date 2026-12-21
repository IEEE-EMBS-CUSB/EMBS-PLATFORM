import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { proxy } from "@/proxy";
import { SESSION_COOKIE_NAME } from "@/lib/session-cookie";
import {
  createSessionForMember,
  encodeSessionToken,
  SESSION_DURATION_SECONDS,
} from "@/services/session.service";

function makeMemberToken(role: string = "member", id = "mem-1", personId = `person-${id}`) {
  const session = createSessionForMember({
    id,
    personId,
    fullName: "Test User",
    role,
  });
  return encodeSessionToken(session);
}

describe("Next.js session proxy", () => {
  it("redirects returning authenticated users away from /login straight to their dashboard", () => {
    const memberToken = makeMemberToken("member", "mem-101");
    const memberReq = new NextRequest("http://localhost:3000/login", {
      headers: { cookie: `${SESSION_COOKIE_NAME}=${memberToken}` },
    });
    const memberRes = proxy(memberReq);
    expect(memberRes.status).toBe(307);
    expect(memberRes.headers.get("location")).toBe("http://localhost:3000/member");
    expect(memberRes.headers.get("set-cookie")).toContain(
      `Max-Age=${SESSION_DURATION_SECONDS}`
    );

    const attendeeToken = makeMemberToken("attendee", "att-201");
    const attendeeReq = new NextRequest("http://localhost:3000/login", {
      headers: { cookie: `${SESSION_COOKIE_NAME}=${attendeeToken}` },
    });
    const attendeeRes = proxy(attendeeReq);
    expect(attendeeRes.status).toBe(307);
    expect(attendeeRes.headers.get("location")).toBe("http://localhost:3000/attendee");
  });

  it("clears cookie and allows /login?session=invalid to render without redirecting in a loop", () => {
    const memberToken = makeMemberToken("member", "mem-101");
    const req = new NextRequest("http://localhost:3000/login?session=invalid", {
      headers: { cookie: `${SESSION_COOKIE_NAME}=${memberToken}` },
    });
    const res = proxy(req);
    expect(res.status).toBe(200);
    expect(res.headers.get("location")).toBeNull();
    expect(res.headers.get("set-cookie")).toContain("Max-Age=0");
  });

  it("rejects and clears forged unsigned cookies on protected portals", () => {
    const forgedPayload = Buffer.from(
      JSON.stringify({
        sid: "forged",
        pid: "admin-1",
        did: "admin",
        name: "Attacker",
        role: "member",
        mrole: "master_admin",
        kv: 1,
        iat: new Date().toISOString(),
        exp: new Date(Date.now() + 86_400_000).toISOString(),
      }),
      "utf8"
    ).toString("base64url");

    const res = proxy(
      new NextRequest("http://localhost:3000/hr", {
        headers: { cookie: `${SESSION_COOKIE_NAME}=${forgedPayload}` },
      })
    );
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toBe("http://localhost:3000/login");
    expect(res.headers.get("set-cookie")).toContain("Max-Age=0");
  });

  it("redirects unauthenticated visitors on protected portals to /login", () => {
    const memberRes = proxy(
      new NextRequest("http://localhost:3000/member/performance")
    );
    expect(memberRes.status).toBe(307);
    expect(memberRes.headers.get("location")).toBe("http://localhost:3000/login");

    const attendeeRes = proxy(
      new NextRequest("http://localhost:3000/attendee/assignments")
    );
    expect(attendeeRes.status).toBe(307);
    expect(attendeeRes.headers.get("location")).toBe("http://localhost:3000/login");

    const hrRes = proxy(new NextRequest("http://localhost:3000/hr"));
    expect(hrRes.status).toBe(307);
    expect(hrRes.headers.get("location")).toBe("http://localhost:3000/login");
  });

  it("enforces member/attendee portal isolation by redirecting cross-role access", () => {
    const attendeeToken = makeMemberToken("attendee", "att-201");
    const crossMemberRes = proxy(
      new NextRequest("http://localhost:3000/member/tasks", {
        headers: { cookie: `${SESSION_COOKIE_NAME}=${attendeeToken}` },
      })
    );
    expect(crossMemberRes.status).toBe(307);
    expect(crossMemberRes.headers.get("location")).toBe("http://localhost:3000/attendee");

    const crossHrRes = proxy(
      new NextRequest("http://localhost:3000/hr", {
        headers: { cookie: `${SESSION_COOKIE_NAME}=${attendeeToken}` },
      })
    );
    expect(crossHrRes.status).toBe(307);
    expect(crossHrRes.headers.get("location")).toBe("http://localhost:3000/attendee");

    const memberToken = makeMemberToken("member", "mem-101");
    const crossAttendeeRes = proxy(
      new NextRequest("http://localhost:3000/attendee/assignments", {
        headers: { cookie: `${SESSION_COOKIE_NAME}=${memberToken}` },
      })
    );
    expect(crossAttendeeRes.status).toBe(307);
    expect(crossAttendeeRes.headers.get("location")).toBe("http://localhost:3000/member");
  });

  it("allows authenticated visits and renews the sliding session cookie", () => {
    const memberToken = makeMemberToken("member", "mem-101");
    const res = proxy(
      new NextRequest("http://localhost:3000/member", {
        headers: { cookie: `${SESSION_COOKIE_NAME}=${memberToken}` },
      })
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("set-cookie")).toContain(
      `Max-Age=${SESSION_DURATION_SECONDS}`
    );
  });

  it("redirects operational roles directly to /hr from /member and /login", () => {
    const directorToken = makeMemberToken("director", "dir-1");

    const memberRes = proxy(
      new NextRequest("http://localhost:3000/member", {
        headers: { cookie: `${SESSION_COOKIE_NAME}=${directorToken}` },
      })
    );
    expect(memberRes.status).toBe(307);
    expect(memberRes.headers.get("location")).toBe("http://localhost:3000/hr");

    const loginRes = proxy(
      new NextRequest("http://localhost:3000/login", {
        headers: { cookie: `${SESSION_COOKIE_NAME}=${directorToken}` },
      })
    );
    expect(loginRes.status).toBe(307);
    expect(loginRes.headers.get("location")).toBe("http://localhost:3000/hr");

    const hrRes = proxy(
      new NextRequest("http://localhost:3000/hr", {
        headers: { cookie: `${SESSION_COOKIE_NAME}=${directorToken}` },
      })
    );
    expect(hrRes.status).toBe(200);
  });

  it("allows committee_head to switch between /hr (leader view) and /member (member view)", () => {
    const headToken = makeMemberToken("committee_head", "head-1");

    // Default landing from /login remains /hr
    const loginRes = proxy(
      new NextRequest("http://localhost:3000/login", {
        headers: { cookie: `${SESSION_COOKIE_NAME}=${headToken}` },
      })
    );
    expect(loginRes.status).toBe(307);
    expect(loginRes.headers.get("location")).toBe("http://localhost:3000/hr");

    // Can access /hr
    const hrRes = proxy(
      new NextRequest("http://localhost:3000/hr", {
        headers: { cookie: `${SESSION_COOKIE_NAME}=${headToken}` },
      })
    );
    expect(hrRes.status).toBe(200);

    // Can ALSO switch into /member and /member/tasks to see assignments given to heads
    const memberRes = proxy(
      new NextRequest("http://localhost:3000/member/tasks", {
        headers: { cookie: `${SESSION_COOKIE_NAME}=${headToken}` },
      })
    );
    expect(memberRes.status).toBe(200);
    expect(memberRes.headers.get("location")).toBeNull();
  });

  it("allows hr_member to access both /hr and /member personal-work routes", () => {
    const hrMemberToken = makeMemberToken("hr_member", "hr-mem-1");

    const loginRes = proxy(
      new NextRequest("http://localhost:3000/login", {
        headers: { cookie: `${SESSION_COOKIE_NAME}=${hrMemberToken}` },
      })
    );
    expect(loginRes.status).toBe(307);
    expect(loginRes.headers.get("location")).toBe("http://localhost:3000/hr");

    const hrRes = proxy(
      new NextRequest("http://localhost:3000/hr", {
        headers: { cookie: `${SESSION_COOKIE_NAME}=${hrMemberToken}` },
      })
    );
    expect(hrRes.status).toBe(200);

    const personalRes = proxy(
      new NextRequest("http://localhost:3000/member/tasks", {
        headers: { cookie: `${SESSION_COOKIE_NAME}=${hrMemberToken}` },
      })
    );
    expect(personalRes.status).toBe(200);
    expect(personalRes.headers.get("location")).toBeNull();
  });

  it("preserves QR check-in code across login redirect and blocks open redirects", () => {
    // Unauthenticated QR scan redirects to /login with encoded next param
    const unauthCheckin = proxy(
      new NextRequest("http://localhost:3000/checkin?code=847291")
    );
    expect(unauthCheckin.status).toBe(307);
    expect(unauthCheckin.headers.get("location")).toBe(
      "http://localhost:3000/login?next=%2Fcheckin%3Fcode%3D847291"
    );

    // Authenticated QR scan passes through to /checkin
    const memberToken = makeMemberToken("member", "mem-101");
    const authCheckin = proxy(
      new NextRequest("http://localhost:3000/checkin?code=847291", {
        headers: { cookie: `${SESSION_COOKIE_NAME}=${memberToken}` },
      })
    );
    expect(authCheckin.status).toBe(200);

    // Authenticated user hitting /login?next=/checkin?code=847291 goes straight to /checkin
    const authLoginNext = proxy(
      new NextRequest(
        "http://localhost:3000/login?next=%2Fcheckin%3Fcode%3D847291",
        {
          headers: { cookie: `${SESSION_COOKIE_NAME}=${memberToken}` },
        }
      )
    );
    expect(authLoginNext.status).toBe(307);
    expect(authLoginNext.headers.get("location")).toBe(
      "http://localhost:3000/checkin?code=847291"
    );

    // Open redirect attempt is ignored and falls back to member dashboard
    const evilNext = proxy(
      new NextRequest("http://localhost:3000/login?next=https%3A%2F%2Fevil.com", {
        headers: { cookie: `${SESSION_COOKIE_NAME}=${memberToken}` },
      })
    );
    expect(evilNext.status).toBe(307);
    expect(evilNext.headers.get("location")).toBe("http://localhost:3000/member");
  });

  it("fails closed on /hr when membershipRole is member or undefined", () => {
    const memberToken = makeMemberToken("member", "mem-1");
    const hrRes = proxy(
      new NextRequest("http://localhost:3000/hr", {
        headers: { cookie: `${SESSION_COOKIE_NAME}=${memberToken}` },
      })
    );
    expect(hrRes.status).toBe(307);
    expect(hrRes.headers.get("location")).toBe("http://localhost:3000/member");

    // Token with undefined membershipRole must ALSO be blocked from /hr
    const noRoleToken = encodeSessionToken({
      sessionId: "sess-no-role",
      personId: "person-no-role",
      participantId: "mem-no-role",
      displayId: "M999",
      fullName: "No Role",
      participantType: "member",
      keyVersion: 2,
      issuedAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
    });
    const noRoleHrRes = proxy(
      new NextRequest("http://localhost:3000/hr", {
        headers: { cookie: `${SESSION_COOKIE_NAME}=${noRoleToken}` },
      })
    );
    expect(noRoleHrRes.status).toBe(307);
    expect(noRoleHrRes.headers.get("location")).toBe("http://localhost:3000/member");
  });

  it("preserves /events-admin QR attendee deep-links across login redirects and allows authenticated visits", () => {
    const unauthScan = proxy(
      new NextRequest(
        "http://localhost:3000/events-admin/cubes-2026/attendees/reg-123"
      )
    );
    expect(unauthScan.status).toBe(307);
    expect(unauthScan.headers.get("location")).toBe(
      "http://localhost:3000/login?next=%2Fevents-admin%2Fcubes-2026%2Fattendees%2Freg-123"
    );

    const memberToken = makeMemberToken("member", "mem-staff-1");
    const authScan = proxy(
      new NextRequest(
        "http://localhost:3000/events-admin/cubes-2026/attendees/reg-123",
        {
          headers: { cookie: `${SESSION_COOKIE_NAME}=${memberToken}` },
        }
      )
    );
    expect(authScan.status).toBe(200);
  });

  it("gates root / to /login when unauthenticated and to the user dashboard when authenticated", () => {
    const unauthRoot = proxy(new NextRequest("http://localhost:3000/"));
    expect(unauthRoot.status).toBe(307);
    expect(unauthRoot.headers.get("location")).toBe("http://localhost:3000/login");

    const memberToken = makeMemberToken("member", "mem-101");
    const memberRoot = proxy(
      new NextRequest("http://localhost:3000/", {
        headers: { cookie: `${SESSION_COOKIE_NAME}=${memberToken}` },
      })
    );
    expect(memberRoot.status).toBe(307);
    expect(memberRoot.headers.get("location")).toBe("http://localhost:3000/member");
    expect(memberRoot.headers.get("set-cookie")).toContain(
      `Max-Age=${SESSION_DURATION_SECONDS}`
    );

    const hrToken = makeMemberToken("hr_admin", "hr-1");
    const hrRoot = proxy(
      new NextRequest("http://localhost:3000/", {
        headers: { cookie: `${SESSION_COOKIE_NAME}=${hrToken}` },
      })
    );
    expect(hrRoot.status).toBe(307);
    expect(hrRoot.headers.get("location")).toBe("http://localhost:3000/hr");

    const attendeeToken = makeMemberToken("attendee", "att-201");
    const attendeeRoot = proxy(
      new NextRequest("http://localhost:3000/", {
        headers: { cookie: `${SESSION_COOKIE_NAME}=${attendeeToken}` },
      })
    );
    expect(attendeeRoot.status).toBe(307);
    expect(attendeeRoot.headers.get("location")).toBe("http://localhost:3000/attendee");
  });

  it("redirects legacy /leaderboards routes to https://embs.ieeecusb.org/leaderboards", () => {
    const rootLeaderboard = proxy(
      new NextRequest("http://localhost:3000/leaderboards")
    );
    expect(rootLeaderboard.status).toBe(307);
    expect(rootLeaderboard.headers.get("location")).toBe(
      "https://embs.ieeecusb.org/leaderboards"
    );

    const committeeLeaderboard = proxy(
      new NextRequest("http://localhost:3000/leaderboards/committees/ai-and-machine-learning")
    );
    expect(committeeLeaderboard.status).toBe(307);
    expect(committeeLeaderboard.headers.get("location")).toBe(
      "https://embs.ieeecusb.org/leaderboards"
    );

    const historyLeaderboard = proxy(
      new NextRequest("http://localhost:3000/leaderboards/history")
    );
    expect(historyLeaderboard.status).toBe(307);
    expect(historyLeaderboard.headers.get("location")).toBe(
      "https://embs.ieeecusb.org/leaderboards"
    );
  });

  describe("events.embs.ieeecusb.org host-based routing", () => {
    it("rewrites root-level event slugs on events.embs.ieeecusb.org to /e/* and sets x-events-host header", () => {
      const res = proxy(
        new NextRequest("https://events.embs.ieeecusb.org/focus/register", {
          headers: { host: "events.embs.ieeecusb.org" },
        })
      );
      expect(res.status).toBe(200);
      expect(res.headers.get("x-middleware-rewrite")).toBe(
        "https://events.embs.ieeecusb.org/e/focus/register"
      );
      expect(res.headers.get("x-middleware-request-x-events-host")).toBe("1");

      const ticketRes = proxy(
        new NextRequest(
          "https://events.embs.ieeecusb.org/focus/ticket/reg-99?t=tok-123",
          {
            headers: { host: "events.embs.ieeecusb.org" },
          }
        )
      );
      expect(ticketRes.status).toBe(200);
      expect(ticketRes.headers.get("x-middleware-rewrite")).toBe(
        "https://events.embs.ieeecusb.org/e/focus/ticket/reg-99?t=tok-123"
      );
    });

    it("canonicalizes /e/* on events.embs.ieeecusb.org by 308 redirecting to /*", () => {
      const res = proxy(
        new NextRequest(
          "https://events.embs.ieeecusb.org/e/focus/register?ref=qr",
          {
            headers: { host: "events.embs.ieeecusb.org" },
          }
        )
      );
      expect(res.status).toBe(308);
      expect(res.headers.get("location")).toBe(
        "https://events.embs.ieeecusb.org/focus/register?ref=qr"
      );
    });

    it("redirects root / and portal-only paths on events.embs.ieeecusb.org to the right domains", () => {
      const rootRes = proxy(
        new NextRequest("https://events.embs.ieeecusb.org/", {
          headers: { host: "events.embs.ieeecusb.org" },
        })
      );
      expect(rootRes.status).toBe(307);
      expect(rootRes.headers.get("location")).toBe("https://embs.ieeecusb.org/");

      const loginRes = proxy(
        new NextRequest("https://events.embs.ieeecusb.org/login", {
          headers: { host: "events.embs.ieeecusb.org" },
        })
      );
      expect(loginRes.status).toBe(307);
      expect(loginRes.headers.get("location")).toBe(
        "https://portal.embs.ieeecusb.org/login"
      );

      const adminRes = proxy(
        new NextRequest(
          "https://events.embs.ieeecusb.org/events-admin/focus/attendees/reg-1?scan=1",
          {
            headers: { host: "events.embs.ieeecusb.org" },
          }
        )
      );
      expect(adminRes.status).toBe(307);
      expect(adminRes.headers.get("location")).toBe(
        "https://portal.embs.ieeecusb.org/events-admin/focus/attendees/reg-1?scan=1"
      );
    });

    it("redirects portal.embs.ieeecusb.org/e/* to events.embs.ieeecusb.org/* when EVENTS_ORIGIN is set, except ?preview=1", () => {
      const prev = process.env.EVENTS_ORIGIN;
      try {
        process.env.EVENTS_ORIGIN = "https://events.embs.ieeecusb.org";

        const publicRes = proxy(
          new NextRequest(
            "https://portal.embs.ieeecusb.org/e/focus/register?utm=ig",
            {
              headers: { host: "portal.embs.ieeecusb.org" },
            }
          )
        );
        expect(publicRes.status).toBe(308);
        expect(publicRes.headers.get("location")).toBe(
          "https://events.embs.ieeecusb.org/focus/register?utm=ig"
        );

        // Organizer draft preview stays on portal.embs.ieeecusb.org so the host-only session cookie works
        const adminToken = makeMemberToken("master_admin", "admin-1");
        const previewRes = proxy(
          new NextRequest(
            "https://portal.embs.ieeecusb.org/e/focus/register?preview=1",
            {
              headers: {
                host: "portal.embs.ieeecusb.org",
                cookie: `${SESSION_COOKIE_NAME}=${adminToken}`,
              },
            }
          )
        );
        expect(previewRes.status).toBe(200);
        expect(previewRes.headers.get("location")).toBeNull();
        expect(previewRes.headers.get("set-cookie")).toContain(
          `Max-Age=${SESSION_DURATION_SECONDS}`
        );

        // Localhost / preview deployments stay single-host on /e/*
        const localRes = proxy(
          new NextRequest("http://localhost:3000/e/focus/register")
        );
        expect(localRes.status).toBe(200);
        expect(localRes.headers.get("location")).toBeNull();
      } finally {
        if (prev === undefined) {
          delete process.env.EVENTS_ORIGIN;
        } else {
          process.env.EVENTS_ORIGIN = prev;
        }
      }
    });

    it("keeps portal.embs.ieeecusb.org/e/* working when EVENTS_ORIGIN is unset", () => {
      const prev = process.env.EVENTS_ORIGIN;
      const prevPublic = process.env.NEXT_PUBLIC_EVENTS_ORIGIN;
      try {
        delete process.env.EVENTS_ORIGIN;
        delete process.env.NEXT_PUBLIC_EVENTS_ORIGIN;

        const res = proxy(
          new NextRequest("https://portal.embs.ieeecusb.org/e/focus/register", {
            headers: { host: "portal.embs.ieeecusb.org" },
          })
        );
        expect(res.status).toBe(200);
        expect(res.headers.get("location")).toBeNull();
      } finally {
        if (prev === undefined) delete process.env.EVENTS_ORIGIN;
        else process.env.EVENTS_ORIGIN = prev;
        if (prevPublic === undefined) delete process.env.NEXT_PUBLIC_EVENTS_ORIGIN;
        else process.env.NEXT_PUBLIC_EVENTS_ORIGIN = prevPublic;
      }
    });
  });
});
