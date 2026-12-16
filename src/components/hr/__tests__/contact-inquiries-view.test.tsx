import { describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  ContactInquiriesView,
  type ContactInquiryViewItem,
} from "@/components/hr/contact-inquiries-view";

const SAMPLE_INQUIRIES: ContactInquiryViewItem[] = [
  {
    id: "inq-1",
    name: "Omar Tarek",
    email: "omar@example.com",
    organization: "Cairo MedTech",
    topic: "Partnership & Sponsorship",
    message: "Interested in partnering with IEEE EMBS CUSB for chapter events.",
    status: "new",
    submittedAt: "2026-12-16T13:00:00.000Z",
    createdAt: "2026-12-16T13:00:02.000Z",
  },
  {
    id: "inq-2",
    name: "Mona Adel",
    email: "mona@example.com",
    organization: null,
    topic: "Membership",
    message: "When do applications open for the embedded systems committee?",
    status: "replied",
    submittedAt: "2026-12-15T10:30:00.000Z",
    createdAt: "2026-12-15T10:30:01.000Z",
  },
];

describe("ContactInquiriesView", () => {
  it("renders inquiries, filters by status and search, and triggers status updates", async () => {
    const user = userEvent.setup();
    const onUpdateStatus = vi.fn().mockResolvedValue({ ok: true });

    render(
      <ContactInquiriesView
        inquiries={SAMPLE_INQUIRIES}
        onUpdateStatus={onUpdateStatus}
      />
    );

    expect(screen.getByText("Omar Tarek")).toBeInTheDocument();
    expect(screen.getByText("Cairo MedTech")).toBeInTheDocument();
    expect(screen.getByText("Mona Adel")).toBeInTheDocument();

    // Filter to New only
    await user.click(screen.getByRole("button", { name: /^New/i }));
    expect(screen.getByText("Omar Tarek")).toBeInTheDocument();
    expect(screen.queryByText("Mona Adel")).not.toBeInTheDocument();

    // Mark as Read
    await user.click(screen.getByRole("button", { name: /mark as read/i }));
    await waitFor(() => {
      expect(onUpdateStatus).toHaveBeenCalledWith({
        inquiryId: "inq-1",
        status: "read",
      });
    });

    // Switch back to All and search
    await user.click(screen.getByRole("button", { name: /^All/i }));
    const searchInput = screen.getByPlaceholderText(/search by name, email/i);
    await user.type(searchInput, "embedded");
    expect(screen.getByText("Mona Adel")).toBeInTheDocument();
    expect(screen.queryByText("Omar Tarek")).not.toBeInTheDocument();
  });

  it("shows an empty state when there are no contact inquiries", () => {
    render(<ContactInquiriesView inquiries={[]} />);
    expect(screen.getByText(/no contact inquiries yet/i)).toBeInTheDocument();
  });
});
