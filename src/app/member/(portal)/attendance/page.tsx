import { Suspense } from "react";
import type { Metadata } from "next";
import { PortalAttendanceView } from "@/components/portal/portal-attendance-view";
import { MemberAttendanceLoadingState } from "@/components/states/loading-state";
import { requireMemberSession } from "@/lib/portal-guards";
import {
  getMemberAttendance,
  getMemberUpcomingSessions,
} from "@/services/member.service";
import type { SessionType } from "@/types";

export const metadata: Metadata = {
  title: "Attendance history",
  description: "Session, workshop, and meeting attendance log.",
};

const SESSION_TYPE_LABELS: Record<SessionType, string> = {
  opening: "Opening",
  closing: "Closing",
  all_community_meeting: "All-Community Meeting",
  officers_meeting: "Officers Meeting",
  committee_meeting: "Committee Meeting",
  workshop: "Workshop",
  event: "Event",
};

interface MemberAttendancePageProps {
  searchParams: Promise<{
    checkedIn?: string;
    points?: string;
    punctual?: string;
  }>;
}

async function MemberAttendanceContent({
  searchParams,
}: MemberAttendancePageProps) {
  const [{ checkedIn, points, punctual }, session] = await Promise.all([
    searchParams,
    requireMemberSession(),
  ]);
  const [records, upcomingSessions] = await Promise.all([
    getMemberAttendance(session.participantId),
    getMemberUpcomingSessions(session.participantId),
  ]);

  return (
    <PortalAttendanceView
      participantId={session.participantId}
      checkedIn={checkedIn}
      points={points}
      punctual={punctual}
      upcomingAriaLabel="Upcoming and live sessions"
      categoryColumnLabel="Type"
      emptyDescription="Your session and meeting attendance entries will appear here once logged by HR."
      upcomingSessions={upcomingSessions}
      records={records.map((record) => ({
        id: record.id,
        title: record.title,
        date: record.date,
        status: record.status,
        arrival: record.arrival,
        categoryLabel: SESSION_TYPE_LABELS[record.sessionType],
        sessionMode: record.sessionMode,
        instructorText:
          record.instructors && record.instructors.length > 0
            ? `Instructor${record.instructors.length > 1 ? "s" : ""}: ${record.instructors.join(", ")}`
            : null,
        excuseReason: record.excuseReason,
        pointsAwarded: record.bonusPoints,
        pointsReason: record.bonusReason,
        slideDeckUrl: record.slideDeckUrl,
        webConferencingUrl: record.webConferencingUrl,
        locationUrl: record.locationUrl,
        locationAddress: record.locationAddress,
      }))}
    />
  );
}

export default function MemberAttendancePage({
  searchParams,
}: MemberAttendancePageProps) {
  return (
    <Suspense fallback={<MemberAttendanceLoadingState showCheckin />}>
      <MemberAttendanceContent searchParams={searchParams} />
    </Suspense>
  );
}
