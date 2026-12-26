import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";
import {
  isValidMonthKey,
  toPublicCommittee,
  toPublicLeaderboardEntry,
  toPublicLeaderSpotlight,
  toPublicHistoryItem,
} from "@/lib/public-leaderboard-api";
import {
  GET as getLeaderboards,
  OPTIONS as optionsLeaderboards,
} from "@/app/api/public/leaderboards/route";
import {
  GET as getCommitteeStandings,
  OPTIONS as optionsCommitteeStandings,
} from "@/app/api/public/leaderboards/committees/[slug]/route";
import {
  GET as getHistory,
  OPTIONS as optionsHistory,
} from "@/app/api/public/leaderboards/history/route";

const FORBIDDEN_INTERNAL_KEYS = new Set([
  "id",
  "memberId",
  "personId",
  "membershipId",
  "displayId",
  "committeeId",
  "trackId",
  "seasonId",
  "email",
  "phone",
  "phoneNumber",
  "passwordHash",
  "role",
  "membershipRole",
  "status",
  "publishedBy",
  "createdBy",
  "isPublished",
  "isWarning",
  "internalNote",
  "internalNotes",
  "notes",
  "feedbackNotes",
  "settingsJson",
  "snapshotJson",
]);

function collectAllKeys(value: unknown, found = new Set<string>()): Set<string> {
  if (Array.isArray(value)) {
    for (const item of value) {
      collectAllKeys(item, found);
    }
    return found;
  }
  if (value && typeof value === "object") {
    for (const [key, nested] of Object.entries(value)) {
      found.add(key);
      collectAllKeys(nested, found);
    }
  }
  return found;
}

function assertStrictlyScrubbed(payload: unknown) {
  const keys = collectAllKeys(payload);
  for (const forbidden of FORBIDDEN_INTERNAL_KEYS) {
    expect(keys.has(forbidden), `Unexpected leaked key: ${forbidden}`).toBe(
      false
    );
  }
  const serialized = JSON.stringify(payload);
  expect(serialized).not.toMatch(/@[a-z0-9.-]+\.[a-z]{2,}/i);
  expect(serialized).not.toMatch(/\+201\d{9}/);
  expect(serialized).not.toMatch(/EMBS-\d{4}-\d+/i);
}

