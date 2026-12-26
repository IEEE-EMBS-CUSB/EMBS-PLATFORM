import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { TaskDelegationView } from "@/components/hr/task-delegation-view";

describe("TaskDelegationView Component", () => {
  const sampleAssignedToMe = [
    {
      id: "task-dir-1",
      title: "Draft Q2 Committee Roadmap & Milestones",
      assignedByName: "Khaled Mansour",
      assignerRole: "director" as const,
      dueAt: new Date("2026-11-30"),
      maxPoints: 100,
      status: "in_progress" as const,
    },
  ];

  const sampleMembers = [
    {
      id: "m-head-1",
      fullName: "Salma El-Sayed",
      email: "salma@gmail.com",
      phoneNumber: "+201001112233",
      role: "committee_head" as const,
      committeeId: "comm-ai",
      committeeName: "AI and Machine Learning",
    },
    {
      id: "m-hr-admin",
      fullName: "Sara Hassan",
      email: "sara@gmail.com",
      phoneNumber: "+201004445566",
      role: "hr_admin" as const,
      committeeId: "comm-hr",
      committeeName: "Human Resources",
    },
    {
      id: "m-hr-mem",
      fullName: "Laila Amr",
      email: "laila@gmail.com",
      phoneNumber: "+201007778899",
      role: "hr_member" as const,
      committeeId: "comm-ai",
      committeeName: "AI and Machine Learning",
    },
    {
      id: "m-mem-1",
      fullName: "Omar Tarek",
      email: "omar@gmail.com",
      phoneNumber: "+201019716969",
      role: "member" as const,
      committeeId: "comm-ai",
      committeeName: "AI and Machine Learning",
    },
  ];

  it("displays tasks assigned to the current committee head by their director", () => {
    render(
      <TaskDelegationView
        currentUserRole="committee_head"
        currentUserId="m-head-1"
        assignedToMe={sampleAssignedToMe}
        eligibleMembers={sampleMembers}
      />
    );

    expect(
      screen.getByText("Draft Q2 Committee Roadmap & Milestones")
    ).toBeInTheDocument();
    expect(screen.getByText(/Assigned by Director Khaled Mansour/i)).toBeInTheDocument();
  });

  it("allows a Director to create assignments for Committee Heads, HR Admins, and Members in a modal with default 40 max points", async () => {
    const user = userEvent.setup();
    const handleCreateTask = vi.fn();

    render(
      <TaskDelegationView
        currentUserRole="director"
        currentUserId="usr-dir"
        assignedToMe={[]}
        eligibleMembers={sampleMembers}
        onCreateTask={handleCreateTask}
      />
    );

    await user.click(screen.getByRole("button", { name: /new assignment/i }));

    expect(screen.queryByRole("button", { name: /^task$/i })).not.toBeInTheDocument();
    expect(screen.getByLabelText(/max points/i)).toHaveValue(40);

    await user.click(screen.getByRole("radio", { name: /pick people/i }));

    const titleInput = screen.getByLabelText(/assignment title/i);
    await user.type(titleInput, "Finalize Midterm Curriculum");

    // Uses searchable MemberMultiCombobox instead of a raw <select>
    const assigneeCombobox = screen.getByRole("combobox", {
      name: /assign to/i,
    });
    expect(assigneeCombobox.tagName).toBe("INPUT");
    await user.click(assigneeCombobox);
    // Director can assign assignments to Committee Heads, HR Admins, AND regular members
    expect(screen.getByRole("option", { name: /Salma El-Sayed/i })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: /Sara Hassan/i })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: /Omar Tarek/i })).toBeInTheDocument();

    await user.type(assigneeCombobox, "Omar");
    await user.click(screen.getByRole("option", { name: /Omar Tarek/i }));

    const dueInput = screen.getByLabelText(/deadline/i);
    expect(dueInput).toHaveAttribute("type", "datetime-local");
    expect((dueInput as HTMLInputElement).value).toMatch(/^\d{4}-\d{2}-\d{2}T23:59$/);

    const submitBtn = screen.getByRole("button", { name: /create assignment/i });
    await user.click(submitBtn);

    expect(handleCreateTask).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "Finalize Midterm Curriculum",
        assignedToMembershipId: "m-mem-1",
        workType: "assignment",
        maxPoints: 40,
        dueAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T23:59$/),
      })
    );
  });

  it("scopes HR Admin assignments to HR committee while letting HR Admin assign tasks to everyone including heads-only with HR-only mode", async () => {
    const user = userEvent.setup();
    const handleCreateTask = vi.fn();

    render(
      <TaskDelegationView
        currentUserRole="hr_admin"
        currentUserId="m-hr-admin"
        assignedToMe={sampleAssignedToMe}
        eligibleMembers={sampleMembers}
        onCreateTask={handleCreateTask}
      />
    );

    // HR Admin can receive assignments from their overseeing Director AND submit directly from /hr/tasks
    expect(screen.getByText("Draft Q2 Committee Roadmap & Milestones")).toBeInTheDocument();
    expect(screen.getByLabelText(/submission url/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^submit$/i })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /new task \/ assignment/i }));

    // HR Admin sees both Assignment and Task type buttons inside modal
    const assignmentBtn = screen.getByRole("button", { name: /^assignment$/i });
    const taskBtn = screen.getByRole("button", { name: /^task$/i });
    expect(assignmentBtn).toBeInTheDocument();
    expect(taskBtn).toBeInTheDocument();

    // Under Assignment mode, HR Admin can ONLY assign to HR Members
    await user.click(assignmentBtn);
    await user.click(screen.getByRole("radio", { name: /pick people/i }));
    const assigneeCombobox = screen.getByRole("combobox", {
      name: /assign to/i,
    });
    await user.click(assigneeCombobox);
    expect(screen.getByRole("option", { name: /Laila Amr/i })).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: /Salma El-Sayed/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("option", { name: /Omar Tarek/i })).not.toBeInTheDocument();

    await user.click(screen.getByRole("option", { name: /Laila Amr/i }));
    await user.type(screen.getByLabelText(/assignment title/i), "Audit Sheet Review");
    await user.click(screen.getByRole("button", { name: /create assignment/i }));

    expect(handleCreateTask).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "Audit Sheet Review",
        assignedToMembershipId: "m-hr-mem",
        workType: "assignment",
      })
    );

    // Reopen modal and switch to Task mode: HR Admin can target everyone, including Heads-Only group, and choose HR-Only verification
    await user.click(screen.getByRole("button", { name: /new task \/ assignment/i }));
    await user.click(screen.getByRole("button", { name: /^task$/i }));
    await user.click(screen.getByRole("radio", { name: /pick people/i }));
    await user.click(screen.getByRole("combobox", { name: /assign to/i }));
    expect(screen.getByRole("option", { name: /Salma El-Sayed/i })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: /Omar Tarek/i })).toBeInTheDocument();

    await user.click(screen.getByRole("radio", { name: /whole group/i }));
    const groupSelect = screen.getByLabelText(/target group/i);
    await user.click(groupSelect);
    const groupListbox = screen.getByRole("listbox", { name: /target group/i });
    const headsOption = within(groupListbox).getByRole("option", {
      name: /all committee heads/i,
    });
    expect(headsOption).toBeInTheDocument();
    await user.click(headsOption);

    // Pick HR-Only completion mode
    await user.click(screen.getByRole("button", { name: /hr-only/i }));

    await user.type(screen.getByLabelText(/task title/i), "Submit Monthly Head Report");
    await user.click(screen.getByRole("button", { name: /create group task/i }));

    expect(handleCreateTask).toHaveBeenLastCalledWith(
      expect.objectContaining({
        title: "Submit Monthly Head Report",
        workType: "task",
        targetType: "group",
        targetGroup: "all_heads",
        completionMode: "hr_only",
      })
    );
  });

  it("allows an HR Member to create committee tasks (locked to Task type)", async () => {
    const user = userEvent.setup();
    const handleCreateTask = vi.fn();

    render(
      <TaskDelegationView
        currentUserRole="hr_member"
        currentUserId="m-hr-mem"
        currentUserCommitteeId="comm-ai"
        assignedToMe={[]}
        eligibleMembers={sampleMembers}
        onCreateTask={handleCreateTask}
      />
    );

    await user.click(screen.getByRole("button", { name: /new task/i }));
    expect(screen.queryByRole("button", { name: /^assignment$/i })).not.toBeInTheDocument();
    await user.click(screen.getByRole("radio", { name: /pick people/i }));
    await user.type(screen.getByLabelText(/task title/i), "Submit Monthly Report");
    const assigneeCombobox = screen.getByRole("combobox", { name: /assign to/i });
    await user.click(assigneeCombobox);
    await user.type(assigneeCombobox, "Omar");
    await user.click(screen.getByRole("option", { name: /Omar Tarek/i }));
    await user.click(screen.getByRole("button", { name: /create task/i }));

    expect(handleCreateTask).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "Submit Monthly Report",
        assignedToMembershipId: "m-mem-1",
        workType: "task",
      })
    );
  });

  it("allows assigning group assignments (e.g. all heads across chapter)", async () => {
    const user = userEvent.setup();
    const handleCreateTask = vi.fn();

    render(
      <TaskDelegationView
        currentUserRole="director"
        currentUserId="usr-dir"
        assignedToMe={[]}
        eligibleMembers={sampleMembers}
        onCreateTask={handleCreateTask}
      />
    );

    await user.click(screen.getByRole("button", { name: /new assignment/i }));

    const titleInput = screen.getByLabelText(/assignment title/i);
    await user.type(titleInput, "Quarterly OKR Planning");

    const groupSelect = screen.getByLabelText(/target group/i);
    await user.click(groupSelect);
    await user.click(
      within(screen.getByRole("listbox", { name: /target group/i })).getByRole(
        "option",
        { name: /all committee heads/i }
      )
    );

    const submitBtn = screen.getByRole("button", { name: /create group assignment/i });
    await user.click(submitBtn);

    expect(handleCreateTask).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "Quarterly OKR Planning",
        targetType: "group",
        targetGroup: "all_heads",
        workType: "assignment",
      })
    );
  });
});
