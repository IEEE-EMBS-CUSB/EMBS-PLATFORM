"use server";

import { revalidatePath } from "next/cache";
import type {
  CampaignBrandingConfig,
  CampaignStatus,
  CustomFieldDefinition,
  EventStaffRole,
} from "@/db/schema/events";
import { getServerSession } from "@/lib/session-cookie";
import {
  addCampaignOrganizerAsPerson,
  approveRegistrationAsPerson,
  assignCampaignStaffAsPerson,
  cancelBookingAsPerson,
  changeCampaignStatusAsPerson,
  confirmBookingAttendanceAsPerson,
  confirmRegistrationArrivalAsPerson,
  createCampaignAsPerson,
  createCampaignSessionAsPerson,
  deleteCampaignOrganizerAsPerson,
  deleteCampaignSessionAsPerson,
  quickScanCheckInAsPerson,
  rejectAndDeleteRegistrationAsPerson,
  removeCampaignStaffAsPerson,
  resendRegistrationQrAsPerson,
  resetBookingAttendanceAsPerson,
  resetRegistrationArrivalAsPerson,
  setOrganizerCateringAsPerson,
  setRegistrationCateringAsPerson,
  updateCampaignSessionAsPerson,
  updateCampaignSettingsAsPerson,
  verifyRegistrationFieldAsPerson,
} from "@/services/events";

function safeRevalidate(slug?: string) {
  try {
    revalidatePath("/events-admin");
    if (slug) {
      revalidatePath(`/events-admin/${slug}`);
      revalidatePath(`/e/${slug}/register`);
      revalidatePath(`/e/${slug}/sessions`);
    }
  } catch {
    // Outside Next.js request context
  }
}

async function requirePersonId(): Promise<string | null> {
  const session = await getServerSession();
  return session?.personId ?? null;
}

export async function createCampaignAction(input: {
  title: string;
  slug: string;
  description?: string | null;
  locationName?: string | null;
  locationUrl?: string | null;
  seasonId?: string | null;
  startsAt?: string | null;
  endsAt?: string | null;
  registrationDeadline?: string | null;
  maxRegistrations?: number | null;
  maxSessionsPerAttendee?: number | null;
  requiresNationalId?: boolean;
  requiresPayment?: boolean;
  requiresApproval?: boolean;
  hasSessions?: boolean;
  hasCatering?: boolean;
}) {
  const personId = await requirePersonId();
  if (!personId) return { ok: false as const, error: "Sign in required." };
  const res = await createCampaignAsPerson(personId, input);
  if (res.ok) safeRevalidate(res.slug);
  return res;
}

export async function updateCampaignSettingsAction(
  slug: string,
  input: {
    title?: string;
    description?: string | null;
    locationName?: string | null;
    locationUrl?: string | null;
    startsAt?: string | null;
    endsAt?: string | null;
    registrationDeadline?: string | null;
    isRegistrationOpen?: boolean;
    isBookingOpen?: boolean;
    maxRegistrations?: number | null;
    maxSessionsPerAttendee?: number | null;
    requiresNationalId?: boolean;
    requiresPayment?: boolean;
    requiresApproval?: boolean;
    hasSessions?: boolean;
    hasCatering?: boolean;
    brandingJson?: CampaignBrandingConfig;
    customFieldsJson?: CustomFieldDefinition[];
  }
) {
  const personId = await requirePersonId();
  if (!personId) return { ok: false as const, error: "Sign in required." };
  const res = await updateCampaignSettingsAsPerson(personId, slug, input);
  if (res.ok) safeRevalidate(slug);
  return res;
}

export async function changeCampaignStatusAction(
  slug: string,
  nextStatus: CampaignStatus
) {
  const personId = await requirePersonId();
  if (!personId) return { ok: false as const, error: "Sign in required." };
  const res = await changeCampaignStatusAsPerson(personId, slug, nextStatus);
  if (res.ok) safeRevalidate(slug);
  return res;
}

