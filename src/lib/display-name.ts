const COMPOUND_SURNAME_PREFIXES = new Set([
  "el",
  "al",
  "abd",
  "abdel",
  "abdul",
  "abu",
  "ben",
  "bin",
  "ibn",
]);

/**
 * Formats a person's full name for compact UI display while preserving their full
 * legal name in the database, search indexes, and `title` tooltips.
 *
 * Rules:
 * - 1 to 3 words: returned unchanged (whitespace normalized).
 * - 4+ words: keeps First + 2nd + Last name (dropping extra middle names).
 *   Common Arabic compound surname prefixes (e.g. "El Sayed", "Abdel Rahman")
 *   are kept together with the final token so the family name isn't split.
 */
export function formatDisplayName(fullName: string | null | undefined): string {
  const normalized = (fullName ?? "").trim().replace(/\s+/g, " ");
  if (!normalized) return "";

  const parts = normalized.split(" ");
  if (parts.length <= 3) return normalized;

  const secondToLast = parts[parts.length - 2].toLowerCase();
  if (COMPOUND_SURNAME_PREFIXES.has(secondToLast)) {
    // e.g. "Mohamed Ahmed El Sayed" (4 parts) or "Mohamed Ahmed Mahmoud El Sayed" (5+ parts)
    if (parts.length === 4) {
      return normalized;
    }
    return `${parts[0]} ${parts[1]} ${parts[parts.length - 2]} ${parts[parts.length - 1]}`;
  }

  return `${parts[0]} ${parts[1]} ${parts[parts.length - 1]}`;
}

/**
 * Returns the full legal name for an HTML `title` tooltip only when
 * `formatDisplayName` shortened it.
 */
export function getFullNameTitle(
  fullName: string | null | undefined
): string | undefined {
  const normalized = (fullName ?? "").trim().replace(/\s+/g, " ");
  if (!normalized) return undefined;
  return formatDisplayName(normalized) !== normalized ? normalized : undefined;
}
