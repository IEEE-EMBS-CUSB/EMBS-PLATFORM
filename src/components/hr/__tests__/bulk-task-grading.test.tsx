import { describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { BulkTaskGradingView } from "@/components/hr/bulk-task-grading-view";

async function pickRubricScore(
  user: ReturnType<typeof userEvent.setup>,
  groupLabel: RegExp,
  score: string
) {
  const group = screen.getByRole("radiogroup", { name: groupLabel });
  await user.click(within(group).getByRole("radio", { name: score }));
}

describe("BulkTaskGradingView Component", () => {
  const sampleTask = {
    id: "t-1",
    title: "Design Summit Social Media Campaign",
    committeeName: "Graphic Design",
    maxPoints: 100,
  };

  const sampleSubmissions = [
    {
      membershipId: "m-1",
      memberName: "Nourhan Khaled",
      effortScore: 4,
      qualityScore: 5,
      timelinessScore: 5,
      totalPoints: 95,
      notes: "Exceptional design assets delivered early",
      submittedAt: "2026-11-18T10:00:00.000Z",
    },
    {
      membershipId: "m-2",
      memberName: "Omar Tarek",
      effortScore: 3,
      qualityScore: 3,
      timelinessScore: 2,
      totalPoints: 65,
      notes: "Submitted 2 days late",
      submittedAt: "2026-11-22T14:00:00.000Z",
    },
  ];

  it("renders distinct per-student grading cards with 0-5 segmented rubric pills", async () => {
    const user = userEvent.setup();
    render(
      <BulkTaskGradingView
        task={sampleTask}
        submissions={sampleSubmissions}
      />
    );

    expect(screen.getByText("Nourhan Khaled")).toBeInTheDocument();
    expect(screen.getByText("Omar Tarek")).toBeInTheDocument();

    const effortGroups = screen.getAllByRole("radiogroup", { name: /effort/i });
    expect(effortGroups).toHaveLength(2);
    expect(
      within(effortGroups[0]).getByRole("radio", { name: "4" })
    ).toHaveAttribute("aria-checked", "true");

    await user.click(within(effortGroups[0]).getByRole("radio", { name: "5" }));
    expect(
      within(effortGroups[0]).getByRole("radio", { name: "5" })
    ).toHaveAttribute("aria-checked", "true");
  });

  it("calculates total points dynamically using custom season grading weights", async () => {
    const user = userEvent.setup();
    render(
      <BulkTaskGradingView
        task={sampleTask}
        submissions={sampleSubmissions}
        gradingWeights={{
          effortWeight: 12,
          qualityWeight: 4,
          timelinessWeight: 2,
          defaultMaxPoints: 100,
        }}
      />
    );

    await pickRubricScore(user, /effort score for nourhan khaled/i, "3");

    // Custom weights (12 / 4 / 2 -> maxWeighted = 90): (3*12 + 5*4 + 5*2) / 90 * 100 = 73 pts
    expect(screen.getByText("73 pts")).toBeInTheDocument();
  });

  it("shows clickable safe submission links for assignments and blocks unsafe javascript: URLs", () => {
    render(
      <BulkTaskGradingView
        task={{ ...sampleTask, workType: "assignment" }}
        submissions={[
          {
            ...sampleSubmissions[0],
            submissionId: "sub-1",
            submissionUrl: "https://github.com/embs/design-campaign",
          },
          {
            ...sampleSubmissions[1],
            submissionId: "sub-2",
            submissionUrl: "javascript:alert(1)",
          },
        ]}
      />
    );

    const link = screen.getByRole("link", { name: /open link/i });
    expect(link).toHaveAttribute(
      "href",
      "https://github.com/embs/design-campaign"
    );
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
    expect(screen.getAllByRole("link", { name: /open link/i })).toHaveLength(1);
  });

  it("renders a completion checklist instead of rubric inputs for checkable tasks", async () => {
    const user = userEvent.setup();
    const onToggleTask = vi
      .fn()
      .mockResolvedValue({ ok: true, completed: true, totalPoints: 20 });

    render(
      <BulkTaskGradingView
        task={{
          id: "t-hr-1",
          title: "Complete HR Onboarding Form",
          workType: "task",
          committeeName: "PR",
          maxPoints: 20,
        }}
        submissions={[
          {
            submissionId: "sub-hr-1",
            membershipId: "m-1",
            memberName: "Nourhan Khaled",
            effortScore: null,
            qualityScore: null,
            timelinessScore: null,
            totalPoints: null,
            notes: "",
            completed: false,
          },
        ]}
        onToggleTask={onToggleTask}
      />
    );

    expect(screen.queryByLabelText(/effort/i)).not.toBeInTheDocument();
    const checkbox = screen.getByRole("checkbox", {
      name: /mark complete hr onboarding form completed for nourhan khaled/i,
    });
    expect(checkbox).not.toBeChecked();

    await user.click(checkbox);
    await waitFor(() => {
      expect(onToggleTask).toHaveBeenCalledWith({
        submissionId: "sub-hr-1",
        completed: true,
      });
    });
    expect(checkbox).toBeChecked();
  });

  it("displays an HR-Only verification badge on hr_only tasks and syncs submissions when props refresh", () => {
    const { rerender } = render(
      <BulkTaskGradingView
        task={{
          id: "t-hr-only",
          title: "Verify Lab Safety Sign-Off",
          workType: "task",
          completionMode: "hr_only",
          committeeName: "Biomedical",
          maxPoints: 15,
        }}
        submissions={[
          {
            submissionId: "sub-1",
            membershipId: "m-1",
            memberName: "Nourhan Khaled",
            effortScore: null,
            qualityScore: null,
            timelinessScore: null,
            totalPoints: null,
            notes: "",
            completed: false,
          },
        ]}
      />
    );

    expect(screen.getByText("HR-Only")).toBeInTheDocument();

    rerender(
      <BulkTaskGradingView
        task={{
          id: "t-hr-only",
          title: "Verify Lab Safety Sign-Off",
          workType: "task",
          completionMode: "hr_only",
          committeeName: "Biomedical",
          maxPoints: 15,
        }}
        submissions={[
          {
            submissionId: "sub-1",
            membershipId: "m-1",
            memberName: "Nourhan Khaled",
            effortScore: null,
            qualityScore: null,
            timelinessScore: null,
            totalPoints: 15,
            notes: "",
            completed: true,
          },
        ]}
      />
    );

    expect(screen.getByRole("checkbox")).toBeChecked();
    expect(screen.getByText("15 pts")).toBeInTheDocument();
  });

  it("saves graded rows while skipping unsubmitted blank rows, and rejects partially filled rows", async () => {
    const user = userEvent.setup();
    const onGrade = vi.fn().mockResolvedValue({ ok: true });

    render(
      <BulkTaskGradingView
        task={{ ...sampleTask, workType: "assignment" }}
        submissions={[
          {
            submissionId: "sub-ahmed",
            membershipId: "m-ahmed",
            memberName: "Ahmed AI Member",
            effortScore: null,
            qualityScore: null,
            timelinessScore: null,
            totalPoints: null,
            notes: "",
            submissionUrl: "https://github.com/embs/ecg",
          },
          {
            submissionId: "sub-omar",
            membershipId: "m-omar",
            memberName: "Omar Multi-Role",
            effortScore: null,
            qualityScore: null,
            timelinessScore: null,
            totalPoints: null,
            notes: "",
            submissionUrl: null,
          },
        ]}
        onGrade={onGrade}
      />
    );

    // Partially filling only Effort for Ahmed should show a clear row-specific error
    await pickRubricScore(user, /effort score for ahmed ai member/i, "5");
    await user.click(screen.getByRole("button", { name: /^save grades$/i }));
    expect(screen.getByRole("alert")).toHaveTextContent(/ahmed ai member/i);
    expect(onGrade).not.toHaveBeenCalled();

    // Completing all 3 scores for Ahmed (while leaving Omar blank) should save Ahmed cleanly
    await pickRubricScore(user, /quality score for ahmed ai member/i, "4");
    await pickRubricScore(user, /timeliness score for ahmed ai member/i, "5");
    await user.type(
      screen.getByLabelText(/feedback notes for ahmed ai member/i),
      "Great filter plots!"
    );
    await user.click(screen.getByRole("button", { name: /^save grades$/i }));

    await waitFor(() => {
      expect(onGrade).toHaveBeenCalledTimes(1);
    });
    expect(onGrade).toHaveBeenCalledWith({
      submissionId: "sub-ahmed",
      effortScore: 5,
      qualityScore: 4,
      timelinessScore: 5,
      notes: "Great filter plots!",
    });
    expect(screen.getByText("Saved")).toBeInTheDocument();
  });

  it("renders as a compact collapsible row entry showing submitted/total and graded/submitted counts", async () => {
    const user = userEvent.setup();
    render(
      <BulkTaskGradingView
        task={{ ...sampleTask, workType: "assignment" }}
        submissions={sampleSubmissions}
        collapsible
        defaultExpanded={false}
      />
    );

    // Summary row visible, grading table hidden while collapsed
    const toggleBtn = screen.getByRole("button", {
      name: /design summit social media campaign/i,
    });
    expect(toggleBtn).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByText(/submitted 2\/2/i)).toBeInTheDocument();
    expect(screen.getByText(/graded 2\/2/i)).toBeInTheDocument();
    expect(screen.queryByText(/to grade/i)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/effort score for nourhan khaled/i)).not.toBeInTheDocument();

    // Clicking the row expands full grading table
    await user.click(toggleBtn);
    expect(toggleBtn).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByLabelText(/effort score for nourhan khaled/i)).toBeInTheDocument();

    // Clicking again collapses it cleanly
    await user.click(toggleBtn);
    expect(toggleBtn).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByLabelText(/effort score for nourhan khaled/i)).not.toBeInTheDocument();
  });

  it("shows a row-level notification badge and submitted/graded counts when submitted assignments are awaiting scoring", () => {
    const { rerender } = render(
      <BulkTaskGradingView
        task={{ ...sampleTask, workType: "assignment" }}
        submissions={[
          {
            submissionId: "sub-1",
            membershipId: "m-1",
            memberName: "Nourhan Khaled",
            effortScore: 5,
            qualityScore: 5,
            timelinessScore: 5,
            totalPoints: 100,
            notes: "",
            submittedAt: "2026-11-20T12:00:00.000Z",
            submissionUrl: "https://github.com/embs/a1",
          },
          {
            submissionId: "sub-2",
            membershipId: "m-2",
            memberName: "Omar Tarek",
            effortScore: null,
            qualityScore: null,
            timelinessScore: null,
            totalPoints: null,
            notes: "",
            submittedAt: "2026-11-21T12:00:00.000Z",
            submissionUrl: "https://github.com/embs/a2",
          },
          {
            submissionId: "sub-3",
            membershipId: "m-3",
            memberName: "Salma El-Sayed",
            effortScore: null,
            qualityScore: null,
            timelinessScore: null,
            totalPoints: null,
            notes: "",
            submittedAt: "2026-11-22T12:00:00.000Z",
            submissionUrl: "https://github.com/embs/a3",
          },
          {
            submissionId: "sub-4",
            membershipId: "m-4",
            memberName: "Ziad Hany",
            effortScore: null,
            qualityScore: null,
            timelinessScore: null,
            totalPoints: null,
            notes: "",
            submittedAt: null,
            submissionUrl: null,
          },
        ]}
        collapsible
        defaultExpanded={false}
      />
    );

    // 3 of 4 submitted, 1 of 3 graded, 2 awaiting scoring
    expect(screen.getByText(/submitted 3\/4/i)).toBeInTheDocument();
    expect(screen.getByText(/graded 1\/3/i)).toBeInTheDocument();
    expect(screen.getByText(/2 to grade/i)).toBeInTheDocument();

    // When 0 members have submitted yet, no 'to grade' badge appears and graded shows 0/0
    rerender(
      <BulkTaskGradingView
        task={{ ...sampleTask, workType: "assignment" }}
        submissions={[
          {
            submissionId: "sub-4",
            membershipId: "m-4",
            memberName: "Ziad Hany",
            effortScore: null,
            qualityScore: null,
            timelinessScore: null,
            totalPoints: null,
            notes: "",
            submittedAt: null,
            submissionUrl: null,
          },
        ]}
        collapsible
        defaultExpanded={false}
      />
    );

    expect(screen.getByText(/submitted 0\/1/i)).toBeInTheDocument();
    expect(screen.getByText(/graded 0\/0/i)).toBeInTheDocument();
    expect(screen.queryByText(/to grade/i)).not.toBeInTheDocument();
  });

  it("shows a row-level verification badge on collapsible hr_only tasks with pending items", () => {
    render(
      <BulkTaskGradingView
        task={{
          id: "t-hr-only",
          title: "Verify Lab Safety Sign-Off",
          workType: "task",
          completionMode: "hr_only",
          committeeName: "Biomedical",
          maxPoints: 15,
        }}
        submissions={[
          {
            submissionId: "sub-1",
            membershipId: "m-1",
            memberName: "Nourhan Khaled",
            effortScore: null,
            qualityScore: null,
            timelinessScore: null,
            totalPoints: null,
            notes: "",
            completed: false,
          },
          {
            submissionId: "sub-2",
            membershipId: "m-2",
            memberName: "Omar Tarek",
            effortScore: null,
            qualityScore: null,
            timelinessScore: null,
            totalPoints: 15,
            notes: "",
            completed: true,
          },
        ]}
        collapsible
        defaultExpanded={false}
      />
    );

    expect(screen.getByText(/1 to verify/i)).toBeInTheDocument();
    expect(screen.getByText(/1 \/ 2 completed/i)).toBeInTheDocument();
  });

  it("renders assignment submissions and grades in read-only mode without inputs or save controls", () => {
    render(
      <BulkTaskGradingView
        task={{ ...sampleTask, workType: "assignment" }}
        submissions={[
          {
            submissionId: "sub-1",
            membershipId: "m-1",
            memberName: "Nourhan Khaled",
            effortScore: 5,
            qualityScore: 4,
            timelinessScore: 5,
            totalPoints: 90,
            notes: "Clean implementation",
            submittedAt: "2026-11-20T12:00:00.000Z",
            submissionUrl: "https://github.com/embs/a1",
          },
          {
            submissionId: "sub-2",
            membershipId: "m-2",
            memberName: "Omar Tarek",
            effortScore: null,
            qualityScore: null,
            timelinessScore: null,
            totalPoints: null,
            notes: "",
            submittedAt: "2026-11-21T12:00:00.000Z",
            submissionUrl: "https://github.com/embs/a2",
          },
        ]}
        collapsible
        defaultExpanded
        readOnly
      />
    );

    expect(screen.getByText(/^Read-only$/i)).toBeInTheDocument();
    expect(screen.queryByText(/to grade/i)).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /save grades/i })
    ).not.toBeInTheDocument();
    expect(screen.queryAllByRole("spinbutton")).toHaveLength(0);
    expect(screen.queryAllByRole("textbox")).toHaveLength(0);

    // Still surfaces submissions, rubric scores, total points, and feedback notes
    expect(screen.getByText("Nourhan Khaled")).toBeInTheDocument();
    expect(screen.getByText("90 pts")).toBeInTheDocument();
    expect(screen.getByText("Clean implementation")).toBeInTheDocument();
    expect(screen.getAllByRole("link", { name: /open link/i })).toHaveLength(2);
  });

  it("renders full multi-paragraph submission notes without truncation, uses textarea for grader notes, and shortens long 5-part names", () => {
    const longNote =
      "First paragraph explaining our filter pipeline and Butterworth cutoffs.\n\nSecond paragraph documenting trade-offs and SNR validation on MIT-BIH records.";
    render(
      <BulkTaskGradingView
        task={{
          id: "t-notes",
          title: "ECG Denoising Pipeline Deliverable",
          description:
            "Submit both the GitHub repo and a short write-up explaining preprocessing choices.",
          committeeName: "AI and Machine Learning",
          dueAt: "2026-12-10T23:59:00.000Z",
          maxPoints: 50,
          workType: "assignment",
        }}
        submissions={[
          {
            submissionId: "sub-long",
            membershipId: "m-long",
            memberName: "Abdelrahman Mohamed Mahmoud Hassan Ibrahim",
            effortScore: null,
            qualityScore: null,
            timelinessScore: null,
            totalPoints: null,
            notes: "",
            submittedAt: "2026-12-01T10:00:00.000Z",
            submissionUrl: null,
            submissionText: longNote,
          },
        ]}
        collapsible
        defaultExpanded
      />
    );

    // Compact 3-part name visible, full legal name in tooltip
    const nameEls = screen.getAllByText("Abdelrahman Mohamed Ibrahim");
    expect(nameEls.length).toBeGreaterThan(0);
    expect(nameEls[0]).toHaveAttribute(
      "title",
      "Abdelrahman Mohamed Mahmoud Hassan Ibrahim"
    );

    // Full multi-paragraph submission note is rendered (even without a URL) and NOT truncated
    const noteMatches = screen.getAllByText(/Butterworth cutoffs/i);
    expect(noteMatches.length).toBeGreaterThan(0);
    expect(noteMatches[0].textContent).toContain("MIT-BIH records");
    expect(noteMatches[0].className).not.toContain("truncate");

    // Grader feedback notes field is a multi-line textarea, not a single-line input
    const graderNotesFields = screen.getAllByLabelText(
      /feedback notes for abdelrahman mohamed/i
    );
    expect(graderNotesFields[0].tagName).toBe("TEXTAREA");
  });

  it("displays deadline, submission date/time (with Late indicator), and task completion timestamps", () => {
    const { rerender } = render(
      <BulkTaskGradingView
        task={{
          id: "t-dates",
          title: "Signal Processing Lab",
          committeeName: "AI and Machine Learning",
          dueAt: "2026-12-10T18:00:00.000Z",
          maxPoints: 50,
          workType: "assignment",
        }}
        submissions={[
          {
            submissionId: "sub-late",
            membershipId: "m-1",
            memberName: "Salma El-Sayed",
            effortScore: 5,
            qualityScore: 4,
            timelinessScore: 2,
            totalPoints: 40,
            notes: "Good work",
            submittedAt: "2026-12-11T12:30:00.000Z",
            gradedAt: "2026-12-12T09:15:00.000Z",
            submissionUrl: "https://github.com/example/lab",
            submissionText: null,
          },
        ]}
        collapsible
        defaultExpanded
      />
    );

    // Deadline shown in card header with date and time (Africa/Cairo UTC+2: Dec 10, 2026, 8:00 PM)
    expect(screen.getByText(/Due Dec 10, 2026, 8:00 PM/i)).toBeInTheDocument();
    // Exact submission timestamp + Late badge (Dec 11, 2026, 2:30 PM)
    expect(
      screen.getByText(/Submitted Dec 11, 2026, 2:30 PM/i)
    ).toBeInTheDocument();
    expect(screen.getByText(/^Late$/i)).toBeInTheDocument();
    // Graded timestamp (Dec 12, 2026, 11:15 AM)
    expect(
      screen.getByText(/Graded Dec 12, 2026, 11:15 AM/i)
    ).toBeInTheDocument();

    // Checkable HR task also shows when it was marked submitted / completed
    rerender(
      <BulkTaskGradingView
        task={{
          id: "t-check-dates",
          title: "Complete IEEE Safety Form",
          committeeName: "AI and Machine Learning",
          dueAt: "2026-12-15T18:00:00.000Z",
          maxPoints: 10,
          workType: "task",
          completionMode: "self_report",
        }}
        submissions={[
          {
            submissionId: "sub-check-1",
            membershipId: "m-2",
            memberName: "Omar Tarek",
            effortScore: null,
            qualityScore: null,
            timelinessScore: null,
            totalPoints: 10,
            notes: "",
            submittedAt: "2026-12-14T14:05:00.000Z",
            gradedAt: "2026-12-14T14:05:00.000Z",
            completed: true,
          },
        ]}
        collapsible
        defaultExpanded
      />
    );

    expect(screen.getByText(/Due Dec 15, 2026, 8:00 PM/i)).toBeInTheDocument();
    expect(
      screen.getByText(/Marked Dec 14, 2026, 4:05 PM/i)
    ).toBeInTheDocument();
  });

  it("does not count graded rows with no portal submission as Submitted and labels them clearly", () => {
    render(
      <BulkTaskGradingView
        task={{
          id: "t-direct-grade",
          title: "Task 1",
          committeeName: "R&D",
          dueAt: "2026-11-26T20:00:00.000Z",
          maxPoints: 100,
          workType: "assignment",
        }}
        submissions={[
          {
            submissionId: "sub-direct",
            membershipId: "m-1",
            memberName: "Nour Ahmed",
            effortScore: 5,
            qualityScore: 5,
            timelinessScore: 5,
            totalPoints: 100,
            notes: "Graded from external review",
            submittedAt: null,
            gradedAt: "2026-12-03T19:24:00.000Z",
            submissionUrl: null,
            submissionText: null,
          },
        ]}
        collapsible
        defaultExpanded
      />
    );

    expect(screen.getByText(/Submitted 0\/1/i)).toBeInTheDocument();
    expect(screen.getByText(/Graded 1\/1/i)).toBeInTheDocument();
    expect(screen.getByText(/Not submitted on portal/i)).toBeInTheDocument();
    expect(
      screen.getByText(/Graded Dec 3, 2026, 9:24 PM/i)
    ).toBeInTheDocument();
  });

  it("allows 0 as the lowest rubric grade and scales scores proportionally on a 20-point assignment", async () => {
    const user = userEvent.setup();
    const onGrade = vi.fn().mockResolvedValue({ ok: true });

    render(
      <BulkTaskGradingView
        task={{
          id: "t-20pt",
          title: "Short 20pt Assignment",
          committeeName: "AI and Machine Learning",
          maxPoints: 20,
          workType: "assignment",
        }}
        submissions={[
          {
            submissionId: "sub-20-1",
            membershipId: "m-1",
            memberName: "Nourhan Khaled",
            effortScore: null,
            qualityScore: null,
            timelinessScore: null,
            totalPoints: null,
            notes: "",
            submittedAt: "2026-11-20T12:00:00.000Z",
          },
        ]}
        onGrade={onGrade}
      />
    );

    // 1, 1, 1 on a 20-point assignment must calculate as 4 pts (20%), not 20 pts
    await pickRubricScore(user, /effort score for nourhan khaled/i, "1");
    await pickRubricScore(user, /quality score for nourhan khaled/i, "1");
    await pickRubricScore(user, /timeliness score for nourhan khaled/i, "1");
    expect(screen.getByText("4 pts")).toBeInTheDocument();

    // 0, 0, 0 must be accepted and produce 0 pts
    await pickRubricScore(user, /effort score for nourhan khaled/i, "0");
    await pickRubricScore(user, /quality score for nourhan khaled/i, "0");
    await pickRubricScore(user, /timeliness score for nourhan khaled/i, "0");

    expect(
      within(
        screen.getByRole("radiogroup", {
          name: /effort score for nourhan khaled/i,
        })
      ).getByRole("radio", { name: "0" })
    ).toHaveAttribute("aria-checked", "true");
    expect(screen.getByText("0 pts")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /^save grades$/i }));
    await waitFor(() => {
      expect(onGrade).toHaveBeenCalledWith({
        submissionId: "sub-20-1",
        effortScore: 0,
        qualityScore: 0,
        timelinessScore: 0,
        notes: "",
      });
    });
  });

  it("respects per-row canGrade=false and only saves modified rows via dirtyIds", async () => {
    const user = userEvent.setup();
    const onGrade = vi.fn().mockResolvedValue({ ok: true });

    render(
      <BulkTaskGradingView
        task={{
          id: "t-mixed",
          title: "Chapter Deliverable",
          committeeName: "Branch-wide",
          maxPoints: 100,
          workType: "assignment",
        }}
        canManageTask={false}
        submissions={[
          {
            submissionId: "sub-hr",
            membershipId: "m-hr",
            memberName: "HR Member One",
            effortScore: null,
            qualityScore: null,
            timelinessScore: null,
            totalPoints: null,
            notes: "",
            submittedAt: "2026-11-20T12:00:00.000Z",
            canGrade: true,
          },
          {
            submissionId: "sub-tech",
            membershipId: "m-tech",
            memberName: "Tech Member Two",
            effortScore: 4,
            qualityScore: 4,
            timelinessScore: 4,
            totalPoints: 80,
            notes: "Done",
            submittedAt: "2026-11-20T12:00:00.000Z",
            canGrade: false,
          },
        ]}
        onGrade={onGrade}
      />
    );

    expect(
      screen.getByRole("radiogroup", {
        name: /effort score for hr member one/i,
      })
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("radiogroup", {
        name: /effort score for tech member two/i,
      })
    ).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /full \(5\/5\/5\)/i }));
    await user.click(screen.getByRole("button", { name: /save all grades/i }));

    await waitFor(() => {
      expect(onGrade).toHaveBeenCalledTimes(1);
    });
    expect(onGrade).toHaveBeenCalledWith({
      submissionId: "sub-hr",
      effortScore: 5,
      qualityScore: 5,
      timelinessScore: 5,
      notes: "",
    });
  });

  it("keeps a freshly scored submission visible under Needs Grading until Save is clicked", async () => {
    const user = userEvent.setup();
    const onGrade = vi.fn().mockResolvedValue({ ok: true });

    render(
      <BulkTaskGradingView
        task={{
          id: "t-queue",
          title: "AI Lab 2",
          committeeName: "AI",
          maxPoints: 40,
          workType: "assignment",
        }}
        submissions={[
          {
            submissionId: "sub-u1",
            membershipId: "m-u1",
            memberName: "Youssef Adel",
            effortScore: null,
            qualityScore: null,
            timelinessScore: null,
            totalPoints: null,
            notes: "",
            submittedAt: "2026-11-20T12:00:00.000Z",
          },
          {
            submissionId: "sub-g1",
            membershipId: "m-g1",
            memberName: "Karim Mostafa",
            effortScore: 5,
            qualityScore: 4,
            timelinessScore: 5,
            totalPoints: 36,
            notes: "Done",
            submittedAt: "2026-11-19T12:00:00.000Z",
          },
        ]}
        onGrade={onGrade}
      />
    );

    await user.click(screen.getByRole("button", { name: /needs grading \(1\)/i }));
    expect(screen.getByText("Youssef Adel")).toBeInTheDocument();
    expect(screen.queryByText("Karim Mostafa")).not.toBeInTheDocument();

    // Score Youssef completely — card must NOT vanish before saving
    await user.click(screen.getByRole("button", { name: /full \(5\/5\/5\)/i }));
    expect(screen.getByText("Youssef Adel")).toBeInTheDocument();
    expect(screen.getByText("40 pts")).toBeInTheDocument();

    // Now save — only after saving should Youssef leave the Needs Grading queue
    await user.click(screen.getByRole("button", { name: /save all grades/i }));
    await waitFor(() => {
      expect(onGrade).toHaveBeenCalledTimes(1);
    });
    expect(screen.queryByText("Youssef Adel")).not.toBeInTheDocument();
    expect(
      screen.getByText(/all submitted assignments in this queue are graded/i)
    ).toBeInTheDocument();
  });
});
