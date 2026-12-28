import { z } from "zod";
import { normalizePhoneNumber } from "@/lib/phone";
import type {
  CampaignBrandingConfig,
  CustomFieldDefinition,
} from "@/db/schema/events";

// ============================================================================
// Constants
// ============================================================================

export const MAX_TOTAL_UPLOAD_BYTES = 4 * 1024 * 1024; // 4 MiB
export const MAX_SINGLE_FILE_BYTES = 2 * 1024 * 1024; // 2 MiB

export const ALLOWED_IMAGE_MIME_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
]);

export const ALLOWED_PDF_MIME_TYPE = "application/pdf";

export type DetectedUploadedMimeType =
  | "image/jpeg"
  | "image/png"
  | "image/webp"
  | "application/pdf";

const MAX_ATTENDEE_NAME_LENGTH = 100;
const URL_IN_NAME_PATTERN = /(?:https?:\/\/|www\.)/i;

export function validateAttendeeName(
  raw: string | null | undefined
): { ok: true; value: string } | { ok: false; error: string } {
  const value = (raw ?? "").trim();
  if (value.length < 2) {
    return { ok: false, error: "Full name is required." };
  }
  if (value.length > MAX_ATTENDEE_NAME_LENGTH) {
    return {
      ok: false,
      error: `Full name must be at most ${MAX_ATTENDEE_NAME_LENGTH} characters.`,
    };
  }
  if (/[\r\n\t\x00-\x1f]/.test(value)) {
    return { ok: false, error: "Full name must be a single line of text." };
  }
  if (URL_IN_NAME_PATTERN.test(value)) {
    return { ok: false, error: "Full name cannot contain links or URLs." };
  }
  return { ok: true, value };
}

/**
 * Inspects leading magic bytes so spoofed Content-Type headers are rejected.
 */
export function detectUploadedFileMimeType(
  bytes: Uint8Array | Buffer | null | undefined
): DetectedUploadedMimeType | null {
  if (!bytes || bytes.length < 4) return null;

  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return "image/png";
  }

  // WEBP: RIFF....WEBP
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return "image/webp";
  }

  // PDF: %PDF-
  if (
    bytes.length >= 5 &&
    bytes[0] === 0x25 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x44 &&
    bytes[3] === 0x46 &&
    bytes[4] === 0x2d
  ) {
    return "application/pdf";
  }

  return null;
}

const VALID_EGYPTIAN_GOVERNORATES = new Set([
  "01",
  "02",
  "03",
  "04",
  "11",
  "12",
  "13",
  "14",
  "15",
  "16",
  "17",
  "18",
  "19",
  "21",
  "22",
  "23",
  "24",
  "25",
  "26",
  "27",
  "28",
  "29",
  "31",
  "32",
  "33",
  "34",
  "35",
  "88",
]);

const CAMPAIGN_SLUG_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])$/;
export const RESERVED_CAMPAIGN_SLUGS = new Set([
  "api",
  "e",
  "hr",
  "member",
  "attendee",
  "login",
  "access",
  "checkin",
  "events-admin",
  "leaderboards",
  "robots.txt",
  "favicon.ico",
  "icon.png",
  "apple-icon.png",
]);
const BASIC_EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const EGYPTIAN_MOBILE_E164_PATTERN = /^\+201[0125]\d{8}$/;

// ============================================================================
// Slug Validation & Normalization
// ============================================================================

export function normalizeCampaignSlug(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
}

export function isValidCampaignSlug(slug: string): boolean {
  return CAMPAIGN_SLUG_PATTERN.test(slug) && !RESERVED_CAMPAIGN_SLUGS.has(slug);
}

// ============================================================================
// Egyptian National ID Validation (14 digits, century, real date, governorate)
// ============================================================================

export function isValidEgyptianNationalId(raw: string | null | undefined): boolean {
  if (!raw || typeof raw !== "string") return false;
  const id = raw.trim();
  if (!/^\d{14}$/.test(id)) return false;

  const centuryCode = Number(id.slice(0, 1));
  if (centuryCode !== 2 && centuryCode !== 3) return false;

  const yearTwo = Number(id.slice(1, 3));
  const month = Number(id.slice(3, 5));
  const day = Number(id.slice(5, 7));
  const governorateCode = id.slice(7, 9);

  if (month < 1 || month > 12 || day < 1 || day > 31) return false;

  const fullYear = (centuryCode === 2 ? 1900 : 2000) + yearTwo;
  // Strict real calendar date validation (catches Feb 29 on non-leap years, April 31, etc.)
  const check = new Date(Date.UTC(fullYear, month - 1, day));
  if (
    check.getUTCFullYear() !== fullYear ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    return false;
  }

  return VALID_EGYPTIAN_GOVERNORATES.has(governorateCode);
}

