"use client";

import { useMemo, useSyncExternalStore } from "react";
import {
  EVENT_TICKET_STORAGE_EVENT,
  loadStoredEventTicket,
  type StoredEventTicket,
} from "@/lib/event-ticket-storage";

function getRawTicketSnapshot(slug: string): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage.getItem(
      `embs_event_ticket:v1:${slug.trim().toLowerCase()}`
    );
  } catch {
    return null;
  }
}

export function useStoredEventTicket(slug: string): StoredEventTicket | null {
  const normalizedSlug = slug.trim().toLowerCase();

  const raw = useSyncExternalStore(
    (onStoreChange) => {
      if (typeof window === "undefined") return () => {};
      const handleStorage = (e: StorageEvent) => {
        if (!e.key || e.key === `embs_event_ticket:v1:${normalizedSlug}`) {
          onStoreChange();
        }
      };
      const handleCustom = (e: Event) => {
        const detail = (e as CustomEvent<{ slug?: string }>).detail;
        if (!detail?.slug || detail.slug === normalizedSlug) {
          onStoreChange();
        }
      };
      window.addEventListener("storage", handleStorage);
      window.addEventListener(EVENT_TICKET_STORAGE_EVENT, handleCustom);
      return () => {
        window.removeEventListener("storage", handleStorage);
        window.removeEventListener(EVENT_TICKET_STORAGE_EVENT, handleCustom);
      };
    },
    () => getRawTicketSnapshot(normalizedSlug),
    () => null
  );

  return useMemo(() => {
    if (!raw) return null;
    return loadStoredEventTicket(normalizedSlug);
  }, [raw, normalizedSlug]);
}
