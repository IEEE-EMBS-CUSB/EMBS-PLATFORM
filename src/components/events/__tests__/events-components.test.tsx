import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { EventRegisterForm } from "@/components/events/event-register-form";
import { SessionBookingForm } from "@/components/events/session-booking-form";
import { AttendeeQrCheckInView } from "@/components/events/attendee-qr-checkin-view";

const mockRefresh = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: vi.fn(),
    refresh: mockRefresh,
  }),
}));

const mockConfirmArrival = vi.fn().mockResolvedValue({ ok: true });
const mockResetArrival = vi.fn().mockResolvedValue({ ok: true });
const mockSetCatering = vi.fn().mockResolvedValue({ ok: true });
const mockConfirmBooking = vi.fn().mockResolvedValue({ ok: true });
const mockResetBooking = vi.fn().mockResolvedValue({ ok: true });

vi.mock("@/app/events-admin/actions", () => ({
  confirmRegistrationArrivalAction: (...args: unknown[]) =>
    mockConfirmArrival(...args),
  resetRegistrationArrivalAction: (...args: unknown[]) =>
    mockResetArrival(...args),
  setRegistrationCateringAction: (...args: unknown[]) =>
    mockSetCatering(...args),
  confirmBookingAttendanceAction: (...args: unknown[]) =>
    mockConfirmBooking(...args),
  resetBookingAttendanceAction: (...args: unknown[]) =>
    mockResetBooking(...args),
}));

