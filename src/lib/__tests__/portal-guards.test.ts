import { describe, expect, it, vi, beforeEach } from "vitest";
import {
  requireAttendeeSession,
  requireHrModule,
  requireMemberSession,
  requireOperationalSession,
} from "@/lib/portal-guards";
import type { SessionUser } from "@/types";
import type { OperationalUserProfile } from "@/services/member.service";

const mockRedirect = vi.fn();
vi.mock("next/navigation", () => ({
  redirect: (path: string) => {
    mockRedirect(path);
    throw new Error(`REDIRECT:${path}`);
  },
}));

let mockSession: SessionUser | null = null;
vi.mock("@/lib/session-cookie", () => ({
  getServerSession: vi.fn(async () => mockSession),
}));

let mockOperationalProfile: OperationalUserProfile | null = null;
vi.mock("@/services/member.service", () => ({
  getOperationalUserProfile: vi.fn(async () => mockOperationalProfile),
}));

describe("portal-guards", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockSession = null;
    mockOperationalProfile = null;
  });

  describe("requireMemberSession", () => {
    it("redirects to /login?session=invalid when no session exists", async () => {
      mockSession = null;
      await expect(requireMemberSession()).rejects.toThrow("REDIRECT:/login?session=invalid");
      expect(mockRedirect).toHaveBeenCalledWith("/login?session=invalid");
    });

    it("redirects to /api/session/refresh when participant is attendee", async () => {
      mockSession = {
        sessionId: "s-1",
        personId: "p-att-1",
        participantId: "att-1",
        displayId: "A001",
        fullName: "Attendee User",
        participantType: "attendee",
        keyVersion: 2,
        issuedAt: new Date().toISOString(),
        expiresAt: new Date().toISOString(),
      };
      await expect(requireMemberSession()).rejects.toThrow("REDIRECT:/api/session/refresh");
      expect(mockRedirect).toHaveBeenCalledWith("/api/session/refresh");
    });

    it("returns session user when valid member session exists", async () => {
      mockSession = {
        sessionId: "s-1",
        personId: "p-mem-1",
        participantId: "mem-1",
        displayId: "M001",
        fullName: "Member User",
        participantType: "member",
        keyVersion: 2,
        issuedAt: new Date().toISOString(),
        expiresAt: new Date().toISOString(),
      };
      const session = await requireMemberSession();
      expect(session.participantId).toBe("mem-1");
    });
  });

  describe("requireAttendeeSession", () => {
    it("redirects to /login?session=invalid when no session exists", async () => {
      mockSession = null;
      await expect(requireAttendeeSession()).rejects.toThrow("REDIRECT:/login?session=invalid");
      expect(mockRedirect).toHaveBeenCalledWith("/login?session=invalid");
    });

    it("redirects to /api/session/refresh when participant is member", async () => {
      mockSession = {
        sessionId: "s-1",
        personId: "p-mem-1",
        participantId: "mem-1",
        displayId: "M001",
        fullName: "Member User",
        participantType: "member",
        keyVersion: 2,
        issuedAt: new Date().toISOString(),
        expiresAt: new Date().toISOString(),
      };
      await expect(requireAttendeeSession()).rejects.toThrow("REDIRECT:/api/session/refresh");
      expect(mockRedirect).toHaveBeenCalledWith("/api/session/refresh");
    });
  });

  describe("requireOperationalSession", () => {
    it("redirects to /login?session=invalid when no session exists", async () => {
      mockSession = null;
      await expect(requireOperationalSession()).rejects.toThrow("REDIRECT:/login?session=invalid");
      expect(mockRedirect).toHaveBeenCalledWith("/login?session=invalid");
    });

    it("redirects to /api/session/refresh when participant is attendee", async () => {
      mockSession = {
        sessionId: "s-1",
        personId: "p-att-1",
        participantId: "att-1",
        displayId: "A001",
        fullName: "Attendee User",
        participantType: "attendee",
        keyVersion: 2,
        issuedAt: new Date().toISOString(),
        expiresAt: new Date().toISOString(),
      };
      await expect(requireOperationalSession()).rejects.toThrow("REDIRECT:/api/session/refresh");
      expect(mockRedirect).toHaveBeenCalledWith("/api/session/refresh");
    });

    it("redirects to /login?session=invalid if operational profile cannot be found", async () => {
      mockSession = {
        sessionId: "s-1",
        personId: "p-unknown",
        participantId: "mem-unknown",
        displayId: "M999",
        fullName: "Unknown User",
        participantType: "member",
        keyVersion: 2,
        issuedAt: new Date().toISOString(),
        expiresAt: new Date().toISOString(),
      };
      mockOperationalProfile = null;
      await expect(requireOperationalSession()).rejects.toThrow("REDIRECT:/login?session=invalid");
      expect(mockRedirect).toHaveBeenCalledWith("/login?session=invalid");
    });

    it("redirects plain member to /api/session/refresh (non-operational role)", async () => {
      mockSession = {
        sessionId: "s-1",
        personId: "p-mem-1",
        participantId: "mem-1",
        displayId: "M001",
        fullName: "General Member",
        participantType: "member",
        keyVersion: 2,
        issuedAt: new Date().toISOString(),
        expiresAt: new Date().toISOString(),
      };
      mockOperationalProfile = {
        id: "mem-1",
        personId: "p-mem-1",
        fullName: "General Member",
        email: "member@cu.edu.eg",
        role: "member",
        committeeId: "com-1",
        committeeName: "Robotics",
        managedTrackId: null,
      };
      await expect(requireOperationalSession()).rejects.toThrow("REDIRECT:/api/session/refresh");
      expect(mockRedirect).toHaveBeenCalledWith("/api/session/refresh");
    });

    it("allows access and returns session + profile for authorized operational roles", async () => {
      mockSession = {
        sessionId: "s-1",
        personId: "p-dir-1",
        participantId: "mem-dir",
        displayId: "MDIR",
        fullName: "Khaled Mansour",
        participantType: "member",
        keyVersion: 2,
        issuedAt: new Date().toISOString(),
        expiresAt: new Date().toISOString(),
      };
      mockOperationalProfile = {
        id: "mem-dir",
        personId: "p-dir-1",
        fullName: "Khaled Mansour",
        email: "director@cu.edu.eg",
        role: "director",
        committeeId: null,
        managedTrackId: null,
      };

      const result = await requireOperationalSession();
      expect(result.session.participantId).toBe("mem-dir");
      expect(result.profile.role).toBe("director");
      expect(result.profile.fullName).toBe("Khaled Mansour");
    });
  });

  describe("requireHrModule", () => {
    it("redirects unauthorized operational roles to /hr", async () => {
      mockSession = {
        sessionId: "s-1",
        personId: "p-hr-1",
        participantId: "mem-hr",
        displayId: "MHR1",
        fullName: "HR Member",
        participantType: "member",
        membershipRole: "hr_member",
        keyVersion: 2,
        issuedAt: new Date().toISOString(),
        expiresAt: new Date().toISOString(),
      };
      mockOperationalProfile = {
        id: "mem-hr",
        personId: "p-hr-1",
        fullName: "HR Member",
        email: "hr.member@cu.edu.eg",
        role: "hr_member",
        committeeId: "com-1",
        managedTrackId: null,
      };

      await expect(requireHrModule("roster")).rejects.toThrow("REDIRECT:/hr");
      await expect(requireHrModule("seasons")).rejects.toThrow("REDIRECT:/hr");
      await expect(requireHrModule("publishing")).rejects.toThrow("REDIRECT:/hr");

      const allowedAttendance = await requireHrModule("attendance");
      expect(allowedAttendance.profile.role).toBe("hr_member");
      const allowedFeedback = await requireHrModule("feedback");
      expect(allowedFeedback.profile.role).toBe("hr_member");
    });
  });
});
