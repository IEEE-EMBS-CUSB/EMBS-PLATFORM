import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { SettingsTab } from "@/components/events/tabs/settings-tab";
import { AttendeesTab } from "@/components/events/tabs/attendees-tab";
import { CampaignsDirectoryView } from "@/components/events/campaigns-directory-view";
import { PublicEventShell } from "@/components/events/public-event-shell";
import { EventRegisterForm } from "@/components/events/event-register-form";
import type {
  AdminAttendeeRow,
  AdminCampaignViewData,
  AdminPermissionsFlags,
} from "@/components/events/tabs/types";

const mockPush = vi.fn();
const mockReplace = vi.fn();
const mockRefresh = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: mockPush,
    replace: mockReplace,
    refresh: mockRefresh,
  }),
}));

const mockUpdateSettings = vi.fn().mockResolvedValue({ ok: true });
const mockAddSlugAlias = vi.fn().mockResolvedValue({ ok: true, aliasId: "al-1", slug: "cubes" });
const mockRemoveSlugAlias = vi.fn().mockResolvedValue({ ok: true });
const mockRenamePrimarySlug = vi.fn().mockResolvedValue({ ok: true, slug: "cubes-2027" });

vi.mock("@/app/events-admin/actions", () => ({
  changeCampaignStatusAction: vi.fn().mockResolvedValue({ ok: true }),
  createCampaignAction: vi.fn().mockResolvedValue({ ok: true, campaignId: "c-1", slug: "demo" }),
  createCampaignSessionAction: vi.fn().mockResolvedValue({ ok: true }),
  deleteCampaignSessionAction: vi.fn().mockResolvedValue({ ok: true }),
  updateCampaignSessionAction: vi.fn().mockResolvedValue({ ok: true }),
  updateCampaignSettingsAction: (...args: unknown[]) => mockUpdateSettings(...args),
  addCampaignSlugAliasAction: (...args: unknown[]) => mockAddSlugAlias(...args),
  removeCampaignSlugAliasAction: (...args: unknown[]) => mockRemoveSlugAlias(...args),
  renameCampaignPrimarySlugAction: (...args: unknown[]) => mockRenamePrimarySlug(...args),
  approveRegistrationAction: vi.fn().mockResolvedValue({ ok: true }),
  rejectRegistrationAction: vi.fn().mockResolvedValue({ ok: true }),
  resendAttendeeQrAction: vi.fn().mockResolvedValue({ ok: true }),
  verifyRegistrationFieldAction: vi.fn().mockResolvedValue({ ok: true, fieldVerifications: {} }),
  confirmRegistrationArrivalAction: vi.fn().mockResolvedValue({ ok: true }),
  resetRegistrationArrivalAction: vi.fn().mockResolvedValue({ ok: true }),
  setRegistrationCateringAction: vi.fn().mockResolvedValue({ ok: true }),
}));

vi.mock("@/lib/image-palette", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/image-palette")>();
  return {
    ...actual,
    extractPaletteFromImageSource: vi.fn(async (src: string | File) => {
      if (typeof src === "string" && src.includes("banner")) {
        return ["#aa1122", "#334455"];
      }
      if (typeof src === "string" && src.includes("logo")) {
        return ["#11aa44", "#ffdd00"];
      }
      return ["#772583"];
    }),
  };
});

function makeCampaign(overrides: Partial<AdminCampaignViewData> = {}): AdminCampaignViewData {
  return {
    id: "camp-1",
    slug: "cubes-2027",
    aliases: [{ id: "al-existing", slug: "cubes" }],
    title: "CUBES 2027",
    description: null,
    locationName: null,
    locationUrl: null,
    status: "draft",
    startsAt: null,
    endsAt: null,
    registrationDeadline: null,
    isRegistrationOpen: false,
    isBookingOpen: false,
    maxRegistrations: null,
    maxSessionsPerAttendee: null,
    requiresNationalId: true,
    requiresUniversity: true,
    requiresFaculty: true,
    requiresMajor: true,
    requiresPayment: false,
    requiresApproval: true,
    hasSessions: true,
    hasCatering: false,
    brandingJson: {
      headerImageUrl: "https://res.cloudinary.com/demo/image/upload/v1/banner.png",
      logoUrl: "https://res.cloudinary.com/demo/image/upload/v1/logo.png",
    },
    customFieldsJson: [],
    ...overrides,
  };
}

