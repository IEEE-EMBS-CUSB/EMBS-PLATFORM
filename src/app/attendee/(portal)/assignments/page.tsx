import { Suspense } from "react";
import type { Metadata } from "next";
import { ClipboardList } from "lucide-react";
import { MemberDeliverablesView } from "@/components/member/deliverables-view";
import { MemberTasksLoadingState } from "@/components/states/loading-state";
import { requireAttendeeSession } from "@/lib/portal-guards";
import { getAttendeeWorkItems } from "@/services/attendee.service";

export const metadata: Metadata = {
  title: "Assignments",
  description:
    "Workshop assignments, deliverable submissions, and published rubric grades.",
};

async function AttendeeAssignmentsContent() {
  const session = await requireAttendeeSession();
  const allWork = await getAttendeeWorkItems(session.participantId);
  const assignments = allWork.filter((item) => item.workType !== "task");

  return (
    <MemberDeliverablesView
      title="Assignments"
      subtitle="Workshop deliverables assigned by your instructors or Committee Head."
      itemLabel="Assignment"
      pointsColumnLabel="Points"
      emptyIcon={<ClipboardList className="h-5 w-5" aria-hidden="true" />}
      emptyTitle="No assignments yet"
      emptyDescription="Workshop assignments from your instructors or Committee Head will appear here."
      items={assignments}
      accent="blue"
    />
  );
}

export default function AttendeeAssignmentsPage() {
  return (
    <Suspense fallback={<MemberTasksLoadingState />}>
      <AttendeeAssignmentsContent />
    </Suspense>
  );
}
