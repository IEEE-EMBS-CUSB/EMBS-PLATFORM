import {
  buildPublicEventPath,
  isClientOnEventsHost,
} from "@/lib/events-routing";

export interface StoredEventTicket {
  slug: string;
  registrationId: string;
  token: string;
  attendeeName: string;
  isApproved: boolean;
  isConfirmed: boolean;
  confirmedAt?: string | null;
  savedAt: string;
}

const STORAGE_PREFIX = "embs_event_ticket:v1:";
export const EVENT_TICKET_STORAGE_EVENT = "embs:event-ticket-updated";

function storageKey(slug: string): string {
  return `${STORAGE_PREFIX}${slug.trim().toLowerCase()}`;
}

export function buildStoredTicketPath(
  ticket: Pick<StoredEventTicket, "slug" | "registrationId" | "token">,
  options?: { dedicatedHost?: boolean }
): string {
  const dedicatedHost = options?.dedicatedHost ?? isClientOnEventsHost();
  return buildPublicEventPath(
    ticket.slug,
    `ticket/${encodeURIComponent(ticket.registrationId)}?t=${encodeURIComponent(ticket.token)}`,
    { dedicatedHost }
  );
}

export function loadStoredEventTicket(slug: string): StoredEventTicket | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(storageKey(slug));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredEventTicket>;
    if (
      !parsed ||
      typeof parsed.registrationId !== "string" ||
      typeof parsed.token !== "string" ||
      typeof parsed.attendeeName !== "string"
    ) {
      return null;
    }
    return {
      slug: typeof parsed.slug === "string" ? parsed.slug : slug,
      registrationId: parsed.registrationId,
      token: parsed.token,
      attendeeName: parsed.attendeeName,
      isApproved: Boolean(parsed.isApproved),
      isConfirmed: Boolean(parsed.isConfirmed),
      confirmedAt: typeof parsed.confirmedAt === "string" ? parsed.confirmedAt : null,
      savedAt:
        typeof parsed.savedAt === "string"
          ? parsed.savedAt
          : new Date().toISOString(),
    };
  } catch {
    return null;
  }
}

export function saveStoredEventTicket(
  ticket: Omit<StoredEventTicket, "savedAt"> & { savedAt?: string }
): void {
  if (typeof window === "undefined") return;
  try {
    const record: StoredEventTicket = {
      ...ticket,
      savedAt: ticket.savedAt ?? new Date().toISOString(),
    };
    window.localStorage.setItem(storageKey(ticket.slug), JSON.stringify(record));
    window.dispatchEvent(
      new CustomEvent(EVENT_TICKET_STORAGE_EVENT, {
        detail: { slug: ticket.slug.trim().toLowerCase() },
      })
    );
  } catch {
    // Ignore storage quota or private browsing restrictions
  }
}

export function clearStoredEventTicket(slug: string): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(storageKey(slug));
    window.dispatchEvent(
      new CustomEvent(EVENT_TICKET_STORAGE_EVENT, {
        detail: { slug: slug.trim().toLowerCase() },
      })
    );
  } catch {
    // Ignore storage restrictions
  }
}
