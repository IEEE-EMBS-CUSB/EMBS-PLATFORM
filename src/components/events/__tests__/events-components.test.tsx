import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { EventRegisterForm } from "@/components/events/event-register-form";
import { SessionBookingForm } from "@/components/events/session-booking-form";
import { AttendeeQrCheckInView } from "@/components/events/attendee-qr-checkin-view";
import { AttendeeTicketView } from "@/components/events/attendee-ticket-view";
import {
  SavedTicketBanner,
  SavedTicketNavTab,
} from "@/components/events/saved-ticket-banner";
import {
  loadStoredEventTicket,
  saveStoredEventTicket,
} from "@/lib/event-ticket-storage";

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
    window.localStorage.clear();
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

    // Typing an unlisted university shows clean "Use ..." option without exposing "Other" internals
    await user.type(screen.getByLabelText(/University \*/i), "My Custom Uni");
    expect(screen.getByText(/Use “My Custom Uni”/i)).toBeInTheDocument();
    expect(screen.queryByText(/saved as custom \(Other\)/i)).toBeNull();
  });

  it("EventRegisterForm still shows configured fee even when payment receipt upload is not required", () => {
    render(
      <EventRegisterForm
        slug="cubes-2026"
        title="CUBES 2026"
        isRegistrationOpen={true}
        remainingRegistrations={20}
        requiresNationalId={false}
        requiresPayment={false}
        requiresApproval={false}
        hasSessions={false}
        branding={{
          fees: {
            amount: 100,
            currency: "EGP",
            instructions: "Pay at the registration desk.",
          },
        }}
        customFields={[]}
        universities={[{ id: 1, name: "Cairo University" }]}
        faculties={[{ id: 1, name: "Engineering" }]}
      />
    );

    expect(screen.getByText(/Registration Fee: 100 EGP/i)).toBeInTheDocument();
    expect(screen.getByText(/Pay at the registration desk\./i)).toBeInTheDocument();
    expect(screen.queryByLabelText(/Payment Receipt Screenshot/i)).toBeNull();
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

  it("AttendeeTicketView shows event location/date/QR, hides attendance/catering edits, and supports sign-up & revoke", async () => {
    const user = userEvent.setup();
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ ok: true, message: "Done!" }),
    });
    vi.stubGlobal("fetch", mockFetch);

    render(
      <AttendeeTicketView
        token="signed-token-123"
        qrDataUrl="data:image/png;base64,fakeqr"
        data={{
          campaign: {
            id: "camp-1",
            slug: "cubes-2026",
            title: "CUBES 2026",
            description: "Annual conference",
            locationName: "Cairo University — Faculty of Engineering",
            locationUrl: "https://maps.google.com/?q=Cairo+University",
            startsAt: "2026-12-20T08:00:00Z",
            endsAt: "2026-12-20T16:00:00Z",
            isBookingOpen: true,
            hasSessions: true,
            maxSessionsPerAttendee: 3,
            brandingJson: {},
          },
          attendee: {
            id: "reg-1",
            name: "Mariam El-Sayed",
            email: "mariam@cu.edu.eg",
            isApproved: true,
            isConfirmed: false,
            confirmedAt: null,
          },
          checkInUrl: "http://localhost:3000/events-admin/cubes-2026/attendees/reg-1?scan=1",
          bookings: [
            {
              bookingId: "bk-1",
              sessionId: "sess-1",
              sessionName: "AI in Medical Imaging",
              category: "Workshop",
              date: "2026-12-20T08:00:00Z",
              durationMinutes: 90,
              location: "Hall 3201",
              slotStart: null,
              confirmedAt: null,
            },
          ],
          sessions: [
            {
              id: "sess-1",
              name: "AI in Medical Imaging",
              category: "Workshop",
              date: "2026-12-20T08:00:00Z",
              durationMinutes: 90,
              description: "Hands-on workshop",
              location: "Hall 3201",
              slotDurationMinutes: 0,
              parallelCapacity: 1,
              bookingLimit: 40,
              bookedCount: 10,
              remainingSlots: 30,
              isFull: false,
              bookingUrl: "/e/cubes-2026/sessions/sess-1",
            },
            {
              id: "sess-2",
              name: "Wearable Biosensors Lab",
              category: "Workshop",
              date: "2026-12-20T10:30:00Z",
              durationMinutes: 90,
              description: "Analog front-end lab",
              location: "Biomedical Lab 2",
              slotDurationMinutes: 0,
              parallelCapacity: 1,
              bookingLimit: 30,
              bookedCount: 5,
              remainingSlots: 25,
              isFull: false,
              bookingUrl: "/e/cubes-2026/sessions/sess-2",
            },
          ],
        }}
      />
    );

    // Event venue, map link, and attendee QR render
    expect(screen.getByText(/Cairo University — Faculty of Engineering/i)).toBeTruthy();
    expect(screen.getByRole("link", { name: /Open Map/i })).toBeTruthy();
    expect(screen.getByAltText(/Attendance QR code for Mariam El-Sayed/i)).toBeTruthy();

    // Attendees CANNOT mutate arrival check-in or catering
    expect(screen.queryByRole("button", { name: /Confirm Arrival/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /Catering/i })).toBeNull();

    // Revoking an unconfirmed booking calls DELETE endpoint
    await user.click(screen.getByRole("button", { name: /Revoke Sign-Up/i }));
    await waitFor(() => {
      expect(mockFetch).toHaveBeenCalledWith(
        "/api/public/events/cubes-2026/ticket/reg-1/bookings/bk-1?t=signed-token-123",
        expect.objectContaining({ method: "DELETE" })
      );
    });

    // Signing up for an open session calls POST endpoint
    await user.click(screen.getByRole("button", { name: /^Sign Up$/i }));
    await waitFor(() => {
      expect(mockFetch).toHaveBeenCalledWith(
        "/api/public/events/cubes-2026/ticket/reg-1/book",
        expect.objectContaining({ method: "POST" })
      );
    });

    // Opening My Ticket automatically saves to localStorage for returning visits
    const stored = loadStoredEventTicket("cubes-2026");
    expect(stored).not.toBeNull();
    expect(stored?.registrationId).toBe("reg-1");
    expect(stored?.token).toBe("signed-token-123");
    expect(stored?.attendeeName).toBe("Mariam El-Sayed");

    vi.unstubAllGlobals();
  });

  it("SavedTicketBanner displays live attendance status and SessionBookingForm books without requiring ID when ticket is saved", async () => {
    const user = userEvent.setup();
    saveStoredEventTicket({
      slug: "cubes-2026",
      registrationId: "reg-99",
      token: "tok-abc",
      attendeeName: "Mariam El-Sayed",
      isApproved: true,
      isConfirmed: false,
    });

    const mockFetch = vi.fn().mockImplementation(async (url: string) => {
      if (url.includes("/ticket/reg-99/book")) {
        return {
          ok: true,
          status: 201,
          json: async () => ({ ok: true, message: "Booked via saved ticket!" }),
        };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          ok: true,
          attendee: {
            id: "reg-99",
            name: "Mariam El-Sayed",
            email: "mariam@cu.edu.eg",
            isApproved: true,
            isConfirmed: true,
            confirmedAt: "2026-12-20T09:15:00Z",
          },
          bookingsCount: 2,
          bookedSessionIds: ["s-1", "s-2"],
        }),
      };
    });
    vi.stubGlobal("fetch", mockFetch);

    render(
      <>
        <SavedTicketNavTab slug="cubes-2026" isActive={false} />
        <SavedTicketBanner slug="cubes-2026" />
        <SessionBookingForm
          slug="cubes-2026"
          isBookingOpen={true}
          requiresNationalId={true}
          session={{
            id: "sess-3",
            name: "Biosignal Processing Lab",
            category: "Workshop",
            date: "2026-12-20T12:00:00Z",
            durationMinutes: 60,
            description: "Hands-on lab",
            slotDurationMinutes: 0,
            bookingLimit: 25,
            remainingSlots: 10,
            isFull: false,
          }}
        />
      </>
    );

    // My Ticket nav tab remains visible & clickable on Registration/Sessions when ticket is saved
    const navTab = screen.getByRole("link", { name: /^My Ticket$/i });
    expect(navTab).toHaveAttribute(
      "href",
      "/e/cubes-2026/ticket/reg-99?t=tok-abc"
    );

    // Banner loads live attendance status ("Checked In" + "2 sessions booked")
    await waitFor(() => {
      expect(screen.getByText(/Welcome back, Mariam El-Sayed/i)).toBeTruthy();
      expect(screen.getByText(/Checked In/i)).toBeTruthy();
      expect(screen.getByText(/2 sessions booked/i)).toBeTruthy();
    });

    // SessionBookingForm hides National ID input and books directly using saved token
    expect(screen.queryByLabelText(/National ID/i)).toBeNull();
    expect(screen.getByText(/Booking as Mariam El-Sayed/i)).toBeTruthy();

    await user.click(screen.getByRole("button", { name: /Confirm Booking/i }));
    await waitFor(() => {
      expect(mockFetch).toHaveBeenCalledWith(
        "/api/public/events/cubes-2026/ticket/reg-99/book",
        expect.objectContaining({
          method: "POST",
          body: JSON.stringify({
            token: "tok-abc",
            sessionId: "sess-3",
            slotStart: null,
          }),
        })
      );
    });
    expect(screen.getByText(/Booked via saved ticket!/i)).toBeTruthy();

    // Clicking Forget clears localStorage
    await user.click(
      screen.getByRole("button", { name: /Forget saved ticket on this device/i })
    );
    expect(loadStoredEventTicket("cubes-2026")).toBeNull();

    vi.unstubAllGlobals();
  });
});
