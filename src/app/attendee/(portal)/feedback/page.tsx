import { Suspense } from "react";
import type { Metadata } from "next";
import { FeedbackList } from "@/components/data-display/feedback-list";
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

  return (
    <div className="space-y-6">
      <div className="border-b border-border pb-4">
        <h1 className="font-heading text-2xl font-bold text-[#002855]">
          Feedback
        </h1>
      </div>

      <FeedbackList items={feedback} />
    </div>
  );
}

export default function AttendeeFeedbackPage() {
  return (
    <Suspense fallback={<MemberListLoadingState />}>
      <AttendeeFeedbackContent />
    </Suspense>
  );
}