export async function createCampaignSessionAction(
  slug: string,
  input: {
    name: string;
    category?: string;
    date: string;
    durationMinutes: number;
    description?: string | null;
    location?: string | null;
    bookingLimit: number;
    slotDurationMinutes?: number;
    parallelCapacity?: number;
    isShown?: boolean;
  }
) {
  const personId = await requirePersonId();
  if (!personId) return { ok: false as const, error: "Sign in required." };
  const res = await createCampaignSessionAsPerson(personId, slug, input);
  if (res.ok) safeRevalidate(slug);
  return res;
}

export async function updateCampaignSessionAction(
  slug: string,
  sessionId: string,
  input: {
    name?: string;
    category?: string;
    date?: string;
    durationMinutes?: number;
    description?: string | null;
    location?: string | null;
    bookingLimit?: number;
    slotDurationMinutes?: number;
    parallelCapacity?: number;
    isShown?: boolean;
  }
) {
  const personId = await requirePersonId();
  if (!personId) return { ok: false as const, error: "Sign in required." };
  const res = await updateCampaignSessionAsPerson(
    personId,
    slug,
    sessionId,
    input
  );
  if (res.ok) safeRevalidate(slug);
  return res;
}

export async function deleteCampaignSessionAction(
  slug: string,
  sessionId: string
) {
  const personId = await requirePersonId();
  if (!personId) return { ok: false as const, error: "Sign in required." };
  const res = await deleteCampaignSessionAsPerson(personId, slug, sessionId);
  if (res.ok) safeRevalidate(slug);
  return res;
}

export async function verifyRegistrationFieldAction(
  slug: string,
  registrationId: string,
  fieldKey: string,
  verified: boolean
) {
  const personId = await requirePersonId();
  if (!personId) return { ok: false as const, error: "Sign in required." };
  const res = await verifyRegistrationFieldAsPerson(
    personId,
    slug,
    registrationId,
    fieldKey,
    verified
  );
  if (res.ok) safeRevalidate(slug);
  return res;
}

export async function approveRegistrationAction(
  slug: string,
  registrationId: string
) {
  const personId = await requirePersonId();
  if (!personId) return { ok: false as const, error: "Sign in required." };
  const res = await approveRegistrationAsPerson(personId, slug, registrationId);
  if (res.ok) safeRevalidate(slug);
  return res;
}

export async function resendRegistrationQrAction(
  slug: string,
  registrationId: string
) {
  const personId = await requirePersonId();
  if (!personId) return { ok: false as const, error: "Sign in required." };
  const res = await resendRegistrationQrAsPerson(
    personId,
    slug,
    registrationId
  );
  if (res.ok) safeRevalidate(slug);
  return res;
}

export async function rejectRegistrationAction(
  slug: string,
  registrationId: string,
  options: { reason?: string; sendEmailNotification?: boolean }
) {
  const personId = await requirePersonId();
  if (!personId) return { ok: false as const, error: "Sign in required." };
  const res = await rejectAndDeleteRegistrationAsPerson(
    personId,
    slug,
    registrationId,
    options
  );
  if (res.ok) safeRevalidate(slug);
  return res;
}

export async function confirmRegistrationArrivalAction(
  slug: string,
  registrationId: string
) {
  const personId = await requirePersonId();
  if (!personId) return { ok: false as const, error: "Sign in required." };
  const res = await confirmRegistrationArrivalAsPerson(
    personId,
    slug,
    registrationId
  );
  if (res.ok) {
    safeRevalidate(slug);
    try {
      revalidatePath(`/events-admin/${slug}/attendees/${registrationId}`);
    } catch {
      // ignore
    }
  }
  return res;
}

export async function resetRegistrationArrivalAction(
  slug: string,
  registrationId: string
) {
  const personId = await requirePersonId();
  if (!personId) return { ok: false as const, error: "Sign in required." };
  const res = await resetRegistrationArrivalAsPerson(
    personId,
    slug,
    registrationId
  );
  if (res.ok) {
    safeRevalidate(slug);
    try {
      revalidatePath(`/events-admin/${slug}/attendees/${registrationId}`);
    } catch {
      // ignore
    }
  }
  return res;
}

