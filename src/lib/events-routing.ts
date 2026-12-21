export const EVENTS_HOST_HEADER = "x-events-host";
export const DEFAULT_PORTAL_ORIGIN = "https://portal.embs.ieeecusb.org";
export const DEFAULT_EVENTS_ORIGIN = "https://events.embs.ieeecusb.org";

function withProtocol(raw: string): string {
  return /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
}

function extractHostname(rawUrlOrHost: string | null | undefined): string {
  if (!rawUrlOrHost) return "";
  const trimmed = rawUrlOrHost.trim();
  if (!trimmed) return "";
  try {
    return new URL(withProtocol(trimmed)).hostname.toLowerCase();
  } catch {
    return normalizeHost(trimmed);
  }
}

export function normalizeHost(rawHost: string | null | undefined): string {
  if (!rawHost) return "";
  const first = rawHost.split(",")[0]?.trim().toLowerCase() ?? "";
  if (!first) return "";
  // Strip :port (handles IPv4/hostnames; ignore IPv6 bracketed literals safely)
  if (first.startsWith("[")) {
    const endBracket = first.indexOf("]");
    return endBracket > 0 ? first.slice(0, endBracket + 1) : first;
  }
  const colonIdx = first.indexOf(":");
  return colonIdx >= 0 ? first.slice(0, colonIdx) : first;
}

/**
 * Returns the explicitly configured events origin (from EVENTS_ORIGIN or
 * NEXT_PUBLIC_EVENTS_ORIGIN) without a trailing slash, or null when unset.
 */
export function resolveConfiguredEventsOrigin(): string | null {
  const explicit =
    process.env.EVENTS_ORIGIN?.trim() ||
    process.env.NEXT_PUBLIC_EVENTS_ORIGIN?.trim();
  if (!explicit) return null;
  return withProtocol(explicit).replace(/\/+$/, "");
}

/**
 * Returns the hostname that serves public event pages at root (`/<slug>/*`).
 * Defaults to `events.embs.ieeecusb.org` even before EVENTS_ORIGIN is set so
 * adding the custom domain in Vercel works immediately.
 */
export function getConfiguredEventsHost(): string {
  const explicit = resolveConfiguredEventsOrigin();
  return explicit
    ? extractHostname(explicit)
    : extractHostname(DEFAULT_EVENTS_ORIGIN);
}

export function getConfiguredPortalOrigin(): string {
  const explicit =
    process.env.FRONTEND_URL?.trim() ||
    process.env.NEXT_PUBLIC_SITE_URL?.trim();
  if (explicit) {
    return withProtocol(explicit).replace(/\/+$/, "");
  }
  return DEFAULT_PORTAL_ORIGIN;
}

export function getConfiguredPortalHost(): string {
  return extractHostname(getConfiguredPortalOrigin());
}

export function isEventsHostname(rawHost: string | null | undefined): boolean {
  const host = normalizeHost(rawHost);
  return Boolean(host) && host === getConfiguredEventsHost();
}

export function isPortalHostname(rawHost: string | null | undefined): boolean {
  const host = normalizeHost(rawHost);
  return Boolean(host) && host === getConfiguredPortalHost();
}

/**
 * Resolves the public origin for attendee-facing event links (emails, ticket
 * URLs, availability API, admin copy-links). Uses EVENTS_ORIGIN when configured
 * and falls back to `fallbackPortalOrigin` in local dev / Vercel previews.
 */
export function resolveEventsOrigin(fallbackPortalOrigin: string): string {
  return (
    resolveConfiguredEventsOrigin() ?? fallbackPortalOrigin.replace(/\/+$/, "")
  );
}

export function usesDedicatedEventsHost(origin: string): boolean {
  return isEventsHostname(extractHostname(origin));
}

export function buildPublicEventPath(
  slug: string,
  subPath?: string,
  options?: { dedicatedHost?: boolean; preview?: boolean }
): string {
  const prefix = options?.dedicatedHost ? "" : "/e";
  const cleanSub = subPath
    ? subPath.startsWith("/")
      ? subPath
      : `/${subPath}`
    : "";
  const base = `${prefix}/${encodeURIComponent(slug)}${cleanSub}`;
  if (!options?.preview) return base;
  return base.includes("?") ? `${base}&preview=1` : `${base}?preview=1`;
}

export function buildPublicEventUrl(
  origin: string,
  slug: string,
  subPath?: string
): string {
  const cleanOrigin = origin.replace(/\/+$/, "");
  const dedicatedHost = usesDedicatedEventsHost(cleanOrigin);
  return `${cleanOrigin}${buildPublicEventPath(slug, subPath, { dedicatedHost })}`;
}

export function isClientOnEventsHost(): boolean {
  if (typeof window === "undefined") return false;
  return isEventsHostname(window.location.hostname);
}
