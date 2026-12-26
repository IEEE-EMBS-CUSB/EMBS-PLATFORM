import { Suspense } from "react";
import type { Metadata } from "next";
import { PortalAttendanceView } from "@/components/portal/portal-attendance-view";
import { MemberAttendanceLoadingState } from "@/components/states/loading-state";
import { requireAttendeeSession } from "@/lib/portal-guards";
import {
  getAttendeeAttendance,
  getAttendeeUpcomingSessions,
} from "@/services/attendee.service";

export const metadata: Metadata = {
  title: "Workshop attendance",
  description:
    "Check in to live workshop sessions and review your attendance history.",
};

interface AttendeeAttendancePageProps {
  searchParams: Promise<{
    checkedIn?: string;
    points?: string;
    punctual?: string;
  }>;
}

async function AttendeeAttendanceContent({
  searchParams,
}: AttendeeAttendancePageProps) {
  const [{ checkedIn, points, punctual }, session] = await Promise.all([
    searchParams,
    requireAttendeeSession(),
  ]);
  const [sessions, upcomingSessions] = await Promise.all([
    getAttendeeAttendance(session.participantId),
    getAttendeeUpcomingSessions(session.participantId),
  ]);

  return (
    <PortalAttendanceView
      participantId={session.participantId}
      checkedIn={checkedIn}
      points={points}
      punctual={punctual}
      upcomingAriaLabel="Upcoming and live workshop sessions"
      categoryColumnLabel="Workshop"
      emptyDescription="Your workshop attendance entries will appear here once you check in or your instructor records attendance."
      upcomingSessions={upcomingSessions}
      records={sessions.map((record) => ({
        id: record.id,
        title: record.sessionTitle,
        date: record.date,
        status: record.status,
        arrival: record.arrival,
        categoryLabel: record.committeeName,
        sessionMode: record.sessionMode,
        instructorText: record.deliveredBy
          ? `Instructor: ${record.deliveredBy}`
          : null,
        excuseReason: record.excuseReason,
        pointsAwarded: record.pointsAwarded,
        slideDeckUrl: record.slideDeckUrl,
        webConferencingUrl: record.webConferencingUrl,
        locationUrl: record.locationUrl,
        locationAddress: record.locationAddress,
      }))}
    />
  );
}

export default function AttendeeAttendancePage({
  searchParams,
}: AttendeeAttendancePageProps) {
  return (
    <Suspense fallback={<MemberAttendanceLoadingState showCheckin />}>
      <AttendeeAttendanceContent searchParams={searchParams} />
    </Suspense>
  );
}
