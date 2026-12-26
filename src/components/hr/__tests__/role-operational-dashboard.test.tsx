import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import {
  RoleOperationalDashboard,
  type DashboardOverviewData,
} from "@/components/hr/role-operational-dashboard";

describe("RoleOperationalDashboard Component", () => {
  const sampleHeadDirectives = [
    {
      id: "t-1",
      title: "Draft Q2 Committee Roadmap & Milestones",
      assignedByName: "Khaled Mansour",
      assignerRole: "director" as const,
      dueAt: new Date("2026-11-30"),
      maxPoints: 100,
      status: "in_progress" as const,
    },
  ];

  const sampleOverviewData: DashboardOverviewData = {
    liveSessions: [
      {
        id: "sess-live",
        title: "Weekly AI Workshop",
        committeeName: "AI and Machine Learning",
        audience: "members",
        startsAtIso: "2026-12-26T16:00:00.000Z",
        checkinOpen: true,
        checkinCode: "482910",
        presentCount: 14,
      },
    ],
    recentSessions: [
      {
        id: "sess-live",
        title: "Weekly AI Workshop",
        committeeName: "AI and Machine Learning",
        audience: "members",
        startsAtIso: "2026-12-26T16:00:00.000Z",
        checkinOpen: true,
        checkinCode: "482910",
        presentCount: 14,
      },
      {
        id: "sess-next",
        title: "Robotics Orientation",
        committeeName: "Robotics",
        audience: "attendees",
        startsAtIso: "2099-01-10T16:00:00.000Z",
        checkinOpen: false,
        checkinCode: null,
        presentCount: 0,
        isUpcoming: true,
      },
    ],
    gradingQueue: [
      {
        taskId: "task-1",
        title: "ECG Signal Classifier",
        committeeName: "AI and Machine Learning",
        ungradedCount: 5,
        dueAtIso: "2099-01-05T20:00:00.000Z",
      },
    ],
    upcomingWork: [
      {
        id: "task-1",
        title: "ECG Signal Classifier",
        workType: "assignment",
        committeeName: "AI and Machine Learning",
        audience: "members",
        dueAtIso: "2099-01-05T20:00:00.000Z",
        maxPoints: 100,
        assignedCount: 12,
        submittedCount: 8,
        ungradedCount: 5,
        isOverdue: false,
      },
    ],
    topPerformers: [
      {
        membershipId: "m-1",
        fullName: "Nour El-Din",
        committeeName: "AI and Machine Learning",
        points: 245,
      },
      {
        membershipId: "m-2",
        fullName: "Omar Farouk",
        committeeName: "Robotics",
        points: 190,
      },
    ],
    unreadInquiriesCount: 3,
  };

  it("renders committee management console for committee_head without duplicating personal /member work", () => {
    render(
      <RoleOperationalDashboard
        currentUserRole="committee_head"
        userName="Salma El-Sayed"
        committeeName="AI and Machine Learning"
        assignedTasks={sampleHeadDirectives}
      />
    );

    expect(screen.queryByText(/My Assignments \(From Director\)/i)).not.toBeInTheDocument();
    expect(screen.getByText(/Committee Leadership Console/i)).toBeInTheDocument();
    expect(screen.getByText("AI and Machine Learning")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /assigned tasks/i })).toHaveAttribute("href", "/hr/tasks");
    expect(screen.getByRole("link", { name: /pending grading/i })).toHaveAttribute("href", "/hr/tasks#grading");
    expect(screen.getByRole("link", { name: /avg member points/i })).toHaveAttribute("href", "/hr/ledger");

    // Must NOT contain restricted modules
    expect(screen.queryByText(/season rollover/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/publish monthly snapshot/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/csv bulk whitelist import/i)).not.toBeInTheDocument();
  });

  it("renders director console without an unsubmittable Executive Directives section or attendance banner", () => {
    render(
      <RoleOperationalDashboard
        currentUserRole="director"
        userName="Khaled Mansour"
        assignedTasks={[]}
        overviewData={sampleOverviewData}
      />
    );

    expect(screen.queryByText(/Executive Directives & Roadmap/i)).not.toBeInTheDocument();
    expect(screen.getByText(/Committee Overseer & Heads Delegation/i)).toBeInTheDocument();
    expect(screen.queryByText(/Director Authority/i)).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: /committees/i })).toHaveAttribute("href", "/hr/committees");
    expect(screen.getByRole("link", { name: /pending grading/i })).toHaveAttribute("href", "/hr/tasks#grading");

    // Director cannot manage seasons, inquiries, or live attendance
    expect(screen.queryByText(/season rollover/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/live qr check-in/i)).not.toBeInTheDocument();
    expect(screen.queryByRole("region", { name: /live check-in sessions/i })).not.toBeInTheDocument();
    expect(screen.queryByText(/unread public inquiries/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/upcoming & recent sessions/i)).not.toBeInTheDocument();
  });

  it("renders Directives from Director for hr_admin only when assignments exist, with link to submit", () => {
    const { rerender } = render(
      <RoleOperationalDashboard
        currentUserRole="hr_admin"
        userName="Sara Hassan"
        assignedTasks={sampleHeadDirectives}
      />
    );

    // Section 1: Assignments from overseeing Director (with link to submit on /hr/tasks)
    expect(screen.getByText(/Directives from Director/i)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /open & submit/i })).toHaveAttribute("href", "/hr/tasks");

    // Section 2: HR Management Console
    expect(screen.getByText(/Human Resources Operations Console/i)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /tracked members/i })).toHaveAttribute("href", "/hr/roster");
    expect(screen.getByRole("link", { name: /published months/i })).toHaveAttribute("href", "/hr/publishing");

    // Empty directives box hidden when hr_admin has no assigned work
    rerender(
      <RoleOperationalDashboard
        currentUserRole="hr_admin"
        userName="Sara Hassan"
        assignedTasks={[]}
      />
    );
    expect(screen.queryByText(/Directives from Director/i)).not.toBeInTheDocument();
  });

  it("renders Master governance console for master_admin without redundant authority pill", () => {
    render(
      <RoleOperationalDashboard
        currentUserRole="master_admin"
        userName="Master Administrator"
      />
    );

    expect(screen.getByText(/Chapter Governance/i)).toBeInTheDocument();
    expect(screen.queryByText(/^Master Admin$/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/zero code edits/i)).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: /active members/i })).toHaveAttribute("href", "/hr/roster");
    expect(screen.getByRole("link", { name: /sessions logged/i })).toHaveAttribute("href", "/hr/attendance");
    expect(screen.getByRole("link", { name: /published months/i })).toHaveAttribute("href", "/hr/publishing");
  });

  it("renders scoped attendance desk for hr_member without grading queue or inquiries", () => {
    render(
      <RoleOperationalDashboard
        currentUserRole="hr_member"
        userName="Laila Amr"
        committeeName="AI and Machine Learning"
        assignedTasks={[]}
        overviewData={sampleOverviewData}
      />
    );

    expect(screen.getByText(/Committee HR Operations/i)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /sessions logged/i })).toHaveAttribute("href", "/hr/attendance");
    expect(screen.getByRole("link", { name: /active tasks/i })).toHaveAttribute("href", "/hr/tasks");
    expect(screen.getByRole("link", { name: /avg member points/i })).toHaveAttribute("href", "/hr/ledger");

    // HR Member sees live check-in banner, NOT grading queue, inquiries, seasons, or publishing
    expect(screen.getByRole("region", { name: /live check-in sessions/i })).toBeInTheDocument();
    expect(screen.queryByText(/needs attention/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/unread public inquiries/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/5 ungraded/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/grade deliverables/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/season rollover/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/publish monthly leaderboard/i)).not.toBeInTheDocument();
  });

  it("renders live check-in banner, needs attention queue, sessions, deadlines, and standings for master_admin", () => {
    render(
      <RoleOperationalDashboard
        currentUserRole="master_admin"
        userName="Master Administrator"
        overviewData={sampleOverviewData}
      />
    );

    const liveBanner = screen.getByRole("region", { name: /live check-in sessions/i });
    expect(within(liveBanner).getByText("Weekly AI Workshop")).toBeInTheDocument();
    expect(within(liveBanner).getByText("482910")).toBeInTheDocument();
    expect(within(liveBanner).getByText(/14 checked in/i)).toBeInTheDocument();
    expect(within(liveBanner).getByRole("link", { name: /open check-in/i })).toHaveAttribute(
      "href",
      "/hr/attendance"
    );

    expect(screen.getByText(/needs attention/i)).toBeInTheDocument();
    expect(screen.getByText(/unread public inquiries/i)).toBeInTheDocument();
    expect(screen.getByText(/3 new/i)).toBeInTheDocument();
    expect(screen.getByText(/5 ungraded/i)).toBeInTheDocument();

    expect(screen.getByText(/upcoming & recent sessions/i)).toBeInTheDocument();
    expect(screen.getByText("Robotics Orientation")).toBeInTheDocument();
    expect(screen.getByText(/active deadlines & work/i)).toBeInTheDocument();
    expect(screen.getByText("8/12")).toBeInTheDocument();
    expect(screen.getByText(/5 to grade/i)).toBeInTheDocument();

    expect(screen.getByText(/season standings pulse/i)).toBeInTheDocument();
    expect(screen.getByText("Nour El-Din")).toBeInTheDocument();
    expect(screen.getByText("245 pts")).toBeInTheDocument();
    expect(screen.getByText("Omar Farouk")).toBeInTheDocument();
  });

  it("renders all caught up state when there are no live sessions, grading items, or unread inquiries", () => {
    render(
      <RoleOperationalDashboard
        currentUserRole="hr_admin"
        userName="Sara Hassan"
      />
    );

    expect(
      screen.getByText(/all caught up — no pending grading or urgent items right now\./i)
    ).toBeInTheDocument();
    expect(screen.getByText(/no sessions scheduled yet/i)).toBeInTheDocument();
    expect(screen.getByText(/no active tasks or assignments yet/i)).toBeInTheDocument();
    expect(screen.getByText(/no points recorded yet/i)).toBeInTheDocument();
  });
});
