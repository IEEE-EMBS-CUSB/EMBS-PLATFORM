import { describe, expect, it, vi } from "vitest";
import {
  buildCustomFieldsSchema,
  isValidCampaignSlug,
  isValidEgyptianNationalId,
  isValidEgyptianPhone,
  normalizeCampaignSlug,
  validateMultipartFiles,
} from "@/lib/events-validation";
import { validateEmailWithMx } from "@/lib/events-email-mx";
import type { CustomFieldDefinition } from "@/db/schema/events";

describe("events-validation", () => {
  describe("isValidEgyptianNationalId", () => {
    it("accepts valid 20th and 21st century Egyptian national IDs", () => {
      // Century 2 (1998-07-15, Cairo 01)
      expect(isValidEgyptianNationalId("29807150101234")).toBe(true);
      // Century 3 (2004-02-29 leap year, Giza 21)
      expect(isValidEgyptianNationalId("30402292101234")).toBe(true);
      // Born abroad code 88
      expect(isValidEgyptianNationalId("30211058801234")).toBe(true);
    });

    it("rejects malformed lengths, invalid centuries, impossible calendar dates, and bad governorates", () => {
      expect(isValidEgyptianNationalId("1234567890123")).toBe(false); // 13 digits
      expect(isValidEgyptianNationalId("298071501012345")).toBe(false); // 15 digits
      expect(isValidEgyptianNationalId("19807150101234")).toBe(false); // century 1
      expect(isValidEgyptianNationalId("49807150101234")).toBe(false); // century 4
      expect(isValidEgyptianNationalId("30302292101234")).toBe(false); // 2003-02-29 not a leap year
      expect(isValidEgyptianNationalId("30413012101234")).toBe(false); // month 13
      expect(isValidEgyptianNationalId("30404312101234")).toBe(false); // April 31
      expect(isValidEgyptianNationalId("30405129901234")).toBe(false); // invalid gov 99
      expect(isValidEgyptianNationalId("30405120501234")).toBe(false); // invalid gov 05
    });
  });

  describe("isValidEgyptianPhone", () => {
    it("validates Egyptian mobile numbers using src/lib/phone.ts normalization", () => {
      expect(isValidEgyptianPhone("01012345678")).toBe(true);
      expect(isValidEgyptianPhone("+20 111 234 5678")).toBe(true);
      expect(isValidEgyptianPhone("00201212345678")).toBe(true);
      expect(isValidEgyptianPhone("201512345678")).toBe(true);
    });

    it("rejects non-Egyptian or invalid phone numbers", () => {
      expect(isValidEgyptianPhone("+14155552671")).toBe(false);
      expect(isValidEgyptianPhone("01312345678")).toBe(false);
      expect(isValidEgyptianPhone("0101234567")).toBe(false);
      expect(isValidEgyptianPhone("not-a-phone")).toBe(false);
    });
  });

  describe("validateEmailWithMx", () => {
    it("accepts syntactically valid email when MX lookup returns records", async () => {
      const resolver = vi.fn().mockResolvedValue([{ exchange: "mx.example.com", priority: 10 }]);
      await expect(
        validateEmailWithMx("student@cu.edu.eg", resolver)
      ).resolves.toBe(true);
      expect(resolver).toHaveBeenCalledWith("cu.edu.eg");
    });

    it("rejects bad syntax without calling DNS", async () => {
      const resolver = vi.fn();
      await expect(validateEmailWithMx("bad-email", resolver)).resolves.toBe(
        false
      );
      expect(resolver).not.toHaveBeenCalled();
    });

    it("rejects when MX lookup throws or returns empty", async () => {
      const emptyResolver = vi.fn().mockResolvedValue([]);
      await expect(
        validateEmailWithMx("user@no-mx.invalid", emptyResolver)
      ).resolves.toBe(false);

      const errResolver = vi.fn().mockRejectedValue(new Error("ENOTFOUND"));
      await expect(
        validateEmailWithMx("user@nonexistent.invalid", errResolver)
      ).resolves.toBe(false);
    });
  });

  describe("buildCustomFieldsSchema", () => {
    const fields: CustomFieldDefinition[] = [
      {
        key: "linkedin",
        label: "LinkedIn Profile",
        type: "text",
        required: true,
        validator: "url",
      },
      {
        key: "grad_year",
        label: "Graduation Year",
        type: "text",
        required: false,
        validator: "numeric",
      },
      {
        key: "track",
        label: "Track",
        type: "select",
        options: ["AI", "Hardware", "Bioinformatics"],
        required: true,
      },
      {
        key: "agree_coc",
        label: "Code of Conduct",
        type: "checkbox",
        required: true,
      },
      {
        key: "team_code",
        label: "Team Code",
        type: "text",
        validator: "regex",
        pattern: "^EMBS-\\d{3}$",
      },
    ];

    it("accepts valid answers matching all dynamic constraints", () => {
      const schema = buildCustomFieldsSchema(fields);
      const parsed = schema.safeParse({
        linkedin: "https://linkedin.com/in/member",
        grad_year: "2027",
        track: "AI",
        agree_coc: true,
        team_code: "EMBS-042",
      });
      expect(parsed.success).toBe(true);
    });

    it("rejects invalid url, out-of-list select, unchecked required checkbox, and regex mismatch", () => {
      const schema = buildCustomFieldsSchema(fields);
      const parsed = schema.safeParse({
        linkedin: "not-a-url",
        grad_year: "abc",
        track: "Unknown",
        agree_coc: false,
        team_code: "BAD",
      });
      expect(parsed.success).toBe(false);
    });
  });

  describe("validateMultipartFiles", () => {
    it("enforces per-file 2 MiB limit, 4 MiB total limit, and MIME rules", () => {
      const okImg = {
        fieldName: "nationalIdImg",
        mimeType: "image/jpeg",
        size: 1_500_000,
      };
      const okPdf = {
        fieldName: "custom_cv",
        mimeType: "application/pdf",
        size: 1_500_000,
        allowPdf: true,
      };
      expect(validateMultipartFiles([okImg, okPdf]).ok).toBe(true);

      // Exceeds 4 MiB total
      expect(
        validateMultipartFiles([
          { fieldName: "a", mimeType: "image/png", size: 1_800_000 },
          { fieldName: "b", mimeType: "image/png", size: 1_800_000 },
          { fieldName: "c", mimeType: "image/png", size: 1_000_000 },
        ]).ok
      ).toBe(false);

      // Exceeds 2 MiB single file
      expect(
        validateMultipartFiles([
          { fieldName: "a", mimeType: "image/webp", size: 2_200_000 },
        ]).ok
      ).toBe(false);

      // Disallowed PDF on image-only field
      expect(
        validateMultipartFiles([
          { fieldName: "paymentImg", mimeType: "application/pdf", size: 50_000 },
        ]).ok
      ).toBe(false);
    });
  });

  describe("slug helpers", () => {
    it("normalizes and validates campaign slugs", () => {
      expect(normalizeCampaignSlug("CUBES 2026!!")).toBe("cubes-2026");
      expect(isValidCampaignSlug("cubes-2026")).toBe(true);
      expect(isValidCampaignSlug("CUBES_2026")).toBe(false);
      expect(isValidCampaignSlug("a")).toBe(false);
    });
  });
});
