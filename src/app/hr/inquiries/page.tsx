import {
  ContactInquiriesView,
  type ContactInquiryViewItem,
} from "@/components/hr/contact-inquiries-view";
import { requireHrModule } from "@/lib/portal-guards";
import { listContactInquiriesAsActor } from "@/services/hr-ops/inquiries.service";
import { updateContactInquiryStatusAction } from "./actions";

export default async function HrInquiriesPage() {
  const { profile } = await requireHrModule("inquiries");
  let inquiries: ContactInquiryViewItem[] = [];

  try {
    const result = await listContactInquiriesAsActor({ profile });
    if (result.ok) {
      inquiries = result.inquiries.map((item) => ({
        id: item.id,
        name: item.name,
        email: item.email,
        organization: item.organization,
        topic: item.topic,
        message: item.message,
        status: item.status,
        submittedAt: item.submittedAt.toISOString(),
        createdAt: item.createdAt.toISOString(),
      }));
    }
  } catch {
    // Graceful fallback if DB is offline during build
  }

  return (
    <ContactInquiriesView
      inquiries={inquiries}
      onUpdateStatus={updateContactInquiryStatusAction}
    />
  );
}