export async function setRegistrationCateringAction(
  slug: string,
  registrationId: string,
  received: boolean
) {
  const personId = await requirePersonId();
  if (!personId) return { ok: false as const, error: "Sign in required." };
  const res = await setRegistrationCateringAsPerson(
    personId,
    slug,
    registrationId,
    received
  );
  if (res.ok) {
    safeRevalidate(slug);
    try {
      revalidatePath(`/events-admin/${slug}/attendees/${registrationId}`);
    } catch {
      // ignore
    }
  }
  return res;
}

export async function confirmBookingAttendanceAction(
  slug: string,
  bookingId: string,
  registrationId?: string
) {
  const personId = await requirePersonId();
  if (!personId) return { ok: false as const, error: "Sign in required." };
  const res = await confirmBookingAttendanceAsPerson(personId, slug, bookingId);
  if (res.ok) {
    safeRevalidate(slug);
    if (registrationId) {
      try {
        revalidatePath(`/events-admin/${slug}/attendees/${registrationId}`);
      } catch {
        // ignore
      }
    }
  }
  return res;
}

export async function resetBookingAttendanceAction(
  slug: string,
  bookingId: string,
  registrationId?: string
) {
  const personId = await requirePersonId();
  if (!personId) return { ok: false as const, error: "Sign in required." };
  const res = await resetBookingAttendanceAsPerson(personId, slug, bookingId);
  if (res.ok) {
    safeRevalidate(slug);
    if (registrationId) {
      try {
        revalidatePath(`/events-admin/${slug}/attendees/${registrationId}`);
      } catch {
        // ignore
      }
    }
  }
  return res;
}

export async function quickScanCheckInAction(
  slug: string,
  input: {
    scannedValue: string;
    mode: "arrival" | "session";
    sessionId?: string | null;
  }
) {
  const personId = await requirePersonId();
  if (!personId) return { ok: false as const, error: "Sign in required." };
  const res = await quickScanCheckInAsPerson(personId, slug, input);
  if (res.ok) safeRevalidate(slug);
  return res;
}

export async function cancelBookingAction(slug: string, bookingId: string) {
  const personId = await requirePersonId();
  if (!personId) return { ok: false as const, error: "Sign in required." };
  const res = await cancelBookingAsPerson(personId, slug, bookingId);
  if (res.ok) safeRevalidate(slug);
  return res;
}

export async function addCampaignOrganizerAction(
  slug: string,
  input: {
    personId?: string | null;
    name: string;
    position?: string;
    nationalId?: string | null;
    university?: string;
    major?: string;
  }
) {
  const personId = await requirePersonId();
  if (!personId) return { ok: false as const, error: "Sign in required." };
  const res = await addCampaignOrganizerAsPerson(personId, slug, input);
  if (res.ok) safeRevalidate(slug);
  return res;
}

export async function deleteCampaignOrganizerAction(
  slug: string,
  organizerId: string
) {
  const personId = await requirePersonId();
  if (!personId) return { ok: false as const, error: "Sign in required." };
  const res = await deleteCampaignOrganizerAsPerson(
    personId,
    slug,
    organizerId
  );
  if (res.ok) safeRevalidate(slug);
  return res;
}

export async function setOrganizerCateringAction(
  slug: string,
  organizerId: string,
  received: boolean
) {
  const personId = await requirePersonId();
  if (!personId) return { ok: false as const, error: "Sign in required." };
  const res = await setOrganizerCateringAsPerson(
    personId,
    slug,
    organizerId,
    received
  );
  if (res.ok) safeRevalidate(slug);
  return res;
}

export async function assignCampaignStaffAction(
  slug: string,
  targetPersonId: string,
  role: EventStaffRole
) {
  const personId = await requirePersonId();
  if (!personId) return { ok: false as const, error: "Sign in required." };
  const res = await assignCampaignStaffAsPerson(
    personId,
    slug,
    targetPersonId,
    role
  );
  if (res.ok) safeRevalidate(slug);
  return res;
}

export async function removeCampaignStaffAction(
  slug: string,
  targetPersonId: string
) {
  const personId = await requirePersonId();
  if (!personId) return { ok: false as const, error: "Sign in required." };
  const res = await removeCampaignStaffAsPerson(personId, slug, targetPersonId);
  if (res.ok) safeRevalidate(slug);
  return res;
}