describe("public-leaderboard-api scrubbing helpers", () => {
  it("validates YYYY-MM month keys strictly", () => {
    expect(isValidMonthKey("2026-10")).toBe(true);
    expect(isValidMonthKey("2026-01")).toBe(true);
    expect(isValidMonthKey("2026-12")).toBe(true);
    expect(isValidMonthKey("2026-00")).toBe(false);
    expect(isValidMonthKey("2026-13")).toBe(false);
    expect(isValidMonthKey("26-10")).toBe(false);
    expect(isValidMonthKey("2026-10-01")).toBe(false);
    expect(isValidMonthKey("invalid")).toBe(false);
  });

  it("strips internal IDs, contact details, and HR fields from every public DTO", () => {
    const pollutedCommittee = {
      id: "uuid-comm-1",
      slug: "ai-and-machine-learning",
      name: "AI and Machine Learning",
      shortName: "AI & ML",
      track: "technical" as const,
      trackId: "uuid-track-1",
      trackSlug: "technical",
      trackName: "Technical",
      trackSortOrder: 1,
      description: "Applied machine learning.",
      seasonId: "uuid-season-1",
      email: "head@embs.org",
      phoneNumber: "+201012345678",
      internalNote: "HR only",
    };

    const scrubbedCommittee = toPublicCommittee(pollutedCommittee);
    expect(scrubbedCommittee).toEqual({
      slug: "ai-and-machine-learning",
      name: "AI and Machine Learning",
      shortName: "AI & ML",
      track: "technical",
      trackSlug: "technical",
      trackName: "Technical",
      trackSortOrder: 1,
      description: "Applied machine learning.",
    });
    assertStrictlyScrubbed(scrubbedCommittee);

    const pollutedEntry = {
      rank: 1,
      previousRank: 2,
      memberId: "uuid-member-1",
      personId: "uuid-person-1",
      displayId: "EMBS-2026-001",
      memberName: "Abd Elrahman Mahmoud Gasser Emad Mohamed",
      committeeSlug: "ai-and-machine-learning",
      committeeName: "AI and Machine Learning",
      role: "member",
      monthlyScore: 98,
      email: "member@embs.org",
      phoneNumber: "+201099999999",
      internalNotes: "Secret HR remark",
    };

    const scrubbedEntry = toPublicLeaderboardEntry(pollutedEntry);
    expect(scrubbedEntry).toEqual({
      rank: 1,
      previousRank: 2,
      memberName: "Abd Elrahman Mohamed",
      committeeSlug: "ai-and-machine-learning",
      committeeName: "AI and Machine Learning",
      monthlyScore: 98,
    });
    assertStrictlyScrubbed(scrubbedEntry);

    const pollutedSpotlight = {
      committee: pollutedCommittee,
      month: "2026-10" as const,
      monthLabel: "October 2026",
      leader: {
        memberName: "Mohamed Ahmed Mahmoud El Sayed",
        role: "member",
        monthlyScore: 100,
        email: "top@embs.org",
        memberId: "uuid-member-2",
      },
      leaders: [
        {
          memberName: "Mohamed Ahmed Mahmoud El Sayed",
          role: "member",
          monthlyScore: 100,
          email: "top@embs.org",
          phone: "+201011111111",
        },
        {
          memberName: "Nour Hassan",
          role: "member",
          monthlyScore: 100,
          displayId: "EMBS-2026-002",
        },
      ],
      publishedBy: "uuid-admin-1",
    };

    const scrubbedSpotlight = toPublicLeaderSpotlight(pollutedSpotlight);
    expect(scrubbedSpotlight).toEqual({
      committee: scrubbedCommittee,
      month: "2026-10",
      monthLabel: "October 2026",
      leader: {
        memberName: "Mohamed Ahmed El Sayed",
        monthlyScore: 100,
      },
      leaders: [
        {
          memberName: "Mohamed Ahmed El Sayed",
          monthlyScore: 100,
        },
        {
          memberName: "Nour Hassan",
          monthlyScore: 100,
        },
      ],
    });
    assertStrictlyScrubbed(scrubbedSpotlight);

    const pollutedHistory = {
      month: "2026-10" as const,
      monthLabel: "October 2026",
      publishedAt: "2026-11-01",
      totalRankedMembers: 42,
      committeeCount: 12,
      seasonId: "uuid-season-1",
      publishedBy: "uuid-admin-1",
      status: "published",
    };

    const scrubbedHistory = toPublicHistoryItem(pollutedHistory);
    expect(scrubbedHistory).toEqual({
      month: "2026-10",
      monthLabel: "October 2026",
      publishedAt: "2026-11-01",
      totalRankedMembers: 42,
      committeeCount: 12,
    });
    assertStrictlyScrubbed(scrubbedHistory);
  });
});

