import { headers } from "next/headers";
import { EVENTS_HOST_HEADER, isEventsHostname } from "./events-routing";

/**
 * Server-side check for whether the current request arrived on the dedicated
 * events subdomain (`events.embs.ieeecusb.org`), where public event routes live
 * at `/<slug>/*` instead of `/e/<slug>/*`.
 */
export async function isRequestOnEventsHost(): Promise<boolean> {
  const h = await headers();
  if (h.get(EVENTS_HOST_HEADER) === "1") {
    return true;
  }
  const host = h.get("x-forwarded-host") ?? h.get("host");
  return isEventsHostname(host);
}