const FULL_PERMS: AdminPermissionsFlags = {
  isMasterAdmin: true,
  staffRole: "lead",
  canManageSettings: true,
  canApprove: true,
  canCancelBookings: true,
  canCheckIn: true,
  canManageCatering: true,
  canManageOrganizers: true,
  canExport: true,
  canViewStats: true,
  canViewAudit: true,
  canAssignLead: true,
  canAssignStaff: true,
  canArchive: true,
};

describe("Event workspace enhancements UI", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("SettingsTab renders grouped toggles, extracted banner & logo color rows on mount, and inline field errors", async () => {
    const user = userEvent.setup();
    render(
      <SettingsTab
        campaign={makeCampaign()}
        sessions={[]}
        permissions={FULL_PERMS}
        portalOrigin="http://localhost:3000"
      />
    );

    // Grouped toggles headings
    expect(screen.getByText(/Registration & Approval/i)).toBeInTheDocument();
    expect(screen.getByText(/Attendee Form Fields/i)).toBeInTheDocument();
    expect(screen.getByText(/Event Modules/i)).toBeInTheDocument();

    // Banner Colors and Logo Colors rows populate automatically from already-saved URLs
    await waitFor(() => {
      expect(screen.getByText(/Banner Colors/i)).toBeInTheDocument();
      expect(screen.getByText(/Logo Colors/i)).toBeInTheDocument();
    });
    expect(screen.getByRole("button", { name: /Select banner color #aa1122/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Select logo color #11aa44/i })).toBeInTheDocument();

    // Click an extracted banner color swatch and verify accent hex updates
    await user.click(screen.getByRole("button", { name: /Select banner color #aa1122/i }));
    expect(
      screen.getByLabelText(/Accent Color \(IEEE Brand Presets\)/i)
    ).toHaveValue("#aa1122");

    // Clearing Event Title and saving highlights the title input inline instead of failing silently
    const titleInput = screen.getByLabelText(/Event Title/i);
    await user.clear(titleInput);
    await user.click(screen.getByRole("button", { name: /Save Campaign Settings/i }));

    expect(titleInput).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByText(/Event title is required/i)).toBeInTheDocument();
    expect(mockUpdateSettings).not.toHaveBeenCalled();
  });

  it("SettingsTab supports adding aliases and confirming primary slug rename", async () => {
    const user = userEvent.setup();
    render(
      <SettingsTab
        campaign={makeCampaign()}
        sessions={[]}
        permissions={FULL_PERMS}
        portalOrigin="http://localhost:3000"
      />
    );

    expect(screen.getAllByText("/e/cubes-2027").length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText("/e/cubes").length).toBeGreaterThanOrEqual(1);

    // Add a new alias
    await user.type(screen.getByLabelText(/Add alias slug/i), "cubes-latest");
    await user.click(screen.getByRole("button", { name: /Add Alias/i }));
    await waitFor(() => {
      expect(mockAddSlugAlias).toHaveBeenCalledWith("cubes-2027", "cubes-latest", {
        forceReassign: false,
      });
    });

    // Primary slug change requires explicit confirmation step
    await user.click(screen.getByRole("button", { name: /Change Primary Slug/i }));
    const slugInput = screen.getByLabelText(/New Primary Slug/i);
    await user.clear(slugInput);
    await user.type(slugInput, "cubes-2027-v2");
    await user.click(screen.getByRole("button", { name: /Confirm Slug Change/i }));

    await waitFor(() => {
      expect(mockRenamePrimarySlug).toHaveBeenCalledWith("cubes-2027", "cubes-2027-v2", {
        keepOldAsAlias: false,
        forceReassign: false,
      });
    });
  });

  it("CampaignsDirectoryView hides Master Admin role footer label and shows Preview button on drafts", () => {
    render(
      <CampaignsDirectoryView
        campaigns={[
          {
            id: "c-1",
            slug: "focus",
            aliases: ["focus-live"],
            title: "FOCUS",
            description: null,
            status: "draft",
            seasonId: "s-1",
            seasonName: "2026/2027",
            startsAt: null,
            isRegistrationOpen: false,
            isBookingOpen: false,
            maxRegistrations: null,
            myRole: "master_admin",
            counts: { total: 1, approved: 1, checkedIn: 1 },
          },
          {
            id: "c-2",
            slug: "summit",
            aliases: [],
            title: "Summit",
            description: null,
            status: "draft",
            seasonId: "s-1",
            seasonName: "2026/2027",
            startsAt: null,
            isRegistrationOpen: false,
            isBookingOpen: false,
            maxRegistrations: null,
            myRole: "lead",
            counts: { total: 0, approved: 0, checkedIn: 0 },
          },
        ]}
        seasons={[{ id: "s-1", name: "2026/2027", status: "active" }]}
        selectedSeasonFilter="active"
        activeSeasonId="s-1"
        isMasterAdmin={true}
      />
    );

    // Master Admin label is hidden on the card footer, while Lead role is still shown cleanly
    expect(screen.queryByText("Master Admin")).toBeNull();
    expect(screen.getByText(/Event Lead/i)).toBeInTheDocument();
    // Alias slug shown on card
    expect(screen.getByText("/e/focus-live")).toBeInTheDocument();
    // Draft cards have Preview link for authorized leads/masters
    expect(screen.getAllByRole("link", { name: /Preview/i })).toHaveLength(2);
  });

  it("PublicEventShell & EventRegisterForm show Draft Preview banner and full form preview even when registration is closed", () => {
    render(
      <PublicEventShell
        slug="focus"
        title="FOCUS"
        hasSessions={false}
        activeSection="register"
        draftPreview={{ adminHref: "/events-admin/focus" }}
      >
        <EventRegisterForm
          slug="focus"
          title="FOCUS"
          isRegistrationOpen={false}
          remainingRegistrations={null}
          requiresNationalId={false}
          requiresPayment={false}
          requiresApproval={true}
          hasSessions={false}
          branding={{}}
          customFields={[]}
          universities={[{ id: 1, name: "Cairo University" }]}
          faculties={[{ id: 1, name: "Engineering" }]}
          isDraftPreview={true}
        />
      </PublicEventShell>
    );

    expect(screen.getByText(/Only you can see this/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/Full Name \*/i)).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /Preview Only/i })
    ).toBeDisabled();
  });

  it("AttendeesTab Inspect modal still displays previously collected answers for removed custom fields", async () => {
    const user = userEvent.setup();
    const attendee: AdminAttendeeRow = {
      id: "reg-1",
      name: "Salma Adel",
      email: "salma@example.com",
      phone: "+201012345678",
      nationalId: null,
      isMale: false,
      university: "Cairo University",
      faculty: "Engineering",
      major: "SBME",
      nationalIdImg: null,
      paymentImg: null,
      customAnswers: {
        current_q: "Current answer",
        removed_tshirt: "Medium",
      },
      fieldVerifications: {},
      isApproved: true,
      approvedAt: new Date().toISOString(),
      isConfirmed: false,
      confirmedAt: null,
      isCateringReceived: false,
      cateringReceivedAt: null,
      lastEmailStatus: "sent",
      lastEmailAt: new Date().toISOString(),
      lastEmailError: null,
      createdAt: new Date().toISOString(),
    };

    render(
      <AttendeesTab
        campaign={makeCampaign({
          customFieldsJson: [
            { key: "current_q", label: "Current Question", type: "text" },
          ],
        })}
        attendees={[attendee]}
        permissions={FULL_PERMS}
      />
    );

    await user.click(screen.getByRole("button", { name: /Inspect/i }));
    expect(screen.getByText("Current answer")).toBeInTheDocument();
    expect(screen.getByText(/Previously Collected Answers/i)).toBeInTheDocument();
    expect(screen.getByText("Medium")).toBeInTheDocument();
  });

  it("PublicEventShell drops /e on dedicated events host and preserves ?preview=1 in draft preview nav links", () => {
    const { rerender } = render(
      <PublicEventShell
        slug="focus"
        title="FOCUS"
        hasSessions={true}
        activeSection="register"
        dedicatedEventsHost={true}
      >
        <div>Body</div>
      </PublicEventShell>
    );

    expect(
      screen.getByRole("link", { name: /^Registration$/i })
    ).toHaveAttribute("href", "/focus/register");
    expect(screen.getByRole("link", { name: /^Sessions$/i })).toHaveAttribute(
      "href",
      "/focus/sessions"
    );

    rerender(
      <PublicEventShell
        slug="focus"
        title="FOCUS"
        hasSessions={true}
        activeSection="register"
        dedicatedEventsHost={false}
        draftPreview={{ adminHref: "/events-admin/focus" }}
      >
        <div>Body</div>
      </PublicEventShell>
    );

    expect(
      screen.getByRole("link", { name: /^Registration$/i })
    ).toHaveAttribute("href", "/e/focus/register?preview=1");
    expect(screen.getByRole("link", { name: /^Sessions$/i })).toHaveAttribute(
      "href",
      "/e/focus/sessions?preview=1"
    );
  });

  it("CampaignsDirectoryView links published events to events.embs.ieeecusb.org and drafts to /e/*?preview=1", () => {
    render(
      <CampaignsDirectoryView
        eventsOrigin="https://events.embs.ieeecusb.org"
        campaigns={[
          {
            id: "c-pub",
            slug: "focus",
            aliases: ["focus-live"],
            title: "FOCUS Published",
            description: null,
            status: "published",
            seasonId: "s-1",
            seasonName: "2026/2027",
            startsAt: null,
            isRegistrationOpen: true,
            isBookingOpen: false,
            maxRegistrations: null,
            myRole: "master_admin",
            counts: { total: 5, approved: 5, checkedIn: 2 },
          },
          {
            id: "c-draft",
            slug: "summit",
            aliases: [],
            title: "Summit Draft",
            description: null,
            status: "draft",
            seasonId: "s-1",
            seasonName: "2026/2027",
            startsAt: null,
            isRegistrationOpen: false,
            isBookingOpen: false,
            maxRegistrations: null,
            myRole: "lead",
            counts: { total: 0, approved: 0, checkedIn: 0 },
          },
        ]}
        seasons={[{ id: "s-1", name: "2026/2027", status: "active" }]}
        selectedSeasonFilter="active"
        activeSeasonId="s-1"
        isMasterAdmin={true}
      />
    );

    expect(screen.getByText("/focus-live")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /^Public$/i })).toHaveAttribute(
      "href",
      "https://events.embs.ieeecusb.org/focus/register"
    );
    expect(screen.getByRole("link", { name: /^Preview$/i })).toHaveAttribute(
      "href",
      "/e/summit/register?preview=1"
    );
  });

  it("PublicEventShell adapts between 4:5 poster split layout and wide banner layout", () => {
    const { rerender } = render(
      <PublicEventShell
        slug="cubes-2027"
        title="CUBES 2027"
        hasSessions={false}
        activeSection="register"
        branding={{
          headerImageUrl: "https://res.cloudinary.com/demo/image/upload/poster.jpg",
          headerImageWidth: 819,
          headerImageHeight: 1024,
        }}
      >
        <div>Form</div>
      </PublicEventShell>
    );

    expect(
      document.querySelector('[data-slot="portal-event-hero"]')
    ).toHaveAttribute("data-layout", "poster");

    rerender(
      <PublicEventShell
        slug="cubes-2027"
        title="CUBES 2027"
        hasSessions={false}
        activeSection="register"
        branding={{
          headerImageUrl: "https://res.cloudinary.com/demo/image/upload/wide.jpg",
          headerImageWidth: 1920,
          headerImageHeight: 1080,
        }}
      >
        <div>Form</div>
      </PublicEventShell>
    );

    expect(
      document.querySelector('[data-slot="portal-event-hero"]')
    ).toHaveAttribute("data-layout", "wide");
  });
});