// ============================================================================
// Phone Validation (Built directly on src/lib/phone.ts)
// ============================================================================

/**
 * Validates an Egyptian mobile number using `normalizePhoneNumber` from `src/lib/phone.ts`.
 * Accepts `010/011/012/015` (11 digits), `+201XXXXXXXXX`, `00201XXXXXXXXX`, or `201XXXXXXXXX`.
 */
export function isValidEgyptianPhone(raw: string | null | undefined): boolean {
  const normalized = normalizePhoneNumber(raw);
  if (!normalized) return false;
  return EGYPTIAN_MOBILE_E164_PATTERN.test(normalized);
}

/**
 * Normalizes and validates an event attendee phone number.
 * Uses Egyptian mobile validation (`+201XXXXXXXXX`), returning canonical E.164 or null.
 */
export function parseEgyptianPhone(raw: string | null | undefined): string | null {
  const normalized = normalizePhoneNumber(raw);
  if (!normalized || !EGYPTIAN_MOBILE_E164_PATTERN.test(normalized)) {
    return null;
  }
  return normalized;
}

// ============================================================================
// Email Syntax Validation (MX lookup lives in server-only events-email-mx.ts)
// ============================================================================

export function isValidEmailSyntax(email: string | null | undefined): boolean {
  if (!email || typeof email !== "string") return false;
  return BASIC_EMAIL_PATTERN.test(email.trim());
}

// ============================================================================
// Dynamic Zod Schema Compiler for `customFieldsJson`
// ============================================================================

