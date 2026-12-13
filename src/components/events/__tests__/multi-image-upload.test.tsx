import { describe, expect, it, vi, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { SettingsTab } from "@/components/events/tabs/settings-tab";
import type { AdminCampaignViewData, AdminPermissionsFlags } from "@/components/events/tabs/types";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
}));

vi.mock("@/app/events-admin/actions", () => ({
  changeCampaignStatusAction: vi.fn(),
  createCampaignSessionAction: vi.fn(),
  deleteCampaignSessionAction: vi.fn(),
  updateCampaignSessionAction: vi.fn(),
  updateCampaignSettingsAction: vi.fn().mockResolvedValue({ ok: true }),
}));

function makeCampaign(): AdminCampaignViewData {
  return {
    id: "camp-1",
    slug: "embs-day",
    title: "EMBS Day",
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
    hasSessions: false,
    hasCatering: false,
    brandingJson: {},
    customFieldsJson: [],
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

describe("SettingsTab concurrent banner & logo image uploads", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("completes both banner and logo uploads independently when started concurrently", async () => {
    let resolveBanner!: (res: Response) => void;
    let resolveLogo!: (res: Response) => void;

    const fetchMock = vi.fn().mockImplementation((_url: string, init?: RequestInit) => {
      const fd = init?.body as FormData;
      const kind = fd.get("kind");
      if (kind === "header") {
        return new Promise<Response>((resolve) => {
          resolveBanner = resolve;
        });
      }
      return new Promise<Response>((resolve) => {
        resolveLogo = resolve;
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <SettingsTab
        campaign={makeCampaign()}
        sessions={[]}
        permissions={FULL_PERMS}
        portalOrigin="http://localhost:3000"
      />
    );

    const bannerInput = screen
      .getByLabelText("Upload header banner image")
      .querySelector("input[type='file']") as HTMLInputElement;
    const logoInput = screen
      .getByLabelText("Upload event logo image")
      .querySelector("input[type='file']") as HTMLInputElement;

    const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const bannerFile = new File([pngBytes], "banner.png", { type: "image/png" });
    const logoFile = new File([pngBytes], "logo.png", { type: "image/png" });

    // Start banner upload, then immediately start logo upload before banner completes
    fireEvent.change(bannerInput, { target: { files: [bannerFile] } });
    fireEvent.change(logoInput, { target: { files: [logoFile] } });

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    // Both slots must show Uploading... concurrently (single uploadingKind bug breaks this)
    expect(screen.getAllByText("Uploading...")).toHaveLength(2);

    // Logo finishes first — banner must still show Uploading...
    resolveLogo(
      new Response(
        JSON.stringify({
          ok: true,
          url: "https://res.cloudinary.com/demo/image/upload/v1/logo.png",
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      )
    );

    await waitFor(() => {
      expect(screen.getByAltText("Campaign logo preview")).toHaveAttribute(
        "src",
        "https://res.cloudinary.com/demo/image/upload/v1/logo.png"
      );
    });
    expect(screen.getAllByText("Uploading...")).toHaveLength(1);

    // Now banner finishes — both previews must be populated
    resolveBanner(
      new Response(
        JSON.stringify({
          ok: true,
          url: "https://res.cloudinary.com/demo/image/upload/v1/banner.png",
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      )
    );

    await waitFor(() => {
      expect(screen.getByAltText("Campaign header banner preview")).toHaveAttribute(
        "src",
        "https://res.cloudinary.com/demo/image/upload/v1/banner.png"
      );
    });
    expect(screen.queryByText("Uploading...")).not.toBeInTheDocument();
  });
});
