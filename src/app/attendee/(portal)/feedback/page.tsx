import { Suspense } from "react";
import type { Metadata } from "next";
import { PortalFeedbackView } from "@/components/portal/portal-feedback-view";
import { MemberListLoadingState } from "@/components/states/loading-state";
import { requireAttendeeSession } from "@/lib/portal-guards";
import { getAttendeeFeedback } from "@/services/attendee.service";

export const metadata: Metadata = {
  title: "Published feedback",
  description:
    "Published feedback and notices shared with you by your workshop instructors, Committee Head, and HR.",
};

async function AttendeeFeedbackContent() {
  const session = await requireAttendeeSession();
  const feedback = await getAttendeeFeedback(session.participantId);

  return <PortalFeedbackView items={feedback} />;
}

export default function AttendeeFeedbackPage() {
  return (
    <Suspense fallback={<MemberListLoadingState />}>
      <AttendeeFeedbackContent />
    </Suspense>
  );
}
