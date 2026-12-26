import { Suspense } from "react";
import type { Metadata } from "next";
import { PortalFeedbackView } from "@/components/portal/portal-feedback-view";
import { MemberListLoadingState } from "@/components/states/loading-state";
import { requireMemberSession } from "@/lib/portal-guards";
import { getMemberFeedback } from "@/services/member.service";

export const metadata: Metadata = {
  title: "Published feedback",
  description:
    "Published feedback shared with you by committee heads and HR reviewers.",
};

async function MemberFeedbackContent() {
  const session = await requireMemberSession();
  const feedback = await getMemberFeedback(session.participantId);

  return <PortalFeedbackView items={feedback} />;
}

export default function MemberFeedbackPage() {
  return (
    <Suspense fallback={<MemberListLoadingState />}>
      <MemberFeedbackContent />
    </Suspense>
  );
}
