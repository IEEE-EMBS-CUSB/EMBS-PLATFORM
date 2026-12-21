import { afterEach, describe, expect, it } from "vitest";
import {
  buildPublicEventPath,
  buildPublicEventUrl,
  isEventsHostname,
  isPortalHostname,
  normalizeHost,
  resolveConfiguredEventsOrigin,
  resolveEventsOrigin,
  usesDedicatedEventsHost,
} from "@/lib/events-routing";
import { buildAttendeeTicketUrl } from "@/lib/event-ticket-token";

describe("events-routing helpers", () => {
  const originalEnv = {
    EVENTS_ORIGIN: process.env.EVENTS_ORIGIN,
    NEXT_PUBLIC_EVENTS_ORIGIN: process.env.NEXT_PUBLIC_EVENTS_ORIGIN,
    FRONTEND_URL: process.env.FRONTEND_URL,
    NEXT_PUBLIC_SITE_URL: process.env.NEXT_PUBLIC_SITE_URL,
  };

  afterEach(() => {
    for (const [key, value] of Object.entries(originalEnv)) {
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
  });

  it("normalizes host headers by lowercasing and stripping ports and forwarded chains", () => {
    expect(normalizeHost("Events.EMBS.IEEecusb.org:443")).toBe(
      "events.embs.ieeecusb.org"
    );
    expect(normalizeHost("events.embs.ieeecusb.org, proxy.internal")).toBe(
      "events.embs.ieeecusb.org"
    );
    expect(normalizeHost(null)).toBe("");
  });

  it("recognizes default and env-configured events and portal hostnames", () => {
    delete process.env.EVENTS_ORIGIN;
    delete process.env.NEXT_PUBLIC_EVENTS_ORIGIN;
    delete process.env.FRONTEND_URL;
    delete process.env.NEXT_PUBLIC_SITE_URL;

    expect(isEventsHostname("events.embs.ieeecusb.org")).toBe(true);
    expect(isEventsHostname("portal.embs.ieeecusb.org")).toBe(false);
    expect(isPortalHostname("portal.embs.ieeecusb.org")).toBe(true);
    expect(isPortalHostname("localhost:3000")).toBe(false);

    process.env.EVENTS_ORIGIN = "https://events.embs.local:3000";
    expect(isEventsHostname("events.embs.local:3000")).toBe(true);
    expect(isEventsHostname("events.embs.ieeecusb.org")).toBe(false);
  });

  it("resolves configured events origin only when explicitly configured and falls back to portal origin in dev/preview", () => {
    delete process.env.EVENTS_ORIGIN;
    delete process.env.NEXT_PUBLIC_EVENTS_ORIGIN;

    expect(resolveConfiguredEventsOrigin()).toBeNull();
    expect(resolveEventsOrigin("http://localhost:3000")).toBe(
      "http://localhost:3000"
    );
    expect(resolveEventsOrigin("https://portal.embs.ieeecusb.org")).toBe(
      "https://portal.embs.ieeecusb.org"
    );

    process.env.EVENTS_ORIGIN = "https://events.embs.ieeecusb.org/";
    expect(resolveConfiguredEventsOrigin()).toBe(
      "https://events.embs.ieeecusb.org"
    );
    expect(resolveEventsOrigin("https://portal.embs.ieeecusb.org")).toBe(
      "https://events.embs.ieeecusb.org"
    );
  });

  it("omits /e prefix on dedicated events hosts and keeps /e on portal/localhost origins", () => {
    delete process.env.EVENTS_ORIGIN;
    delete process.env.NEXT_PUBLIC_EVENTS_ORIGIN;

    expect(usesDedicatedEventsHost("https://events.embs.ieeecusb.org")).toBe(
      true
    );
    expect(usesDedicatedEventsHost("https://portal.embs.ieeecusb.org")).toBe(
      false
    );
    expect(usesDedicatedEventsHost("http://localhost:3000")).toBe(false);

    expect(
      buildPublicEventPath("focus", "register", { dedicatedHost: true })
    ).toBe("/focus/register");
    expect(
      buildPublicEventPath("focus", "register", { dedicatedHost: false })
    ).toBe("/e/focus/register");
    expect(buildPublicEventPath("focus", undefined, { dedicatedHost: true })).toBe(
      "/focus"
    );

    expect(
      buildPublicEventUrl("https://events.embs.ieeecusb.org", "focus", "register")
    ).toBe("https://events.embs.ieeecusb.org/focus/register");
    expect(
      buildPublicEventUrl("http://localhost:3000", "focus", "register")
    ).toBe("http://localhost:3000/e/focus/register");

    const ticketUrl = buildAttendeeTicketUrl(
      "https://events.embs.ieeecusb.org/",
      "focus",
      "camp-1",
      "reg-1"
    );
    expect(ticketUrl).toMatch(
      /^https:\/\/events\.embs\.ieeecusb\.org\/focus\/ticket\/reg-1\?t=[A-Za-z0-9_-]+$/
    );
  });
});
