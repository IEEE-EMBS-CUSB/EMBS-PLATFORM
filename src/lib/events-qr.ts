const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type ParsedAttendeeQr =
  | { ok: true; registrationId: string; scannedSlug: string | null }
  | { ok: false; code: "empty" | "wrong_event" | "invalid"; error: string };

/**
 * Parses a scanned QR string from an attendee confirmation email:
 * - Full URL: `https://.../events-admin/<slug>/attendees/<uuid>?scan=1`
 * - Relative path: `/events-admin/<slug>/attendees/<uuid>`
 * - Raw UUID: `<uuid>`
 *
 * Rejects QR codes that explicitly belong to a different campaign slug.
 */
export function parseScannedAttendeeQr(
  raw: string,
  expectedSlug: string
): ParsedAttendeeQr {
  const trimmed = (raw ?? "").trim();
  if (!trimmed) {
    return { ok: false, code: "empty", error: "QR code value is empty." };
  }

  if (UUID_PATTERN.test(trimmed)) {
    return { ok: true, registrationId: trimmed, scannedSlug: null };
  }

  let pathname = trimmed;
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      pathname = new URL(trimmed).pathname;
    } catch {
      return {
        ok: false,
        code: "invalid",
        error: "Unrecognized QR code format.",
      };
    }
  } else {
    pathname = trimmed.split(/[?#]/)[0] ?? trimmed;
  }

  const match = pathname.match(
    /\/events-admin\/([^/]+)\/attendees\/([^/]+)\/?$/i
  );
  if (!match) {
    return {
      ok: false,
      code: "invalid",
      error: "This QR code is not a valid EMBS event ticket.",
    };
  }

  const scannedSlug = decodeURIComponent(match[1]);
  const registrationId = decodeURIComponent(match[2]);

  if (!UUID_PATTERN.test(registrationId)) {
    return {
      ok: false,
      code: "invalid",
      error: "Ticket QR code contains an invalid attendee ID.",
    };
  }

  if (scannedSlug.toLowerCase() !== expectedSlug.toLowerCase()) {
    return {
      ok: false,
      code: "wrong_event",
      error: `This QR ticket belongs to another event ("${scannedSlug}"), not "${expectedSlug}".`,
    };
  }

  return { ok: true, registrationId, scannedSlug };
}