export const customFieldDefinitionSchema: z.ZodType<CustomFieldDefinition> = z
  .object({
    key: z
      .string()
      .trim()
      .min(1)
      .max(64)
      .regex(/^[a-z0-9_]+$/, "Key must contain lowercase letters, digits, or underscores"),
    label: z.string().trim().min(1).max(120),
    type: z.enum(["text", "textarea", "select", "checkbox", "image", "pdf"]),
    options: z.array(z.string().trim().min(1)).optional(),
    required: z.boolean().optional(),
    validator: z
      .enum(["url", "email", "eg_phone", "eg_national_id", "numeric", "regex"])
      .optional(),
    pattern: z.string().max(200).optional(),
    requiresReview: z.boolean().optional(),
    helpText: z.string().max(300).optional(),
  })
  .superRefine((field, ctx) => {
    if (field.type === "select" && (!field.options || field.options.length === 0)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `Select field "${field.label}" must define at least one option.`,
      });
    }
    if (field.validator === "regex" && field.pattern) {
      try {
        new RegExp(field.pattern);
      } catch {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Invalid regex pattern for field "${field.label}".`,
        });
      }
    }
  });

export const campaignBrandingSchema: z.ZodType<CampaignBrandingConfig> = z.object({
  headerImageUrl: z.string().url().optional().or(z.literal("")).transform((v) => v || undefined),
  originalHeaderImageUrl: z.string().url().optional().or(z.literal("")).transform((v) => v || undefined),
  headerImageWidth: z.number().int().positive().max(20000).optional(),
  headerImageHeight: z.number().int().positive().max(20000).optional(),
  headerImageLayout: z.enum(["auto", "poster", "wide"]).optional(),
  logoUrl: z.string().url().optional().or(z.literal("")).transform((v) => v || undefined),
  originalLogoUrl: z.string().url().optional().or(z.literal("")).transform((v) => v || undefined),
  accentColor: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/, "Accent color must be a 6-digit hex code")
    .optional()
    .or(z.literal(""))
    .transform((v) => v || undefined),
  websiteUrl: z.string().url().optional().or(z.literal("")).transform((v) => v || undefined),
  fees: z
    .object({
      amount: z.number().min(0),
      currency: z.string().trim().min(1).max(12),
      vodafoneCash: z.string().trim().max(64).optional(),
      instaPay: z.string().trim().max(120).optional(),
      telda: z.string().trim().max(120).optional(),
      instructions: z.string().trim().max(1000).optional(),
    })
    .optional(),
  categoryBookingCaps: z.record(z.string().min(1), z.number().int().min(1)).optional(),
});

/**
 * Produces a field-keyed error map for campaign settings inputs so both the
 * server action and the SettingsTab UI highlight every offending input inline.
 */
export function validateCampaignSettingsFields(input: {
  title?: string;
  locationUrl?: string | null;
  brandingJson?: CampaignBrandingConfig;
  customFieldsJson?: CustomFieldDefinition[];
}): Record<string, string> {
  const errors: Record<string, string> = {};

  if (input.title !== undefined && !input.title.trim()) {
    errors.title = "Event title is required.";
  }

  if (input.locationUrl && input.locationUrl.trim()) {
    try {
      const parsed = new URL(input.locationUrl.trim());
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
        errors.locationUrl = "Location URL must start with http:// or https://.";
      }
    } catch {
      errors.locationUrl = "Please enter a valid Google Maps or venue URL.";
    }
  }

  if (input.brandingJson) {
    const parsedBranding = campaignBrandingSchema.safeParse(input.brandingJson);
    if (!parsedBranding.success) {
      for (const issue of parsedBranding.error.issues) {
        const key = `branding.${issue.path.join(".") || "root"}`;
        if (!errors[key]) {
          if (key === "branding.headerImageUrl") {
            errors[key] = "Header banner URL must be a valid URL.";
          } else if (key === "branding.logoUrl") {
            errors[key] = "Event logo URL must be a valid URL.";
          } else if (key === "branding.websiteUrl") {
            errors[key] = "Event website URL must be a valid URL.";
          } else if (key === "branding.accentColor") {
            errors[key] = "Accent color must be a 6-digit hex code (e.g. #ffc627).";
          } else if (key === "branding.fees.amount") {
            errors[key] = "Fee amount must be 0 or greater.";
          } else {
            errors[key] = issue.message;
          }
        }
      }
    }
  }

  if (input.customFieldsJson) {
    const seenKeys = new Map<string, number>();
    input.customFieldsJson.forEach((cf, idx) => {
      const key = (cf.key ?? "").trim();
      const label = (cf.label ?? "").trim();

      if (!key) {
        errors[`customFields.${idx}.key`] = "Field key is required.";
      } else if (!/^[a-z0-9_]+$/.test(key)) {
        errors[`customFields.${idx}.key`] =
          "Key may only contain lowercase letters, digits, or underscores.";
      } else if (key.length > 64) {
        errors[`customFields.${idx}.key`] = "Key must be at most 64 characters.";
      } else if (seenKeys.has(key)) {
        errors[`customFields.${idx}.key`] = `Duplicate field key "${key}".`;
      } else {
        seenKeys.set(key, idx);
      }

      if (!label) {
        errors[`customFields.${idx}.label`] = "Field label is required.";
      } else if (label.length > 120) {
        errors[`customFields.${idx}.label`] =
          "Label must be at most 120 characters.";
      }

      if (cf.type === "select" && (!cf.options || cf.options.length === 0)) {
        errors[`customFields.${idx}.options`] =
          "Select fields need at least one comma-separated option.";
      }

      if (cf.validator === "regex" && cf.pattern) {
        try {
          new RegExp(cf.pattern);
        } catch {
          errors[`customFields.${idx}.pattern`] = "Invalid regular expression.";
        }
      }
    });
  }

  return errors;
}

function validateTextValue(
  field: CustomFieldDefinition,
  value: string
): string | null {
  switch (field.validator) {
    case "url": {
      try {
        const parsed = new URL(value);
        if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
          return `${field.label} must be a valid HTTP/HTTPS URL.`;
        }
        return null;
      } catch {
        return `${field.label} must be a valid URL.`;
      }
    }
    case "email":
      return isValidEmailSyntax(value)
        ? null
        : `${field.label} must be a valid email address.`;
    case "eg_phone":
      return isValidEgyptianPhone(value)
        ? null
        : `${field.label} must be a valid Egyptian mobile number.`;
    case "eg_national_id":
      return isValidEgyptianNationalId(value)
        ? null
        : `${field.label} must be a valid 14-digit Egyptian National ID.`;
    case "numeric":
      return /^-?\d+(?:\.\d+)?$/.test(value)
        ? null
        : `${field.label} must be a valid number.`;
    case "regex": {
      if (!field.pattern) return null;
      try {
        const re = new RegExp(field.pattern);
        return re.test(value) ? null : `${field.label} format is invalid.`;
      } catch {
        return null;
      }
    }
    default:
      return null;
  }
}

/**
 * Compiles a runtime Zod schema for non-file custom field answers from `customFieldsJson`.
 * (File fields of type `image` / `pdf` are validated separately via `validateMultipartFiles`
 * and stored as Cloudinary URLs in `customAnswersJson`.)
 */
export function buildCustomFieldsSchema(
  fields: readonly CustomFieldDefinition[]
) {
  const shape: Record<string, z.ZodTypeAny> = {};

  for (const field of fields) {
    if (field.type === "image" || field.type === "pdf") {
      // Validated through multipart upload pipeline; allow URL string or omitted/null here
      shape[field.key] = z.string().url().optional().nullable();
      continue;
    }

    if (field.type === "checkbox") {
      const boolSchema = z.preprocess((val) => {
        if (typeof val === "boolean") return val;
        if (val === "true" || val === "on" || val === "1") return true;
        if (val === "false" || val === "" || val === "0" || val == null)
          return false;
        return val;
      }, z.boolean());

      shape[field.key] = field.required
        ? boolSchema.refine((v) => v === true, {
            message: `${field.label} is required.`,
          })
        : boolSchema.optional().default(false);
      continue;
    }

    if (field.type === "select") {
      const allowed = field.options ?? [];
      const selectSchema = z
        .string()
        .trim()
        .superRefine((val, ctx) => {
          if (!val) {
            if (field.required) {
              ctx.addIssue({
                code: z.ZodIssueCode.custom,
                message: `${field.label} is required.`,
              });
            }
            return;
          }
          if (!allowed.includes(val)) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              message: `${field.label} must be one of the available options.`,
            });
          }
        });
      shape[field.key] = field.required
        ? selectSchema
        : selectSchema.optional().default("");
      continue;
    }

    // "text" | "textarea"
    const textSchema = z
      .string()
      .trim()
      .superRefine((val, ctx) => {
        if (!val) {
          if (field.required) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              message: `${field.label} is required.`,
            });
          }
          return;
        }
        const err = validateTextValue(field, val);
        if (err) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: err,
          });
        }
      });

    shape[field.key] = field.required
      ? textSchema
      : textSchema.optional().default("");
  }

  return z.object(shape);
}

// ============================================================================
// Multipart Upload Validation (4 MiB total, 2 MiB per file, JPG/PNG/WEBP + PDF)
// ============================================================================

export interface MultipartFileDescriptor {
  fieldName: string;
  mimeType: string;
  size: number;
  allowPdf?: boolean;
  buffer?: Uint8Array | Buffer;
}

export function validateMultipartFiles(
  files: readonly MultipartFileDescriptor[]
): { ok: true } | { ok: false; error: string } {
  let totalBytes = 0;

  for (const file of files) {
    if (file.size <= 0) {
      return { ok: false, error: `Uploaded file for ${file.fieldName} is empty.` };
    }
    if (file.size > MAX_SINGLE_FILE_BYTES) {
      return {
        ok: false,
        error: `File for ${file.fieldName} exceeds the 2 MB per-file limit.`,
      };
    }

    const effectiveMime = file.buffer
      ? detectUploadedFileMimeType(file.buffer)
      : file.mimeType;

    const isAllowedImage =
      effectiveMime !== null && ALLOWED_IMAGE_MIME_TYPES.has(effectiveMime);
    const isAllowedPdf =
      Boolean(file.allowPdf) && effectiveMime === ALLOWED_PDF_MIME_TYPE;

    if (!isAllowedImage && !isAllowedPdf) {
      const expected = file.allowPdf
        ? "JPG, PNG, WEBP, or PDF"
        : "JPG, PNG, or WEBP";
      return {
        ok: false,
        error: `Invalid file type for ${file.fieldName}. Allowed formats: ${expected}.`,
      };
    }

    totalBytes += file.size;
  }

  if (totalBytes > MAX_TOTAL_UPLOAD_BYTES) {
    return {
      ok: false,
      error: "Total uploaded files exceed the 4 MB request limit.",
    };
  }

  return { ok: true };
}