describe("Events UI Components", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("EventRegisterForm enforces mandatory fields, toggles 'Other' university input, and shows payment fees & custom fields", async () => {
    const user = userEvent.setup();
    render(
      <EventRegisterForm
        slug="cubes-2026"
        title="CUBES 2026"
        isRegistrationOpen={true}
        remainingRegistrations={42}
        requiresNationalId={true}
        requiresPayment={true}
        requiresApproval={true}
        hasSessions={true}
        branding={{
          fees: {
            amount: 150,
            currency: "EGP",
            vodafoneCash: "01012345678",
          },
        }}
        customFields={[
          {
            key: "tshirt",
            label: "T-Shirt Size",
            type: "select",
            options: ["M", "L"],
            required: true,
          },
        ]}
        universities={[{ id: 1, name: "Cairo University" }]}
        faculties={[{ id: 1, name: "Engineering" }]}
      />
    );

    expect(screen.getByText(/42 spots left/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/Full Name \*/i)).not.toHaveAttribute("placeholder");
    expect(screen.getByLabelText(/Gender \*/i)).toBeRequired();
    expect(screen.getByLabelText(/University \*/i)).toBeRequired();
    expect(screen.getByLabelText(/Faculty \*/i)).toBeRequired();
    expect(screen.getByLabelText(/Major \/ Department \*/i)).toBeRequired();
    expect(screen.getByText(/150 EGP/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/T-Shirt Size \*/i)).toBeInTheDocument();

    // Typing an unlisted university automatically marks it as custom (Other)
    await user.type(screen.getByLabelText(/University \*/i), "My Custom Uni");
    expect(
      screen.getByText(/Will be saved as custom \(Other\):/i)
    ).toBeInTheDocument();
  });

  it("EventRegisterForm renders closed state cleanly when registration is closed", () => {
    render(
      <EventRegisterForm
        slug="cubes-2026"
        title="CUBES 2026"
        isRegistrationOpen={false}
        closedReason="Deadline passed."
        remainingRegistrations={0}
        requiresNationalId={false}
        requiresPayment={false}
        requiresApproval={false}
        hasSessions={true}
        branding={{}}
        customFields={[]}
        universities={[]}
        faculties={[]}
      />
    );

    expect(screen.getByText("Registration Closed")).toBeInTheDocument();
    expect(screen.getByText("Deadline passed.")).toBeInTheDocument();
  });

  it("SessionBookingForm disables full slots, requires selecting a slot, and submits booking", async () => {
    const user = userEvent.setup();
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        ok: true,
        bookingId: "book-1",
        message: "Booking confirmed for CV Review!",
      }),
    });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <SessionBookingForm
        slug="cubes-2026"
        isBookingOpen={true}
        requiresNationalId={false}
        session={{
          id: "sess-1",
          name: "CV Review",
          category: "Career",
          date: "2026-09-19T07:00:00.000Z",
          durationMinutes: 30,
          description: "1-on-1 review",
          slotDurationMinutes: 15,
          bookingLimit: 2,
          remainingSlots: 1,
          isFull: false,
          slots: [
            {
              start: "2026-09-19T07:00:00.000Z",
              label: "10:00 AM",
              capacity: 1,
              booked: 1,
              remaining: 0,
            },
            {
              start: "2026-09-19T07:15:00.000Z",
              label: "10:15 AM",
              capacity: 1,
              booked: 0,
              remaining: 1,
            },
          ],
        }}
      />
    );

    // Full slot button is disabled
    expect(screen.getByRole("button", { name: /10:00 AM/i })).toBeDisabled();
    const openSlotBtn = screen.getByRole("button", { name: /10:15 AM/i });
    expect(openSlotBtn).toBeEnabled();

    await user.click(openSlotBtn);
    await user.type(
      screen.getByLabelText(/Registered Email Address \*/i),
      "student@cu.edu.eg"
    );
    await user.click(screen.getByRole("button", { name: /Confirm Booking/i }));

    await waitFor(() => {
      expect(screen.getByText("Seat Confirmed!")).toBeInTheDocument();
    });

    expect(fetchMock).toHaveBeenCalledWith(
      "/api/public/events/cubes-2026/book",
      expect.objectContaining({ method: "POST" })
    );
    vi.unstubAllGlobals();
  });

  it("AttendeeQrCheckInView triggers one-tap arrival, catering, and session attendance confirmations", async () => {
    const user = userEvent.setup();
    render(
      <AttendeeQrCheckInView
        campaignSlug="cubes-2026"
        campaignTitle="CUBES 2026"
        hasCatering={true}
        canCheckIn={true}
        canManageCatering={true}
        attendee={{
          id: "reg-1",
          name: "Nadia Karim",
          email: "nadia@cu.edu.eg",
          phone: "+201012345678",
          nationalId: "30205120101234",
          isMale: false,
          university: "Cairo University",
          faculty: "Engineering",
          major: "SBME",
          nationalIdImg: null,
          paymentImg: null,
          isApproved: true,
          approvedAt: "2026-09-10T10:00:00.000Z",
          isConfirmed: false,
          confirmedAt: null,
          isCateringReceived: false,
          cateringReceivedAt: null,
          bookings: [
            {
              bookingId: "b-1",
              sessionId: "s-1",
              sessionName: "Medical Imaging",
              category: "Workshop",
              date: "2026-09-19T08:00:00.000Z",
              durationMinutes: 60,
              slotDurationMinutes: 0,
              slotStart: null,
              confirmedAt: null,
            },
          ],
        }}
      />
    );

    await user.click(screen.getByRole("button", { name: /Confirm Arrival/i }));
    expect(mockConfirmArrival).toHaveBeenCalledWith("cubes-2026", "reg-1");

    await user.click(
      screen.getByRole("button", { name: /Mark Catering Received/i })
    );
    expect(mockSetCatering).toHaveBeenCalledWith("cubes-2026", "reg-1", true);

    await user.click(
      screen.getByRole("button", { name: /Confirm Attendance/i })
    );
    expect(mockConfirmBooking).toHaveBeenCalledWith(
      "cubes-2026",
      "b-1",
      "reg-1"
    );
  });

  it("AttendeeQrCheckInView renders QR auto-checkin banner and allows resetting arrival & session attendance", async () => {
    const user = userEvent.setup();
    render(
      <AttendeeQrCheckInView
        campaignSlug="cubes-2026"
        campaignTitle="CUBES 2026"
        campaignLocationName="Cairo University Main Hall"
        hasCatering={false}
        canCheckIn={true}
        canManageCatering={false}
        autoScanBanner="checked_in_now"
        attendee={{
          id: "reg-2",
          name: "Omar Ali",
          email: "omar@cu.edu.eg",
          phone: "+201012345678",
          nationalId: null,
          isMale: true,
          university: "Cairo University",
          faculty: "Engineering",
          major: "SBME",
          nationalIdImg: null,
          paymentImg: null,
          isApproved: true,
          approvedAt: "2026-09-10T10:00:00.000Z",
          isConfirmed: true,
          confirmedAt: "2026-09-19T08:00:00.000Z",
          isCateringReceived: false,
          cateringReceivedAt: null,
          bookings: [
            {
              bookingId: "b-2",
              sessionId: "s-1",
              sessionName: "Medical Imaging",
              category: "Workshop",
              date: "2026-09-19T08:00:00.000Z",
              location: "Hall 3201",
              durationMinutes: 60,
              slotDurationMinutes: 0,
              slotStart: null,
              confirmedAt: "2026-09-19T08:05:00.000Z",
            },
          ],
        }}
      />
    );

    expect(
      screen.getByText(/Auto Checked In via QR Scan!/i)
    ).toBeInTheDocument();
    expect(screen.getByText("Hall 3201")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /Reset Check-In/i }));
    expect(mockResetArrival).toHaveBeenCalledWith("cubes-2026", "reg-2");

    await user.click(screen.getByRole("button", { name: /^Reset$/i }));
    expect(mockResetBooking).toHaveBeenCalledWith("cubes-2026", "b-2", "reg-2");
  });
});
