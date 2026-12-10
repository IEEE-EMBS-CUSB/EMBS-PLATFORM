import dns from "node:dns/promises";
import { isValidEmailSyntax } from "@/lib/events-validation";

export type MxResolver = (
  domain: string
) => Promise<Array<{ exchange: string; priority: number }>>;

/**
 * Server-only email validation combining syntax validation with DNS MX record lookup.
 */
export async function validateEmailWithMx(
  email: string | null | undefined,
  resolveMx: MxResolver = (domain) => dns.resolveMx(domain)
): Promise<boolean> {
  if (!isValidEmailSyntax(email)) return false;
  const trimmed = email!.trim().toLowerCase();
  const domain = trimmed.split("@")[1];
  if (!domain) return false;

  try {
    const records = await resolveMx(domain);
    return Array.isArray(records) && records.length > 0;
  } catch {
    return false;
  }
}