describe("GET /api/public/leaderboards", () => {
  it("returns active season label, published monthly #1 leaders per committee, and active committees with strict scrubbing", async () => {
    const request = new NextRequest("http://localhost:3000/api/public/leaderboards");
    const response = await getLeaderboards(request);

    expect(response.status).toBe(200);
    expect(response.headers.get("set-cookie")).toBeNull();
    expect(response.headers.get("cache-control")).toContain("public");

    const body = await response.json();
    expect(typeof body.seasonLabel).toBe("string");
    expect(body.seasonLabel.length).toBeGreaterThan(0);
    expect(body.month).toBe("2026-10");
    expect(body.monthLabel).toBe("October 2026");
    expect(typeof body.publishedAt).toBe("string");
    expect(body.publishedMonths.map((m: { month: string }) => m.month)).toEqual([
      "2026-10",
      "2026-09",
      "2026-08",
    ]);
    expect(body.committees).toHaveLength(12);
    expect(body.leaders).toHaveLength(12);
    for (const spotlight of body.leaders) {
      expect(Array.isArray(spotlight.leaders)).toBe(true);
      if (spotlight.leader) {
        expect(typeof spotlight.leader.memberName).toBe("string");
        expect(typeof spotlight.leader.monthlyScore).toBe("number");
      }
    }

    assertStrictlyScrubbed(body);
  });

  it("supports ?month=YYYY-MM for archived published months and never leaks draft months", async () => {
    const publishedRes = await getLeaderboards(
      new NextRequest("http://localhost:3000/api/public/leaderboards?month=2026-09")
    );
    expect(publishedRes.status).toBe(200);
    const publishedBody = await publishedRes.json();
    expect(publishedBody.month).toBe("2026-09");
    expect(publishedBody.monthLabel).toBe("September 2026");
    expect(publishedBody.leaders).toHaveLength(12);
    assertStrictlyScrubbed(publishedBody);

    const draftRes = await getLeaderboards(
      new NextRequest("http://localhost:3000/api/public/leaderboards?month=2026-11")
    );
    expect(draftRes.status).toBe(200);
    const draftBody = await draftRes.json();
    expect(draftBody.month).toBe("2026-11");
    expect(draftBody.monthLabel).toBeNull();
    expect(draftBody.publishedAt).toBeNull();
    expect(draftBody.leaders).toEqual([]);
    expect(draftBody.committees).toHaveLength(12);
    assertStrictlyScrubbed(draftBody);
  });

  it("returns 400 for malformed month query parameter", async () => {
    const response = await getLeaderboards(
      new NextRequest("http://localhost:3000/api/public/leaderboards?month=2026-99")
    );
    expect(response.status).toBe(400);
    const body = await response.json();
    expect(body.error).toMatch(/YYYY-MM/);
  });
});

describe("GET /api/public/leaderboards/committees/[slug]", () => {
  it("returns published committee standings scrubbed to public fields only", async () => {
    const request = new NextRequest(
      "http://localhost:3000/api/public/leaderboards/committees/ai-and-machine-learning?month=2026-10"
    );
    const response = await getCommitteeStandings(request, {
      params: Promise.resolve({ slug: "ai-and-machine-learning" }),
    });

    expect(response.status).toBe(200);
    expect(response.headers.get("set-cookie")).toBeNull();
    expect(response.headers.get("cache-control")).toContain("public");

    const body = await response.json();
    expect(typeof body.seasonLabel).toBe("string");
    expect(body.month).toBe("2026-10");
    expect(body.monthLabel).toBe("October 2026");
    expect(body.committee.slug).toBe("ai-and-machine-learning");
    expect(body.committee.name).toBe("AI and Machine Learning");
    expect(body.entries.length).toBeGreaterThan(0);
    expect(body.entries.length).toBeLessThanOrEqual(10);
    for (const entry of body.entries) {
      expect(Object.keys(entry).sort()).toEqual([
        "committeeName",
        "committeeSlug",
        "memberName",
        "monthlyScore",
        "previousRank",
        "rank",
      ]);
    }
    assertStrictlyScrubbed(body);
  });

  it("defaults to latest published month when month query parameter is omitted", async () => {
    const request = new NextRequest(
      "http://localhost:3000/api/public/leaderboards/committees/web-development"
    );
    const response = await getCommitteeStandings(request, {
      params: Promise.resolve({ slug: "web-development" }),
    });

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.month).toBe("2026-10");
    expect(body.committee.slug).toBe("web-development");
    assertStrictlyScrubbed(body);
  });

  it("returns 404 for unknown committees and unpublished draft months", async () => {
    const unknownRes = await getCommitteeStandings(
      new NextRequest(
        "http://localhost:3000/api/public/leaderboards/committees/nonexistent-committee"
      ),
      { params: Promise.resolve({ slug: "nonexistent-committee" }) }
    );
    expect(unknownRes.status).toBe(404);

    const draftRes = await getCommitteeStandings(
      new NextRequest(
        "http://localhost:3000/api/public/leaderboards/committees/ai-and-machine-learning?month=2026-11"
      ),
      { params: Promise.resolve({ slug: "ai-and-machine-learning" }) }
    );
    expect(draftRes.status).toBe(404);
  });

  it("returns 400 for malformed month query parameter", async () => {
    const response = await getCommitteeStandings(
      new NextRequest(
        "http://localhost:3000/api/public/leaderboards/committees/ai-and-machine-learning?month=not-a-month"
      ),
      { params: Promise.resolve({ slug: "ai-and-machine-learning" }) }
    );
    expect(response.status).toBe(400);
  });
});

