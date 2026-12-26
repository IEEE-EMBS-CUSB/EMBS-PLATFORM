import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { RosterManagerView } from "@/components/hr/roster-manager-view";

describe("RosterManagerView Component", () => {
  const sampleMembers = [
    {
      id: "m-1",
      fullName: "Salma El-Sayed",
      email: "salma.elsayed@cu.edu.eg",
      committeeName: "AI and Machine Learning",
      role: "committee_head" as const,
      isActive: true,
    },
    {
      id: "m-2",
      fullName: "Mariam Yassin",
      email: "mariam.yassin@gmail.com",
      committeeName: "Unassigned",
      role: "attendee" as const,
      isActive: true,
    },
  ];

  it("renders roster members and allows searching", async () => {
    const user = userEvent.setup();
    render(<RosterManagerView members={sampleMembers} />);

    expect(screen.getByText("Salma El-Sayed")).toBeInTheDocument();
    expect(screen.getByText("Mariam Yassin")).toBeInTheDocument();

    const searchInput = screen.getByPlaceholderText(/search by name or email/i);
    await user.type(searchInput, "Salma");

    const table = screen.getByRole("table");
    expect(within(table).getByText("Salma El-Sayed")).toBeInTheDocument();
    expect(within(table).queryByText("Mariam Yassin")).not.toBeInTheDocument();
  });

  it("opens CSV Bulk Import modal and parses preview", async () => {
    const user = userEvent.setup();
    render(<RosterManagerView members={sampleMembers} />);

    const importButton = screen.getByRole("button", {
      name: /csv bulk import/i,
    });
    await user.click(importButton);

    expect(
      screen.getByText(/paste csv content with headers/i)
    ).toBeInTheDocument();
  });

  it("allows Master Admin to reassign member roles", async () => {
    const user = userEvent.setup();
    const handleRole = vi.fn();
    render(
      <RosterManagerView
        members={sampleMembers}
        currentUserRole="master_admin"
        onAssignRole={handleRole}
      />
    );

    expect(screen.queryByText(/Master Authority/i)).not.toBeInTheDocument();
    const roleSelect = screen.getByLabelText("Assign role for Salma El-Sayed");
    await user.click(roleSelect);
    await user.click(
      within(
        screen.getByRole("listbox", { name: "Assign role for Salma El-Sayed" })
      ).getByRole("option", { name: /^hr admin$/i })
    );

    expect(handleRole).toHaveBeenCalledWith("m-1", "hr_admin");
  });

  it("allows HR Admin to assign HR members to committees", async () => {
    const user = userEvent.setup();
    const handleCommittee = vi.fn();
    const membersWithHr = [
      ...sampleMembers,
      {
        id: "m-3",
        fullName: "Laila Amr",
        email: "laila@cu.edu.eg",
        committeeId: null,
        committeeName: "Unassigned",
        role: "hr_member" as const,
        isActive: true,
      },
    ];

    render(
      <RosterManagerView
        members={membersWithHr}
        currentUserRole="hr_admin"
        onAssignCommittee={handleCommittee}
      />
    );

    expect(screen.queryByText(/HR Admin Access/i)).not.toBeInTheDocument();
    const commSelect = screen.getByLabelText("Assign committee for Laila Amr");
    await user.click(commSelect);
    await user.click(
      within(
        screen.getByRole("listbox", { name: "Assign committee for Laila Amr" })
      ).getByRole("option", { name: /ai and machine learning/i })
    );

    expect(handleCommittee).toHaveBeenCalledWith("m-3", "comm-ai-ml");
  });

  it("allows Master Admin or HR Admin to reset member password to generate a temporary pre-assigned password", async () => {
    const user = userEvent.setup();
    const handleReset = vi.fn().mockResolvedValue({
      ok: true,
      tempPassword: "EMBS-2026-TEST",
    });

    render(
      <RosterManagerView
        members={sampleMembers}
        currentUserRole="master_admin"
        onResetPassword={handleReset}
      />
    );

    const resetButton = screen.getByRole("button", {
      name: /reset password for Salma El-Sayed/i,
    });
    await user.click(resetButton);

    expect(handleReset).toHaveBeenCalledWith("m-1");
    expect(await screen.findByText("EMBS-2026-TEST")).toBeInTheDocument();
    expect(screen.getByText(/temporary password generated/i)).toBeInTheDocument();
  });

  it("allows Master Admin to add a new member through the Add Member modal", async () => {
    const user = userEvent.setup();
    const handleAdd = vi.fn().mockResolvedValue({ ok: true });

    render(
      <RosterManagerView
        members={sampleMembers}
        currentUserRole="master_admin"
        onAddMember={handleAdd}
      />
    );

    const addBtn = screen.getByRole("button", { name: /add member/i });
    await user.click(addBtn);

    expect(screen.getByRole("dialog", { name: /add member to roster/i })).toBeInTheDocument();

    const nameInput = screen.getByPlaceholderText(/ahmed mostafa/i);
    const emailInput = screen.getByPlaceholderText(/ahmed.mostafa@cu.edu.eg/i);

    await user.type(nameInput, "New Candidate");
    await user.type(emailInput, "new.candidate@cu.edu.eg");

    const submitBtn = screen.getByRole("button", { name: /^add to roster$/i });
    await user.click(submitBtn);

    expect(handleAdd).toHaveBeenCalledWith(
      expect.objectContaining({
        fullName: "New Candidate",
        email: "new.candidate@cu.edu.eg",
      })
    );
    expect(await screen.findByText("New Candidate")).toBeInTheDocument();
  });

  it("allows Master Admin to remove a non-master member from the roster", async () => {
    const user = userEvent.setup();
    const handleRemove = vi.fn().mockResolvedValue({ ok: true });
    vi.spyOn(window, "confirm").mockReturnValue(true);

    render(
      <RosterManagerView
        members={sampleMembers}
        currentUserRole="master_admin"
        onRemoveMember={handleRemove}
      />
    );

    const removeBtn = screen.getByRole("button", {
      name: /remove salma el-sayed from roster/i,
    });
    await user.click(removeBtn);

    expect(handleRemove).toHaveBeenCalledWith("m-1");
    expect(screen.queryByText("salma.elsayed@cu.edu.eg")).not.toBeInTheDocument();
  });

  it("allows Master Admin to assign a Director to a committee track inline and when adding a new director", async () => {
    const user = userEvent.setup();
    const handleAssignTrack = vi.fn().mockResolvedValue({ ok: true });
    const handleAdd = vi.fn().mockResolvedValue({ ok: true });

    const sampleTracks = [
      { id: "trk-tech", name: "Technical" },
      { id: "trk-creative", name: "Creative" },
      { id: "trk-ops", name: "Operations" },
    ];

    const membersWithDirector = [
      ...sampleMembers,
      {
        id: "m-dir",
        fullName: "Karim Nabil",
        email: "karim@cu.edu.eg",
        committeeId: null,
        committeeName: "Unassigned",
        managedTrackId: null,
        managedTrackName: null,
        role: "director" as const,
        isActive: true,
      },
    ];

    render(
      <RosterManagerView
        members={membersWithDirector}
        availableTracks={sampleTracks}
        currentUserRole="master_admin"
        onAssignDirectorTrack={handleAssignTrack}
        onAddMember={handleAdd}
      />
    );

    const trackSelect = screen.getByLabelText(
      /assign director track for karim nabil/i
    );
    await user.click(trackSelect);
    await user.click(
      within(
        screen.getByRole("listbox", {
          name: /assign director track for karim nabil/i,
        })
      ).getByRole("option", { name: /technical track/i })
    );
    expect(handleAssignTrack).toHaveBeenCalledWith("m-dir", "trk-tech");

    // Open Add Member modal and select Director role -> Managed Track picker appears
    await user.click(screen.getByRole("button", { name: /add member/i }));
    await user.type(screen.getByPlaceholderText(/ahmed mostafa/i), "Nour Director");
    await user.type(
      screen.getByPlaceholderText(/ahmed.mostafa@cu.edu.eg/i),
      "nour.dir@cu.edu.eg"
    );
    const modalRoleSelect = screen.getByLabelText(/member role/i);
    await user.click(modalRoleSelect);
    await user.click(
      within(
        screen.getByRole("listbox", { name: /member role/i })
      ).getByRole("option", { name: /^director$/i })
    );

    const modalTrackSelect = screen.getByLabelText(/managed committee track/i);
    await user.click(modalTrackSelect);
    await user.click(
      within(
        screen.getByRole("listbox", { name: /managed committee track/i })
      ).getByRole("option", { name: /operations track/i })
    );
    await user.click(screen.getByRole("button", { name: /^add to roster$/i }));

    expect(handleAdd).toHaveBeenCalledWith(
      expect.objectContaining({
        fullName: "Nour Director",
        role: "director",
        managedTrackId: "trk-ops",
        committeeId: null,
      })
    );
  });

  it("uses uniform white styling for director selector, removes Super Admin/Committee HR tags, supports multi-facet filters, and integrates search-to-add with directory autofill & multi-role clarity", async () => {
    const user = userEvent.setup();
    const richMembers = [
      {
        id: "m-master",
        personId: "p-master",
        fullName: "Master User",
        email: "master@cu.edu.eg",
        committeeId: null,
        committeeName: "Unassigned",
        role: "master_admin" as const,
        isActive: true,
      },
      {
        id: "m-dir",
        personId: "p-dir",
        fullName: "Karim Director",
        email: "karim@cu.edu.eg",
        committeeId: null,
        committeeName: "Unassigned",
        managedTrackId: "trk-tech",
        managedTrackName: "Technical",
        trackId: "trk-tech",
        role: "director" as const,
        isActive: true,
      },
      {
        id: "m-hr-1",
        personId: "p-multi",
        fullName: "Laila MultiHat",
        email: "laila@cu.edu.eg",
        committeeId: "comm-ai-ml",
        committeeName: "Tracks AI and Machine Learning",
        trackId: "trk-tech",
        role: "hr_member" as const,
        isActive: true,
      },
      {
        id: "m-mem-2",
        personId: "p-multi",
        fullName: "Laila MultiHat",
        email: "laila@cu.edu.eg",
        committeeId: "comm-graphic",
        committeeName: "Graphic Design",
        trackId: "trk-creative",
        role: "member" as const,
        isActive: true,
      },
    ];

    render(
      <RosterManagerView
        members={richMembers}
        peopleDirectory={[
          { id: "p-alumni", fullName: "Youssef Alumni", email: "youssef@cu.edu.eg" },
        ]}
        availableCommittees={[
          { id: "comm-ai-ml", name: "AI and Machine Learning", trackId: "trk-tech" },
          { id: "comm-graphic", name: "Graphic Design", trackId: "trk-creative" },
        ]}
        availableTracks={[
          { id: "trk-tech", name: "Technical" },
          { id: "trk-creative", name: "Creative" },
        ]}
        currentUserRole="master_admin"
      />
    );

    // Unnecessary tags removed
    expect(screen.queryByText("Super Admin")).not.toBeInTheDocument();
    expect(screen.queryByText("Committee HR")).not.toBeInTheDocument();

    // Uniform white styling on director selector
    const dirSelect = screen.getByLabelText(/assign director track for karim director/i);
    expect(dirSelect.className).toContain("bg-white");
    expect(dirSelect.className).not.toContain("bg-[#f5edf7]");

    // Multi-role indicator visible for Laila MultiHat
    expect(screen.getAllByText("2 roles").length).toBe(2);

    // Highlighted HR Member Committee Assignments section visible
    expect(screen.getByText(/HR Member Committee Assignments/i)).toBeInTheDocument();

    // Filter by role = director
    await user.click(screen.getByLabelText("Filter by role"));
    await user.click(
      within(
        screen.getByRole("listbox", { name: "Filter by role" })
      ).getByRole("option", { name: /^director$/i })
    );
    expect(screen.getByText("Karim Director")).toBeInTheDocument();
    expect(screen.queryByText("Master User")).not.toBeInTheDocument();

    // Reset filters
    await user.click(screen.getByRole("button", { name: /reset filters/i }));
    expect(screen.getByText("Master User")).toBeInTheDocument();

    // Search for existing person in peopleDirectory (not yet in season) -> click to autofill Add modal
    const searchInput = screen.getByPlaceholderText(/search by name or email/i);
    await user.type(searchInput, "Youssef");
    const autofillOpt = screen.getByRole("option", { name: /Youssef Alumni/i });
    await user.click(autofillOpt);

    expect(screen.getByLabelText(/full name/i)).toHaveValue("Youssef Alumni");
    expect(screen.getByLabelText(/email address/i)).toHaveValue("youssef@cu.edu.eg");
    await user.click(screen.getByRole("button", { name: /close dialog/i }));

    // Search for non-existent member -> inline Add option prefills modal
    await user.clear(searchInput);
    await user.type(searchInput, "brandnew@cu.edu.eg");
    await user.click(
      screen.getByRole("option", { name: /add .*brandnew@cu\.edu\.eg.* as new member/i })
    );
    expect(screen.getByLabelText(/email address/i)).toHaveValue("brandnew@cu.edu.eg");
  });

  it("shows Google-style search suggestions with active members, directory matches, and default-Enter add-new-member even when matches exist", async () => {
    const user = userEvent.setup();
    render(
      <RosterManagerView
        members={[
          {
            id: "m-1",
            personId: "p-1",
            fullName: "Nourhan Khaled",
            email: "nourhan@cu.edu.eg",
            committeeName: "AI and Machine Learning",
            role: "member",
            isActive: true,
          },
        ]}
        peopleDirectory={[
          {
            id: "p-2",
            fullName: "Nour Eldin",
            email: "nour.eldin@cu.edu.eg",
          },
        ]}
        currentUserRole="master_admin"
      />
    );

    const searchInput = screen.getByPlaceholderText(/search by name or email/i);
    await user.type(searchInput, "Nour");

    // Dropdown immediately opens showing BOTH existing active match, inactive directory match, AND add-new option
    const listbox = screen.getByRole("listbox", { name: /roster search suggestions/i });
    expect(listbox).toBeInTheDocument();
    const options = within(listbox).getAllByRole("option");
    expect(options.length).toBe(3);
    expect(options[0]).toHaveTextContent(/Nourhan Khaled/i);
    expect(options[1]).toHaveTextContent(/Nour Eldin/i);
    expect(options[2]).toHaveTextContent(/Add .*Nour.* as new member/i);

    // Pressing Enter directly (default without arrowing down) opens Add Member modal prefilled with "Nour"
    await user.keyboard("{Enter}");
    expect(
      screen.getByRole("dialog", { name: /add member to roster/i })
    ).toBeInTheDocument();
    expect(screen.getByLabelText(/full name/i)).toHaveValue("Nour");

    // Close modal, refocus search, ArrowDown twice to select the directory match ("Nour Eldin"), press Enter
    await user.click(screen.getByRole("button", { name: /close dialog/i }));
    await user.click(searchInput);
    await user.keyboard("{ArrowDown}{ArrowDown}{Enter}");
    expect(screen.getByLabelText(/full name/i)).toHaveValue("Nour Eldin");
    expect(screen.getByLabelText(/email address/i)).toHaveValue("nour.eldin@cu.edu.eg");
  });

  it("renders clickable WhatsApp phone links and keeps a disabled greyed-out Remove button on Master Admin rows for alignment", () => {
    render(
      <RosterManagerView
        currentUserRole="master_admin"
        members={[
          {
            id: "m-master",
            personId: "p-master",
            fullName: "Sheref Master",
            email: "master@embs.test",
            phoneNumber: "+201012345678",
            committeeName: "Unassigned",
            role: "master_admin",
            isActive: true,
          },
          {
            id: "m-head",
            personId: "p-head",
            fullName: "Salma AI Head",
            email: "head.ai@embs.test",
            phoneNumber: "+201123456789",
            committeeName: "AI and Machine Learning",
            role: "committee_head",
            isActive: true,
          },
        ]}
      />
    );

    const waLink = screen.getByRole("link", {
      name: /message sheref master on whatsapp/i,
    });
    expect(waLink).toHaveAttribute("href", "https://wa.me/201012345678");
    expect(waLink).toHaveAttribute("target", "_blank");

    // Both rows have a Remove button so columns stay aligned; master_admin's is disabled
    const masterRow = screen
      .getByText("Sheref Master")
      .closest<HTMLElement>('[role="row"]')!;
    const headRow = screen
      .getByText("Salma AI Head")
      .closest<HTMLElement>('[role="row"]')!;

    const masterRemoveBtn = within(masterRow).getByRole("button", {
      name: /remove/i,
    });
    expect(masterRemoveBtn).toBeDisabled();

    const headRemoveBtn = within(headRow).getByRole("button", {
      name: /remove/i,
    });
    expect(headRemoveBtn).not.toBeDisabled();
  });

  it("stacks HR Member Committee Assignment cards and constrains selects and modals for mobile viewports", async () => {
    const user = userEvent.setup();
    render(
      <RosterManagerView
        currentUserRole="master_admin"
        members={[
          {
            id: "m-hr-long",
            personId: "p-hr-long",
            fullName: "Omar Alaa Eldin Naeem Ali Mohamed Youssef",
            email: "oa0734246@gmail.com",
            committeeName: "Unassigned",
            committeeId: null,
            role: "hr_member",
            isActive: true,
          },
        ]}
      />
    );

    // HR Member Committee Assignment card must stack vertically with min-w-0 and a full-width select
    const hrSelect = screen.getByLabelText(
      /assign tracked committee for hr member omar alaa eldin/i
    );
    expect(hrSelect.className).toContain("w-full");
    expect(hrSelect.className).toContain("min-w-0");
    const hrCard = hrSelect.closest("div.flex.min-w-0.flex-col")!;
    expect(hrCard).not.toBeNull();
    expect(hrCard.className).toContain("flex-col");
    expect(hrCard.className).toContain("min-w-0");

    // Filter selects must have min-w-0 and max-w-full so long committee names never clip on mobile
    const committeeFilter = screen.getByLabelText("Filter by committee");
    expect(committeeFilter.className).toContain("min-w-0");
    expect(committeeFilter.className).toContain("max-w-full");

    // Add Member modal panel must support vertical scroll on mobile viewports
    await user.click(screen.getByRole("button", { name: /add member/i }));
    const dialog = screen.getByRole("dialog", { name: /add member to roster/i });
    expect(dialog.className).toContain("max-h-[90vh]");
    const scrollableBody = dialog.querySelector(".overflow-y-auto");
    expect(scrollableBody).not.toBeNull();
  });

  it("lets HR Admin assign and remove multiple tracked committees on a single hr_member and updates coverage", async () => {
    const user = userEvent.setup();
    const handleAssignTracked = vi.fn().mockResolvedValue({ ok: true });

    render(
      <RosterManagerView
        currentUserRole="hr_admin"
        availableCommittees={[
          { id: "comm-hr", name: "Human Resources", slug: "human-resources" },
          { id: "comm-ai", name: "AI & ML", slug: "ai-ml" },
          { id: "comm-robotics", name: "Robotics", slug: "robotics" },
        ]}
        members={[
          {
            id: "m-hr-1",
            personId: "p-hr-1",
            fullName: "Nourhan HR",
            email: "nourhan@cu.edu.eg",
            committeeId: "comm-ai",
            trackedCommitteeIds: ["comm-ai"],
            committeeName: "Tracks AI & ML",
            role: "hr_member",
            isActive: true,
          },
        ]}
        onAssignHrTrackedCommittees={handleAssignTracked}
      />
    );

    // Initially Robotics is uncovered
    expect(screen.getByText(/1 committee needs? an hr member/i)).toBeInTheDocument();

    // Add Robotics as a second tracked committee via the HR Assignments card select
    const hrCardSelect = screen.getByLabelText(
      /assign tracked committee for hr member nourhan hr/i
    );
    await user.click(hrCardSelect);
    await user.click(
      within(
        screen.getByRole("listbox", {
          name: /assign tracked committee for hr member nourhan hr/i,
        })
      ).getByRole("option", { name: /robotics/i })
    );

    expect(handleAssignTracked).toHaveBeenCalledWith("m-hr-1", [
      "comm-ai",
      "comm-robotics",
    ]);
    expect(screen.getByText(/all committees covered/i)).toBeInTheDocument();

    // Remove AI & ML pill while keeping Robotics
    const removeButtons = screen.getAllByRole("button", {
      name: /remove ai & ml from nourhan hr/i,
    });
    await user.click(removeButtons[0]);

    expect(handleAssignTracked).toHaveBeenLastCalledWith("m-hr-1", [
      "comm-robotics",
    ]);
    expect(screen.getByText(/1 committee needs? an hr member/i)).toBeInTheDocument();
  });

  it("locks hr_admin to Human Resources and excludes Human Resources from member and committee_head committee dropdowns", async () => {
    const user = userEvent.setup();
    render(
      <RosterManagerView
        currentUserRole="master_admin"
        availableCommittees={[
          { id: "comm-hr", name: "Human Resources", slug: "human-resources" },
          { id: "comm-ai", name: "AI & ML", slug: "ai-ml" },
          { id: "comm-robotics", name: "Robotics", slug: "robotics" },
        ]}
        members={[
          {
            id: "m-hr-admin",
            personId: "p-hr-admin",
            fullName: "Sara HR Head",
            email: "sara.hr@cu.edu.eg",
            committeeId: "comm-hr",
            committeeName: "Human Resources",
            role: "hr_admin",
            isActive: true,
          },
          {
            id: "m-head-ai",
            personId: "p-head-ai",
            fullName: "Salma AI Head",
            email: "salma.ai@cu.edu.eg",
            committeeId: "comm-ai",
            committeeName: "AI & ML",
            role: "committee_head",
            isActive: true,
          },
          {
            id: "m-reg",
            personId: "p-reg",
            fullName: "Omar Regular",
            email: "omar.reg@cu.edu.eg",
            committeeId: "comm-robotics",
            committeeName: "Robotics",
            role: "member",
            isActive: true,
          },
        ]}
      />
    );

    // HR Admin has fixed "Human Resources" committee display and NO editable committee dropdown
    expect(
      screen.queryByLabelText("Assign committee for Sara HR Head")
    ).not.toBeInTheDocument();
    const table = screen.getByRole("table");
    expect(within(table).getByText("Human Resources")).toBeInTheDocument();

    // Committee Head and Member inline committee selects must NOT offer Human Resources
    const headSelect = screen.getByLabelText("Assign committee for Salma AI Head");
    expect(
      within(headSelect).queryByRole("option", { name: "Human Resources" })
    ).not.toBeInTheDocument();
    const memberSelect = screen.getByLabelText("Assign committee for Omar Regular");
    expect(
      within(memberSelect).queryByRole("option", { name: "Human Resources" })
    ).not.toBeInTheDocument();

    // Add Member modal also excludes Human Resources for member & committee_head
    await user.click(screen.getByRole("button", { name: /add member/i }));
    const dialog = screen.getByRole("dialog", { name: /add member to roster/i });
    const modalCommSelect = within(dialog).getByLabelText(/^committee$/i);
    expect(
      within(modalCommSelect).queryByRole("option", { name: "Human Resources" })
    ).not.toBeInTheDocument();
  });

  it("clears incompatible fields on role switch, clears CSV preview on edit, shows partial import errors, and clears stale committee on inline role demotion", async () => {
    const user = userEvent.setup();
    const onAddMember = vi.fn().mockResolvedValue({ ok: true, memberId: "m-new" });
    const onBulkImport = vi.fn().mockResolvedValue({
      ok: true,
      importedCount: 1,
      skippedCount: 1,
      errors: ["Line 2: Invalid phone number"],
      imported: [
        {
          id: "m-imp-hr",
          personId: "p-imp-hr",
          fullName: "Nour HR",
          email: "nour.hr@cu.edu.eg",
          role: "hr_member",
          committeeId: "comm-hr",
          trackedCommitteeId: "comm-ai-ml",
          trackedCommitteeIds: ["comm-ai-ml"],
        },
      ],
    });
    const onAssignRole = vi.fn().mockResolvedValue({ ok: true });

    render(
      <RosterManagerView
        members={[
          {
            id: "m-salma",
            fullName: "Salma AI",
            email: "salma@cu.edu.eg",
            committeeId: "comm-ai-ml",
            committeeName: "AI and Machine Learning",
            role: "member",
            isActive: true,
          },
        ]}
        currentUserRole="master_admin"
        onAddMember={onAddMember}
        onBulkImport={onBulkImport}
        onAssignRole={onAssignRole}
      />
    );

    // 1. Add Member modal clears previously selected fields when role switches
    await user.click(screen.getByRole("button", { name: /add member/i }));
    const addDialog = screen.getByRole("dialog", { name: /add member to roster/i });
    await user.type(within(addDialog).getByLabelText(/full name/i), "Tariq Master");
    await user.type(within(addDialog).getByLabelText(/email address/i), "tariq@cu.edu.eg");
    await user.click(within(addDialog).getByLabelText(/^committee$/i));
    await user.click(
      within(screen.getByRole("listbox", { name: /^committee$/i })).getByRole(
        "option",
        { name: /ai and machine learning/i }
      )
    );
    await user.click(within(addDialog).getByLabelText(/member role/i));
    await user.click(
      within(
        screen.getByRole("listbox", { name: /member role/i })
      ).getByRole("option", { name: /^master admin$/i })
    );
    await user.click(within(addDialog).getByRole("button", { name: /^add to roster$/i }));

    expect(onAddMember).toHaveBeenCalledWith(
      expect.objectContaining({
        role: "master_admin",
        committeeId: null,
      })
    );

    // 2. Switching back to member starts with empty committee instead of leftover selection
    await user.click(screen.getByRole("button", { name: /add member/i }));
    const addDialog2 = screen.getByRole("dialog", { name: /add member to roster/i });
    const commSel2 = within(addDialog2).getByLabelText(/^committee$/i) as HTMLInputElement;
    expect(commSel2.value).toBe("Unassigned");
    await user.click(within(addDialog2).getByRole("button", { name: /cancel/i }));

    // 3. Editing CSV textarea clears preview & disables Confirm Import; partial errors display; imported hr_member shows "Tracks ..."
    await user.click(screen.getByRole("button", { name: /csv bulk import/i }));
    const importDialog = screen.getByRole("dialog", { name: /csv bulk import/i });
    const textarea = within(importDialog).getByLabelText(/csv roster content/i);
    await user.type(textarea, "Nour HR,nour.hr@cu.edu.eg,ai-and-machine-learning,hr_member");
    await user.click(within(importDialog).getByRole("button", { name: /validate & preview/i }));
    expect(within(importDialog).getByRole("button", { name: /confirm import \(1\)/i })).toBeEnabled();

    await user.type(textarea, "\nExtra,extra@cu.edu.eg,ai-ml,member");
    expect(within(importDialog).getByRole("button", { name: /confirm import \(0\)/i })).toBeDisabled();

    await user.click(within(importDialog).getByRole("button", { name: /validate & preview/i }));
    await user.click(within(importDialog).getByRole("button", { name: /confirm import/i }));

    expect(await screen.findByText(/Line 2: Invalid phone number/i)).toBeInTheDocument();
    const table = screen.getByRole("table");
    const nourCommSelect = within(table).getByLabelText(
      "Assign committee for Nour HR"
    ) as HTMLInputElement;
    expect(nourCommSelect.value).toBe("AI and Machine Learning");

    // 4. Inline role change to master_admin clears stale committee column to Unassigned
    const salmaRoleSelect = screen.getByLabelText("Assign role for Salma AI");
    await user.click(salmaRoleSelect);
    await user.click(
      within(
        screen.getByRole("listbox", { name: "Assign role for Salma AI" })
      ).getByRole("option", { name: /^master$/i })
    );
    const salmaCommitteeAndRole = salmaRoleSelect.closest("div.grid") ?? salmaRoleSelect.parentElement?.parentElement?.parentElement?.parentElement;
    expect(salmaCommitteeAndRole).not.toBeNull();
    expect(
      within(salmaCommitteeAndRole as HTMLElement).getByDisplayValue("Unassigned")
    ).toBeInTheDocument();
  });
});
