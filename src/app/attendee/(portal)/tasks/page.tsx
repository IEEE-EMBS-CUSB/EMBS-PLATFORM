import { Suspense } from "react";
import type { Metadata } from "next";
import { CheckSquare } from "lucide-react";
import { MemberDeliverablesView } from "@/components/member/deliverables-view";
import { MemberTasksLoadingState } from "@/components/states/loading-state";
import { requireAttendeeSession } from "@/lib/portal-guards";
import { getAttendeeWorkItems } from "@/services/attendee.service";

export const metadata: Metadata = {
  title: "Tasks",
  description: "Operational tasks assigned to workshop attendees by HR.",
};

async function AttendeeTasksContent() {
  const session = await requireAttendeeSession();
  const allWork = await getAttendeeWorkItems(session.participantId);
  const hrTasks = allWork.filter((item) => item.workType === "task");

  return (
    <MemberDeliverablesView
      title="Tasks"
      subtitle="Operational tasks assigned by HR for your workshop cohort."
      itemLabel="Task"
      pointsColumnLabel="Task points"
      emptyIcon={<CheckSquare className="h-5 w-5" aria-hidden="true" />}
      emptyTitle="No HR tasks assigned yet"
      emptyDescription="Operational tasks from HR will appear here once assigned."
      items={hrTasks}
      accent="purple"
    />
  );
}

export default function AttendeeTasksPage() {
  return (
    <Suspense fallback={<MemberTasksLoadingState />}>
      <AttendeeTasksContent />
    </Suspense>
  );
}
