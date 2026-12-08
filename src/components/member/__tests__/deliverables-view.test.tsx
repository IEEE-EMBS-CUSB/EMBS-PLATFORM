import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ClipboardList } from "lucide-react";
import { MemberDeliverablesView } from "@/components/member/deliverables-view";
import type { MemberTask } from "@/types";

const mockToggle = vi.fn();
const mockSubmit = vi.fn();
vi.mock("@/app/hr/tasks/actions", () => ({
  toggleTaskCompletionAction: (...args: unknown[]) => mockToggle(...args),
  submitTaskAction: (...args: unknown[]) => mockSubmit(...args),
}));

function makeItem(overrides: Partial<MemberTask>): MemberTask {
  return {
    id: "t-1",
    month: "2026-11",
    title: "Item",
    workType: "task",
    completionMode: "self_report",
    assignedDate: "2026-11-01",
    dueDate: "2026-11-30",
    status: "not_started",
    effort: null,
    quality: null,
    onTime: null,
    taskPoints: null,
    maxPoints: 10,
    ...overrides,
  };
}

const baseProps = {
  title: "Work",
  subtitle: "sub",
  itemLabel: "Item",
  pointsColumnLabel: "Points",
  emptyIcon: <ClipboardList />,
  emptyTitle: "Empty",
  emptyDescription: "Nothing",
};