describe("GET /api/public/leaderboards/history", () => {
  it("returns archived published monthly snapshots excluding drafts with strict scrubbing", async () => {
    const response = await getHistory();

    expect(response.status).toBe(200);
    expect(response.headers.get("set-cookie")).toBeNull();
    expect(response.headers.get("cache-control")).toContain("public");

    const body = await response.json();
    expect(typeof body.seasonLabel).toBe("string");
    expect(body.months.map((m: { month: string }) => m.month)).toEqual([
      "2026-10",
      "2026-09",
      "2026-08",
    ]);
    for (const item of body.months) {
      expect(Object.keys(item).sort()).toEqual([
        "committeeCount",
        "month",
        "monthLabel",
        "publishedAt",
        "totalRankedMembers",
      ]);
    }
    assertStrictlyScrubbed(body);
  });
});

describe("CORS headers and OPTIONS preflight on /api/public/*", () => {
  it("restricts CORS headers to allowed public origins on 200, 400, and 404 responses without credentials", async () => {
    const okRes = await getLeaderboards(
      new NextRequest("http://localhost:3000/api/public/leaderboards", {
        headers: { origin: "https://events.embs.ieeecusb.org" },
      })
    );
    const badReqRes = await getLeaderboards(
      new NextRequest("http://localhost:3000/api/public/leaderboards?month=bad", {
        headers: { origin: "https://evil.example.com" },
      })
    );
    const notFoundRes = await getCommitteeStandings(
      new NextRequest(
        "http://localhost:3000/api/public/leaderboards/committees/does-not-exist"
      ),
      { params: Promise.resolve({ slug: "does-not-exist" }) }
    );
    const historyRes = await getHistory();

    expect(okRes.headers.get("access-control-allow-origin")).toBe(
      "https://events.embs.ieeecusb.org"
    );
    expect(badReqRes.headers.get("access-control-allow-origin")).toBe(
      "https://embs.ieeecusb.org"
    );
    expect(notFoundRes.headers.get("access-control-allow-origin")).toBe(
      "https://embs.ieeecusb.org"
    );
    expect(historyRes.headers.get("access-control-allow-origin")).toBe(
      "https://embs.ieeecusb.org"
    );

    for (const res of [okRes, badReqRes, notFoundRes, historyRes]) {
      expect(res.headers.get("vary")).toBe("Origin");
      expect(res.headers.get("access-control-allow-methods")).toBe(
        "GET, OPTIONS"
      );
      expect(res.headers.get("access-control-allow-credentials")).toBeNull();
    }
  });

  it("responds 204 with CORS headers to OPTIONS preflight on all public routes", () => {
    for (const res of [
      optionsLeaderboards(
        new NextRequest("http://localhost:3000/api/public/leaderboards", {
          headers: { origin: "https://embs.ieeecusb.org" },
        })
      ),
      optionsCommitteeStandings(),
      optionsHistory(),
    ]) {
      expect(res.status).toBe(204);
      expect(res.headers.get("access-control-allow-origin")).toBe(
        "https://embs.ieeecusb.org"
      );
      expect(res.headers.get("vary")).toBe("Origin");
      expect(res.headers.get("access-control-allow-methods")).toBe(
        "GET, OPTIONS"
      );
      expect(res.headers.get("access-control-allow-credentials")).toBeNull();
    }
  });
});
