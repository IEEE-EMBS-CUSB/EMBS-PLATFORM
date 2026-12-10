"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import {
  AlertCircle,
  CheckCircle2,
  CreditCard,
  Loader2,
  Upload,
} from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type {
  CampaignBrandingConfig,
  CustomFieldDefinition,
} from "@/db/schema/events";
import {
  MAX_SINGLE_FILE_BYTES,
  MAX_TOTAL_UPLOAD_BYTES,
} from "@/lib/events-validation";
import { cn } from "@/lib/utils";

interface LookupOption {
  id: number;
  name: string;
}

interface EventRegisterFormProps {
  slug: string;
  title: string;
  isRegistrationOpen: boolean;
  closedReason?: string | null;
  remainingRegistrations: number | null;
  requiresNationalId: boolean;
  requiresPayment: boolean;
  requiresApproval: boolean;
  hasSessions: boolean;
  branding: CampaignBrandingConfig;
  customFields: CustomFieldDefinition[];
  universities: LookupOption[];
  faculties: LookupOption[];
}

export function EventRegisterForm({
  slug,
  title,
  isRegistrationOpen,
  closedReason,
  remainingRegistrations,
  requiresNationalId,
  requiresPayment,
  requiresApproval,
  hasSessions,
  branding,
  customFields,
  universities,
  faculties,
}: EventRegisterFormProps) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [nationalId, setNationalId] = useState("");
  const [isMale, setIsMale] = useState<string>("");
  const [universityId, setUniversityId] = useState<string>("");
  const [otherUniversityName, setOtherUniversityName] = useState("");
  const [facultyId, setFacultyId] = useState<string>("");
  const [otherFacultyName, setOtherFacultyName] = useState("");
  const [major, setMajor] = useState("");

  const [nationalIdFile, setNationalIdFile] = useState<File | null>(null);
  const [paymentFile, setPaymentFile] = useState<File | null>(null);
  const [customValues, setCustomValues] = useState<Record<string, string | boolean>>({});
  const [customFiles, setCustomFiles] = useState<Record<string, File | null>>({});

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<{
    message: string;
    autoApproved: boolean;
  } | null>(null);

  if (!isRegistrationOpen) {
    return (
      <div className="rounded-xl border border-border bg-white p-6 text-center shadow-xs sm:p-8">
        <AlertCircle
          className="mx-auto h-10 w-10 text-[#772583]"
          aria-hidden="true"
        />
        <h2 className="mt-3 font-heading text-lg font-bold text-[#002855]">
          Registration Closed
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">
          {closedReason ||
            `Registration for ${title} is currently closed.`}
        </p>
        {hasSessions && (
          <div className="mt-5">
            <Link
              href={`/e/${encodeURIComponent(slug)}/sessions`}
              className={cn(
                buttonVariants({ variant: "outline" }),
                "border-[#772583] text-[#772583] hover:bg-[#f5edf7]"
              )}
            >
              Already registered? Book Sessions
            </Link>
          </div>
        )}
      </div>
    );
  }

  if (success) {
    return (
      <div className="rounded-xl border border-[#78be20]/40 bg-white p-6 text-center shadow-xs sm:p-8">
        <CheckCircle2
          className="mx-auto h-12 w-12 text-[#1e6b0a]"
          aria-hidden="true"
        />
        <h2 className="mt-3 font-heading text-xl font-bold text-[#002855]">
          {success.autoApproved ? "You're Registered!" : "Application Received"}
        </h2>
        <p className="mx-auto mt-2 max-w-md text-sm leading-relaxed text-muted-foreground">
          {success.message}
        </p>
        {hasSessions && success.autoApproved && (
          <div className="mt-6">
            <Link
              href={`/e/${encodeURIComponent(slug)}/sessions`}
              className={cn(
                buttonVariants(),
                "bg-[#772583] text-white hover:bg-[#5a1b63]"
              )}
            >
              Continue to Session Booking
            </Link>
          </div>
        )}
      </div>
    );
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);

    // Client-side upload size pre-check (2 MiB / file, 4 MiB total)
    const allFiles: File[] = [];
    if (requiresNationalId && nationalIdFile) allFiles.push(nationalIdFile);
    if (requiresPayment && paymentFile) allFiles.push(paymentFile);
    for (const f of Object.values(customFiles)) {
      if (f) allFiles.push(f);
    }

    let totalSize = 0;
    for (const f of allFiles) {
      if (f.size > MAX_SINGLE_FILE_BYTES) {
        setError(`"${f.name}" exceeds the 2 MB per-file limit.`);
        return;
      }
      totalSize += f.size;
    }
    if (totalSize > MAX_TOTAL_UPLOAD_BYTES) {
      setError("Total size of uploaded files exceeds the 4 MB limit.");
      return;
    }

    setSubmitting(true);
    try {
      const formData = new FormData();
      formData.set("name", name.trim());
      formData.set("email", email.trim());
      formData.set("phone", phone.trim());
      if (nationalId.trim()) formData.set("nationalId", nationalId.trim());
      formData.set("isMale", isMale);
      formData.set("universityId", universityId);
      if (universityId === "other") {
        formData.set("otherUniversityName", otherUniversityName.trim());
      }
      formData.set("facultyId", facultyId);
      if (facultyId === "other") {
        formData.set("otherFacultyName", otherFacultyName.trim());
      }
      formData.set("major", major.trim());

      if (requiresNationalId && nationalIdFile) {
        formData.set("nationalIdImg", nationalIdFile);
      }
      if (requiresPayment && paymentFile) {
        formData.set("paymentImg", paymentFile);
      }

      formData.set("customAnswers", JSON.stringify(customValues));
      for (const [key, file] of Object.entries(customFiles)) {
        if (file) {
          formData.set(`custom_${key}`, file);
        }
      }

      const res = await fetch(`/api/public/events/${encodeURIComponent(slug)}/register`, {
        method: "POST",
        body: formData,
      });

      const data = (await res.json()) as {
        ok?: boolean;
        message?: string;
        autoApproved?: boolean;
        error?: string;
      };

      if (!res.ok || !data.ok) {
        setError(data.error || "Unable to submit registration.");
        return;
      }

      setSuccess({
        message: data.message || "Registration submitted successfully.",
        autoApproved: Boolean(data.autoApproved),
      });
    } catch {
      setError("Network error while submitting registration. Please try again.");
    } finally {
      setSubmitting(false);
    }
  }

  const fees = branding?.fees;

  return (
    <form
      onSubmit={handleSubmit}
      className="space-y-6 rounded-xl border border-border bg-white p-5 shadow-xs sm:p-7"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-4">
        <div>
          <h2 className="font-heading text-lg font-bold text-[#002855]">
            Attendee Registration
          </h2>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {requiresApproval
              ? "Your registration will be reviewed by organizers before your QR ticket is emailed."
              : "Instant confirmation — your attendance QR code will be emailed right after submitting."}
          </p>
        </div>
        {remainingRegistrations !== null && (
          <span className="rounded-full bg-[#f5edf7] px-3 py-1 text-xs font-semibold text-[#5a1b63]">
            {remainingRegistrations} spot{remainingRegistrations === 1 ? "" : "s"} left
          </span>
        )}
      </div>

      {error && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-lg border border-[#ba0c2f]/30 bg-[#ba0c2f]/10 p-3.5 text-sm font-medium text-[#ba0c2f]"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}

      {/* Personal Information */}
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="min-w-0 space-y-1.5 sm:col-span-2">
          <Label htmlFor="reg-name">Full Name *</Label>
          <Input
            id="reg-name"
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. Mariam Ahmed Hassan"
          />
        </div>

        <div className="min-w-0 space-y-1.5">
          <Label htmlFor="reg-email">Email Address *</Label>
          <Input
            id="reg-email"
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="name@example.com"
          />
        </div>

        <div className="min-w-0 space-y-1.5">
          <Label htmlFor="reg-phone">Phone Number (WhatsApp / Mobile) *</Label>
          <Input
            id="reg-phone"
            type="tel"
            required
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            placeholder="010XXXXXXXX"
          />
        </div>

        <div className="min-w-0 space-y-1.5">
          <Label htmlFor="reg-gender">Gender *</Label>
          <select
            id="reg-gender"
            required
            value={isMale}
            onChange={(e) => setIsMale(e.target.value)}
            className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#00629b]"
          >
            <option value="">Select gender...</option>
            <option value="male">Male</option>
            <option value="female">Female</option>
          </select>
        </div>

        {requiresNationalId && (
          <div className="min-w-0 space-y-1.5">
            <Label htmlFor="reg-nid">Egyptian National ID (14 digits) *</Label>
            <Input
              id="reg-nid"
              required
              maxLength={14}
              inputMode="numeric"
              value={nationalId}
              onChange={(e) => setNationalId(e.target.value.replace(/\D/g, ""))}
              placeholder="3XXXXXXXXXXXXX"
            />
          </div>
        )}
      </div>

      {/* Academic Information (Always Mandatory) */}
      <div className="grid gap-4 border-t border-border pt-5 sm:grid-cols-2">
        <div className="min-w-0 space-y-1.5">
          <Label htmlFor="reg-university">University *</Label>
          <select
            id="reg-university"
            required
            value={universityId}
            onChange={(e) => setUniversityId(e.target.value)}
            className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#00629b]"
          >
            <option value="">Select university...</option>
            {universities.map((u) => (
              <option key={u.id} value={String(u.id)}>
                {u.name}
              </option>
            ))}
            <option value="other">Other</option>
          </select>
        </div>

        {universityId === "other" && (
          <div className="min-w-0 space-y-1.5">
            <Label htmlFor="reg-other-uni">Enter University Name *</Label>
            <Input
              id="reg-other-uni"
              required
              value={otherUniversityName}
              onChange={(e) => setOtherUniversityName(e.target.value)}
              placeholder="Your university name"
            />
          </div>
        )}

        <div className="min-w-0 space-y-1.5">
          <Label htmlFor="reg-faculty">Faculty *</Label>
          <select
            id="reg-faculty"
            required
            value={facultyId}
            onChange={(e) => setFacultyId(e.target.value)}
            className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#00629b]"
          >
            <option value="">Select faculty...</option>
            {faculties.map((f) => (
              <option key={f.id} value={String(f.id)}>
                {f.name}
              </option>
            ))}
            <option value="other">Other</option>
          </select>
        </div>

        {facultyId === "other" && (
          <div className="min-w-0 space-y-1.5">
            <Label htmlFor="reg-other-fac">Enter Faculty Name *</Label>
            <Input
              id="reg-other-fac"
              required
              value={otherFacultyName}
              onChange={(e) => setOtherFacultyName(e.target.value)}
              placeholder="Your faculty name"
            />
          </div>
        )}

        <div className="min-w-0 space-y-1.5 sm:col-span-2">
          <Label htmlFor="reg-major">Major / Department *</Label>
          <Input
            id="reg-major"
            required
            value={major}
            onChange={(e) => setMajor(e.target.value)}
            placeholder="e.g. Systems and Biomedical Engineering"
          />
        </div>
      </div>

      {/* Conditional Verification Uploads */}
      {(requiresNationalId || requiresPayment) && (
        <div className="space-y-4 border-t border-border pt-5">
          <h3 className="font-heading text-sm font-bold text-[#002855]">
            Verification Documents
          </h3>

          {requiresPayment && fees && (
            <div className="rounded-lg border border-[#772583]/25 bg-[#f5edf7] p-4 text-sm">
              <div className="flex items-center gap-2 font-bold text-[#5a1b63]">
                <CreditCard className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>
                  Registration Fee: {fees.amount} {fees.currency}
                </span>
              </div>
              <div className="mt-2 space-y-1 text-xs text-[#002855]">
                {fees.vodafoneCash && (
                  <p>
                    <strong>Vodafone Cash:</strong> {fees.vodafoneCash}
                  </p>
                )}
                {fees.instaPay && (
                  <p>
                    <strong>InstaPay:</strong> {fees.instaPay}
                  </p>
                )}
                {fees.telda && (
                  <p>
                    <strong>Telda:</strong> {fees.telda}
                  </p>
                )}
                {fees.instructions && <p className="mt-1">{fees.instructions}</p>}
              </div>
            </div>
          )}

          <div className="grid gap-4 sm:grid-cols-2">
            {requiresNationalId && (
              <div className="min-w-0 space-y-1.5">
                <Label htmlFor="reg-nid-img">
                  National ID Photo (JPG/PNG/WEBP, max 2 MB) *
                </Label>
                <Input
                  id="reg-nid-img"
                  type="file"
                  required
                  accept="image/jpeg,image/png,image/webp"
                  onChange={(e) => setNationalIdFile(e.target.files?.[0] ?? null)}
                />
              </div>
            )}

            {requiresPayment && (
              <div className="min-w-0 space-y-1.5">
                <Label htmlFor="reg-pay-img">
                  Payment Receipt Screenshot (JPG/PNG/WEBP, max 2 MB) *
                </Label>
                <Input
                  id="reg-pay-img"
                  type="file"
                  required
                  accept="image/jpeg,image/png,image/webp"
                  onChange={(e) => setPaymentFile(e.target.files?.[0] ?? null)}
                />
              </div>
            )}
          </div>
        </div>
      )}

      {/* Dynamic Campaign Custom Fields */}
      {customFields.length > 0 && (
        <div className="space-y-4 border-t border-border pt-5">
          <h3 className="font-heading text-sm font-bold text-[#002855]">
            Additional Details
          </h3>
          <div className="grid gap-4 sm:grid-cols-2">
            {customFields.map((field) => {
              const id = `custom-${field.key}`;
              const labelText = `${field.label}${field.required ? " *" : ""}`;

              if (field.type === "checkbox") {
                return (
                  <div
                    key={field.key}
                    className="flex min-w-0 items-start gap-2.5 sm:col-span-2"
                  >
                    <input
                      id={id}
                      type="checkbox"
                      required={Boolean(field.required)}
                      checked={Boolean(customValues[field.key])}
                      onChange={(e) =>
                        setCustomValues((prev) => ({
                          ...prev,
                          [field.key]: e.target.checked,
                        }))
                      }
                      className="mt-1 h-4 w-4 rounded border-input accent-[#772583]"
                    />
                    <div className="min-w-0">
                      <Label htmlFor={id} className="cursor-pointer">
                        {labelText}
                      </Label>
                      {field.helpText && (
                        <p className="text-xs text-muted-foreground">
                          {field.helpText}
                        </p>
                      )}
                    </div>
                  </div>
                );
              }

              if (field.type === "textarea") {
                return (
                  <div key={field.key} className="min-w-0 space-y-1.5 sm:col-span-2">
                    <Label htmlFor={id}>{labelText}</Label>
                    <textarea
                      id={id}
                      rows={3}
                      required={Boolean(field.required)}
                      value={String(customValues[field.key] ?? "")}
                      onChange={(e) =>
                        setCustomValues((prev) => ({
                          ...prev,
                          [field.key]: e.target.value,
                        }))
                      }
                      className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#00629b]"
                    />
                    {field.helpText && (
                      <p className="text-xs text-muted-foreground">
                        {field.helpText}
                      </p>
                    )}
                  </div>
                );
              }

              if (field.type === "select") {
                return (
                  <div key={field.key} className="min-w-0 space-y-1.5">
                    <Label htmlFor={id}>{labelText}</Label>
                    <select
                      id={id}
                      required={Boolean(field.required)}
                      value={String(customValues[field.key] ?? "")}
                      onChange={(e) =>
                        setCustomValues((prev) => ({
                          ...prev,
                          [field.key]: e.target.value,
                        }))
                      }
                      className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#00629b]"
                    >
                      <option value="">Select an option...</option>
                      {(field.options ?? []).map((opt) => (
                        <option key={opt} value={opt}>
                          {opt}
                        </option>
                      ))}
                    </select>
                    {field.helpText && (
                      <p className="text-xs text-muted-foreground">
                        {field.helpText}
                      </p>
                    )}
                  </div>
                );
              }

              if (field.type === "image" || field.type === "pdf") {
                return (
                  <div key={field.key} className="min-w-0 space-y-1.5">
                    <Label htmlFor={id}>
                      {labelText}{" "}
                      <span className="font-normal text-muted-foreground">
                        ({field.type === "pdf" ? "PDF/Image" : "JPG/PNG/WEBP"}, max 2 MB)
                      </span>
                    </Label>
                    <Input
                      id={id}
                      type="file"
                      required={Boolean(field.required)}
                      accept={
                        field.type === "pdf"
                          ? "application/pdf,image/jpeg,image/png,image/webp"
                          : "image/jpeg,image/png,image/webp"
                      }
                      onChange={(e) =>
                        setCustomFiles((prev) => ({
                          ...prev,
                          [field.key]: e.target.files?.[0] ?? null,
                        }))
                      }
                    />
                    {field.helpText && (
                      <p className="text-xs text-muted-foreground">
                        {field.helpText}
                      </p>
                    )}
                  </div>
                );
              }

              return (
                <div key={field.key} className="min-w-0 space-y-1.5">
                  <Label htmlFor={id}>{labelText}</Label>
                  <Input
                    id={id}
                    required={Boolean(field.required)}
                    value={String(customValues[field.key] ?? "")}
                    onChange={(e) =>
                      setCustomValues((prev) => ({
                        ...prev,
                        [field.key]: e.target.value,
                      }))
                    }
                  />
                  {field.helpText && (
                    <p className="text-xs text-muted-foreground">
                      {field.helpText}
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      <div className="flex flex-col gap-3 border-t border-border pt-4 sm:flex-row sm:items-center sm:justify-between">
        <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <Upload className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>Max 2 MB per file · 4 MB total uploads</span>
        </p>
        <Button
          type="submit"
          disabled={submitting}
          className="h-11 bg-[#772583] px-6 font-semibold text-white hover:bg-[#5a1b63]"
        >
          {submitting ? (
            <>
              <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />
              Submitting...
            </>
          ) : (
            "Submit Registration"
          )}
        </Button>
      </div>
    </form>
  );
}