describe("MemberDeliverablesView", () => {
  beforeEach(() => {
    mockToggle.mockReset();
    mockSubmit.mockReset();
  });

  it("renders self-report HR tasks as checkboxes that award points when checked", async () => {
    const user = userEvent.setup();
    mockToggle.mockResolvedValueOnce({ ok: true, completed: true, totalPoints: 10 });

    render(
      <MemberDeliverablesView
        {...baseProps}
        items={[makeItem({ id: "task-1", title: "Update roster sheet" })]}
      />
    );

    expect(screen.queryByLabelText(/submission url/i)).not.toBeInTheDocument();
    const boxes = screen.getAllByRole("checkbox", {
      name: /mark "update roster sheet" completed/i,
    });
    expect(boxes[0]).not.toBeChecked();

    await user.click(boxes[0]);

    await waitFor(() =>
      expect(mockToggle).toHaveBeenCalledWith({
        taskId: "task-1",
        completed: true,
      })
    );
    await waitFor(() => expect(boxes[0]).toBeChecked());
  });

  it("renders HR-only tasks without self-check controls", () => {
    render(
      <MemberDeliverablesView
        {...baseProps}
        items={[
          makeItem({
            id: "task-hr-only",
            title: "Book venue",
            completionMode: "hr_only",
            status: "completed",
            taskPoints: 10,
          }),
        ]}
      />
    );

    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
    expect(screen.getAllByText(/verified by hr/i).length).toBeGreaterThan(0);
  });

  it("requires a link before an assignment can be submitted", async () => {
    const user = userEvent.setup();
    mockSubmit.mockResolvedValueOnce({ ok: true });

    render(
      <MemberDeliverablesView
        {...baseProps}
        items={[
          makeItem({
            id: "asg-1",
            title: "PCB layout",
            workType: "assignment",
            maxPoints: 40,
          }),
        ]}
      />
    );

    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();

    const urlInputs = screen.getAllByLabelText(/submission url/i);
    const noteInputs = screen.getAllByLabelText(/notes/i);
    const submitBtns = screen.getAllByRole("button", { name: /submit/i });

    await user.type(noteInputs[0], "v2 layout");
    await user.click(submitBtns[0]);
    expect(mockSubmit).not.toHaveBeenCalled();

    await user.type(urlInputs[0], "https://github.com/embs/pcb");
    await user.click(submitBtns[0]);

    await waitFor(() =>
      expect(mockSubmit).toHaveBeenCalledWith({
        taskId: "asg-1",
        submissionUrl: "https://github.com/embs/pcb",
        submissionText: "v2 layout",
      })
    );
  });

  it("shows the submitted link for an assignment awaiting review", () => {
    render(
      <MemberDeliverablesView
        {...baseProps}
        items={[
          makeItem({
            id: "asg-2",
            title: "Poster",
            workType: "assignment",
            status: "in_progress",
            submissionUrl: "https://figma.com/file/abc",
          }),
        ]}
      />
    );
    const links = screen.getAllByRole("link", { name: /submitted link/i });
    expect(links.length).toBeGreaterThan(0);
    expect(links[0]).toHaveAttribute("href", "https://figma.com/file/abc");
  });

  it("renders a multi-line textarea for submission notes and displays full submitted notes without truncation", () => {
    const paragraphNote =
      "Built the 2-layer PCB with ground plane pour.\n\nVerified DRC rules and attached Gerber outputs in the link.";
    render(
      <MemberDeliverablesView
        {...baseProps}
        items={[
          makeItem({
            id: "asg-3",
            title: "PCB Revision 2",
            workType: "assignment",
            status: "in_progress",
            submissionUrl: "https://github.com/embs/pcb-v2",
            submissionText: paragraphNote,
          }),
        ]}
      />
    );

    const noteFields = screen.getAllByLabelText(/submission notes/i);
    expect(noteFields[0].tagName).toBe("TEXTAREA");
    expect(screen.getAllByText(/Verified DRC rules/i).length).toBeGreaterThan(0);
  });

  it("displays assignment details/guidelines with a subtitle in the submission view while keeping desktop assignment table rows compact", () => {
    const guidelines =
      "Step 1: Preprocess ECG with a 0.5-40 Hz bandpass filter.\n\nStep 2: Push notebook and plots to GitHub.";
    const { container } = render(
      <MemberDeliverablesView
        {...baseProps}
        items={[
          makeItem({
            id: "asg-guidelines",
            title: "ECG Filter Lab",
            description: guidelines,
            workType: "assignment",
            status: "not_started",
          }),
          makeItem({
            id: "asg-no-desc",
            title: "Quick Check",
            description: null,
            workType: "assignment",
            status: "not_started",
          }),
        ]}
      />
    );

    // Desktop summary table stays compact (does not duplicate assignment guidelines inside table rows)
    const desktopTable = container.querySelector("table");
    expect(desktopTable?.textContent).not.toContain("Preprocess ECG");

    // Details & guidelines subtitle and full text appear in the submit view (and mobile card)
    expect(screen.getAllByText(/details & guidelines/i).length).toBeGreaterThan(0);
    const matches = screen.getAllByText(/Preprocess ECG with a 0\.5-40 Hz/i);
    expect(matches.length).toBeGreaterThan(0);
    expect(matches[0].textContent).toContain("Push notebook and plots to GitHub.");
    expect(matches[0].className).not.toContain("truncate");
  });

  it("displays Timeliness score alongside Effort and Quality and emits unique TaskSubmitForm IDs", () => {
    const { container } = render(
      <MemberDeliverablesView
        {...baseProps}
        items={[
          makeItem({
            id: "asg-timely",
            title: "Lab Report",
            workType: "assignment",
            status: "completed",
            effort: 5,
            quality: 4,
            timeliness: 2,
            onTime: true,
            taskPoints: 18,
          }),
          makeItem({
            id: "asg-unique-ids",
            title: "Submit Unique IDs",
            workType: "assignment",
            status: "not_started",
          }),
        ]}
      />
    );

    expect(screen.getAllByText(/Timeliness 2\/5/i).length).toBeGreaterThan(0);
    // Mobile + Desktop forms should have unique input IDs in the DOM
    const inputsWithSubUrl = container.querySelectorAll('input[id$="sub-url-asg-unique-ids"]');
    const ids = Array.from(inputsWithSubUrl).map((el) => el.id);
    expect(ids.length).toBe(2);
    expect(new Set(ids).size).toBe(2);
  });
});
