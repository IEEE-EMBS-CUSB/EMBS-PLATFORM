import crypto from "node:crypto";
import {
  buildPublicEventPath,
  usesDedicatedEventsHost,
} from "@/lib/events-routing";

const DEV_FALLBACK_SECRET =
  "embs-cusb-local-dev-session-secret-do-not-use-in-prod";

function getTicketSecret(): string {
  const secret = process.env.SESSION_SECRET || process.env.BETTER_AUTH_SECRET;
  if (secret && secret.length >= 16) {
    return secret;
  }
  if (process.env.NODE_ENV === "production") {
    throw new Error(
      "SESSION_SECRET (at least 16 characters) must be configured in production."
    );
  }
  return DEV_FALLBACK_SECRET;
}

/**
 * Deterministically signs an attendee's self-service ticket token using HMAC-SHA256.
 * Requires no extra DB columns and cannot be forged or enumerated by email.
 */
export function signAttendeeTicketToken(
  campaignId: string,
  registrationId: string
): string {
  return crypto
    .createHmac("sha256", getTicketSecret())
    .update(`event-ticket:v1:${campaignId}:${registrationId}`)
    .digest("base64url");
}

export function verifyAttendeeTicketToken(
  campaignId: string,
  registrationId: string,
  token: string | null | undefined
): boolean {
  if (!token || typeof token !== "string") return false;
  const expected = crypto
    .createHmac("sha256", getTicketSecret())
    .update(`event-ticket:v1:${campaignId}:${registrationId}`)
    .digest();

  let actual: Buffer;
  try {
    actual = Buffer.from(token.trim(), "base64url");
  } catch {
    return false;
  }
  if (actual.length !== expected.length) return false;
  return crypto.timingSafeEqual(actual, expected);
}

export function buildAttendeeTicketPath(
  slug: string,
  campaignId: string,
  registrationId: string,
  options?: { dedicatedHost?: boolean }
): string {
  const token = signAttendeeTicketToken(campaignId, registrationId);
  return buildPublicEventPath(
    slug,
    `ticket/${encodeURIComponent(registrationId)}?t=${encodeURIComponent(token)}`,
    { dedicatedHost: options?.dedicatedHost }
  );
}

export function buildAttendeeTicketUrl(
  origin: string,
  slug: string,
  campaignId: string,
  registrationId: string
): string {
  const cleanOrigin = origin.replace(/\/+$/, "");
  const dedicatedHost = usesDedicatedEventsHost(cleanOrigin);
  return `${cleanOrigin}${buildAttendeeTicketPath(slug, campaignId, registrationId, { dedicatedHost })}`;
}
