"use client";

import { useState, type ChangeEvent, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import {
  Check,
  Copy,
  Loader2,
  Plus,
  Save,
  Trash2,
  Upload,
} from "lucide-react";
import {
  changeCampaignStatusAction,
  createCampaignSessionAction,
  deleteCampaignSessionAction,
  updateCampaignSessionAction,
  updateCampaignSettingsAction,
} from "@/app/events-admin/actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type {
  CampaignBrandingConfig,
  CampaignStatus,
  CustomFieldDefinition,
  CustomFieldType,
  CustomFieldValidator,
} from "@/db/schema/events";
import { formatCairoDateTimeLocal, formatDisplayDateTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import type {
  AdminCampaignViewData,
  AdminPermissionsFlags,
  AdminSessionRow,
} from "./types";

interface SettingsTabProps {
  campaign: AdminCampaignViewData;
  sessions: AdminSessionRow[];
  permissions: AdminPermissionsFlags;
  portalOrigin: string;
}

export function SettingsTab({
  campaign,
  sessions,
  permissions,
  portalOrigin,
}: SettingsTabProps) {
  const router = useRouter();
  const [saving, setSaving] = useState(false);
  const [uploadingKind, setUploadingKind] = useState<"header" | "logo" | null>(
    null
  );
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{
    type: "ok" | "err";
    text: string;
  } | null>(null);

  // Campaign settings state
  const [title, setTitle] = useState(campaign.title);
  const [description, setDescription] = useState(campaign.description ?? "");
  const [startsAt, setStartsAt] = useState(
    campaign.startsAt ? formatCairoDateTimeLocal(campaign.startsAt) : ""
  );
  const [endsAt, setEndsAt] = useState(
    campaign.endsAt ? formatCairoDateTimeLocal(campaign.endsAt) : ""
  );
  const [registrationDeadline, setRegistrationDeadline] = useState(
    campaign.registrationDeadline
      ? formatCairoDateTimeLocal(campaign.registrationDeadline)
      : ""
  );
  const [maxRegistrations, setMaxRegistrations] = useState(
    campaign.maxRegistrations ? String(campaign.maxRegistrations) : ""
  );
  const [maxSessionsPerAttendee, setMaxSessionsPerAttendee] = useState(
    campaign.maxSessionsPerAttendee ? String(campaign.maxSessionsPerAttendee) : ""
  );
  const [isRegistrationOpen, setIsRegistrationOpen] = useState(
    campaign.isRegistrationOpen
  );
  const [isBookingOpen, setIsBookingOpen] = useState(campaign.isBookingOpen);
  const [requiresNationalId, setRequiresNationalId] = useState(
    campaign.requiresNationalId
  );
  const [requiresPayment, setRequiresPayment] = useState(campaign.requiresPayment);
  const [requiresApproval, setRequiresApproval] = useState(
    campaign.requiresApproval
  );
  const [hasSessions, setHasSessions] = useState(campaign.hasSessions);
  const [hasCatering, setHasCatering] = useState(campaign.hasCatering);

  // Branding state
  const [headerImageUrl, setHeaderImageUrl] = useState(
    campaign.brandingJson.headerImageUrl ?? ""
  );
  const [logoUrl, setLogoUrl] = useState(campaign.brandingJson.logoUrl ?? "");
  const [accentColor, setAccentColor] = useState(
    campaign.brandingJson.accentColor ?? "#ffc627"
  );
  const [websiteUrl, setWebsiteUrl] = useState(
    campaign.brandingJson.websiteUrl ?? ""
  );
  const [feeAmount, setFeeAmount] = useState(
    campaign.brandingJson.fees?.amount !== undefined
      ? String(campaign.brandingJson.fees.amount)
      : ""
  );
  const [feeCurrency, setFeeCurrency] = useState(
    campaign.brandingJson.fees?.currency ?? "EGP"
  );
  const [vodafoneCash, setVodafoneCash] = useState(
    campaign.brandingJson.fees?.vodafoneCash ?? ""
  );
  const [instaPay, setInstaPay] = useState(
    campaign.brandingJson.fees?.instaPay ?? ""
  );
  const [telda, setTelda] = useState(campaign.brandingJson.fees?.telda ?? "");
  const [feeInstructions, setFeeInstructions] = useState(
    campaign.brandingJson.fees?.instructions ?? ""
  );

  // Custom fields builder
  const [customFields, setCustomFields] = useState<CustomFieldDefinition[]>(
    campaign.customFieldsJson ?? []
  );

  // New session form
  const [sessName, setSessName] = useState("");
  const [sessCategory, setSessCategory] = useState("Workshop");
  const [sessDate, setSessDate] = useState("");
  const [sessDuration, setSessDuration] = useState("60");
  const [sessLimit, setSessLimit] = useState("30");
  const [sessSlotDuration, setSessSlotDuration] = useState("0");
  const [sessParallel, setSessParallel] = useState("1");
  const [sessDesc, setSessDesc] = useState("");
  const [addingSession, setAddingSession] = useState(false);

  const readOnly = !permissions.canManageSettings;

  function toCairoIso(localDt: string): string | null {
    if (!localDt.trim()) return null;
    // Interpret naive YYYY-MM-DDTHH:mm as Cairo time (+02:00/+03:00 resolved by Date or standard input)
    const d = new Date(localDt);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }

  async function copyUrl(id: string, url: string) {
    try {
      await navigator.clipboard.writeText(url);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 2000);
    } catch {
      // Fallback ignored
    }
  }

  async function handleBrandingUpload(
    kind: "header" | "logo",
    e: ChangeEvent<HTMLInputElement>
  ) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;

    setUploadingKind(kind);
    setFeedback(null);
    try {
      const fd = new FormData();
      fd.set("file", file);
      fd.set("kind", kind);
      const res = await fetch(
        `/api/events-admin/${encodeURIComponent(campaign.slug)}/branding/upload`,
        { method: "POST", body: fd }
      );
      const data = (await res.json()) as {
        ok?: boolean;
        url?: string;
        error?: string;
      };
      if (!res.ok || !data.ok || !data.url) {
        setFeedback({ type: "err", text: data.error || "Upload failed." });
        return;
      }
      if (kind === "header") setHeaderImageUrl(data.url);
      else setLogoUrl(data.url);
      setFeedback({
        type: "ok",
        text: `Uploaded ${kind} image. Click "Save Campaign Settings" to apply.`,
      });
    } catch {
      setFeedback({ type: "err", text: "Network error uploading image." });
    } finally {
      setUploadingKind(null);
    }
  }

  async function handleSaveSettings(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setFeedback(null);

    const brandingJson: CampaignBrandingConfig = {
      ...(headerImageUrl.trim() ? { headerImageUrl: headerImageUrl.trim() } : {}),
      ...(logoUrl.trim() ? { logoUrl: logoUrl.trim() } : {}),
      ...(accentColor.trim() ? { accentColor: accentColor.trim() } : {}),
      ...(websiteUrl.trim() ? { websiteUrl: websiteUrl.trim() } : {}),
      ...(feeAmount !== ""
        ? {
            fees: {
              amount: Number(feeAmount) || 0,
              currency: feeCurrency.trim() || "EGP",
              ...(vodafoneCash.trim() ? { vodafoneCash: vodafoneCash.trim() } : {}),
              ...(instaPay.trim() ? { instaPay: instaPay.trim() } : {}),
              ...(telda.trim() ? { telda: telda.trim() } : {}),
              ...(feeInstructions.trim()
                ? { instructions: feeInstructions.trim() }
                : {}),
            },
          }
        : {}),
    };

    try {
      const res = await updateCampaignSettingsAction(campaign.slug, {
        title: title.trim(),
        description: description.trim() || null,
        startsAt: toCairoIso(startsAt),
        endsAt: toCairoIso(endsAt),
        registrationDeadline: toCairoIso(registrationDeadline),
        isRegistrationOpen,
        isBookingOpen,
        maxRegistrations: maxRegistrations ? Number(maxRegistrations) : null,
        maxSessionsPerAttendee: maxSessionsPerAttendee
          ? Number(maxSessionsPerAttendee)
          : null,
        requiresNationalId,
        requiresPayment,
        requiresApproval,
        hasSessions,
        hasCatering,
        brandingJson,
        customFieldsJson: customFields,
      });

      if (!res.ok) {
        setFeedback({ type: "err", text: res.error || "Failed to save settings." });
        return;
      }
      setFeedback({ type: "ok", text: "Campaign settings saved." });
      router.refresh();
    } finally {
      setSaving(false);
    }
  }

  async function handleStatusChange(nextStatus: CampaignStatus) {
    setSaving(true);
    setFeedback(null);
    try {
      const res = await changeCampaignStatusAction(campaign.slug, nextStatus);
      if (!res.ok) {
        setFeedback({ type: "err", text: res.error || "Failed to update status." });
        return;
      }
      setFeedback({ type: "ok", text: `Campaign status changed to ${nextStatus}.` });
      router.refresh();
    } finally {
      setSaving(false);
    }
  }

  async function handleAddSession(e: FormEvent) {
    e.preventDefault();
    setAddingSession(true);
    setFeedback(null);
    try {
      const res = await createCampaignSessionAction(campaign.slug, {
        name: sessName.trim(),
        category: sessCategory.trim() || "Workshop",
        date: toCairoIso(sessDate) || new Date().toISOString(),
        durationMinutes: Number(sessDuration) || 0,
        bookingLimit: Number(sessLimit) || 0,
        slotDurationMinutes: Number(sessSlotDuration) || 0,
        parallelCapacity: Number(sessParallel) || 1,
        description: sessDesc.trim() || null,
      });
      if (!res.ok) {
        setFeedback({ type: "err", text: res.error || "Failed to add session." });
        return;
      }
      setSessName("");
      setSessDesc("");
      setFeedback({ type: "ok", text: "Session created." });
      router.refresh();
    } finally {
      setAddingSession(false);
    }
  }

  const registerPublicUrl = `${portalOrigin}/e/${encodeURIComponent(campaign.slug)}/register`;

  return (
    <div className="space-y-6">
      {feedback && (
        <div
          role="status"
          className={cn(
            "rounded-lg border px-4 py-2.5 text-sm font-medium",
            feedback.type === "ok"
              ? "border-[#78be20]/40 bg-[#78be20]/10 text-[#1e6b0a]"
              : "border-[#ba0c2f]/30 bg-[#ba0c2f]/10 text-[#ba0c2f]"
          )}
        >
          {feedback.text}
        </div>
      )}

      {/* Lifecycle & Quick Links Bar */}
      <div className="flex flex-col gap-3 rounded-xl border border-border bg-white p-5 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-1">
          <h3 className="font-heading text-sm font-bold text-[#002855]">
            Campaign Lifecycle &amp; Public Registration Link
          </h3>
          <p className="text-xs text-muted-foreground">
            Current status: <strong className="uppercase">{campaign.status}</strong> ·{" "}
            <code className="text-[11px]">{registerPublicUrl}</code>
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => copyUrl("register", registerPublicUrl)}
            className="gap-1.5 text-xs"
          >
            {copiedId === "register" ? (
              <Check className="h-3.5 w-3.5 text-[#1e6b0a]" />
            ) : (
              <Copy className="h-3.5 w-3.5" />
            )}
            Copy Register Link
          </Button>

          {campaign.status === "draft" && permissions.canManageSettings && (
            <Button
              type="button"
              size="sm"
              disabled={saving}
              onClick={() => handleStatusChange("published")}
              className="bg-[#1e6b0a] text-xs text-white hover:bg-[#165107]"
            >
              Publish Event
            </Button>
          )}
          {campaign.status === "published" && permissions.canManageSettings && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={saving}
              onClick={() => handleStatusChange("draft")}
              className="text-xs"
            >
              Revert to Draft
            </Button>
          )}
          {campaign.status !== "archived" && permissions.canArchive && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={saving}
              onClick={() => {
                if (window.confirm("Archive this campaign? Archived campaigns become read-only.")) {
                  handleStatusChange("archived");
                }
              }}
              className="border-[#ba0c2f]/40 text-xs text-[#ba0c2f] hover:bg-[#ba0c2f]/10"
            >
              Archive Campaign
            </Button>
          )}
          {campaign.status === "archived" && permissions.canArchive && (
            <Button
              type="button"
              size="sm"
              disabled={saving}
              onClick={() => handleStatusChange("draft")}
              className="bg-[#772583] text-xs text-white hover:bg-[#5a1b63]"
            >
              Restore to Draft
            </Button>
          )}
        </div>
      </div>

      {/* Main Campaign Settings Form */}
      <form
        onSubmit={handleSaveSettings}
        className="space-y-6 rounded-xl border border-border bg-white p-5 sm:p-6"
      >
        <h3 className="font-heading text-base font-bold text-[#002855]">
          General Settings, Toggles &amp; Branding
        </h3>

        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor="set-title">Event Title</Label>
            <Input
              id="set-title"
              disabled={readOnly}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor="set-desc">Description</Label>
            <textarea
              id="set-desc"
              rows={2}
              disabled={readOnly}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="set-start">Starts At (Cairo Time)</Label>
            <Input
              id="set-start"
              type="datetime-local"
              disabled={readOnly}
              value={startsAt}
              onChange={(e) => setStartsAt(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="set-end">Ends At (Cairo Time)</Label>
            <Input
              id="set-end"
              type="datetime-local"
              disabled={readOnly}
              value={endsAt}
              onChange={(e) => setEndsAt(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="set-deadline">Registration Deadline (Cairo)</Label>
            <Input
              id="set-deadline"
              type="datetime-local"
              disabled={readOnly}
              value={registrationDeadline}
              onChange={(e) => setRegistrationDeadline(e.target.value)}
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="set-max-reg">Max Registrations</Label>
              <Input
                id="set-max-reg"
                type="number"
                min={1}
                disabled={readOnly}
                value={maxRegistrations}
                onChange={(e) => setMaxRegistrations(e.target.value)}
                placeholder="Unlimited"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="set-max-sess">Max Sessions / Person</Label>
              <Input
                id="set-max-sess"
                type="number"
                min={1}
                disabled={readOnly}
                value={maxSessionsPerAttendee}
                onChange={(e) => setMaxSessionsPerAttendee(e.target.value)}
                placeholder="Unlimited"
              />
            </div>
          </div>
        </div>

        {/* Feature Toggles */}
        <div className="grid gap-2.5 rounded-lg border border-border bg-[#f8f9fb] p-4 sm:grid-cols-2">
          {[
            { label: "Registration Open", v: isRegistrationOpen, set: setIsRegistrationOpen },
            { label: "Session Booking Open", v: isBookingOpen, set: setIsBookingOpen },
            { label: "Require National ID & Photo", v: requiresNationalId, set: setRequiresNationalId },
            { label: "Require Payment Receipt", v: requiresPayment, set: setRequiresPayment },
            { label: "Require Manual Approval", v: requiresApproval, set: setRequiresApproval },
            { label: "Enable Sessions / Workshops", v: hasSessions, set: setHasSessions },
            { label: "Enable Catering Tracking", v: hasCatering, set: setHasCatering },
          ].map((t) => (
            <label key={t.label} className="flex cursor-pointer items-center gap-2 text-xs font-medium">
              <input
                type="checkbox"
                disabled={readOnly}
                checked={t.v}
                onChange={(e) => t.set(e.target.checked)}
                className="h-4 w-4 accent-[#772583]"
              />
              <span>{t.label}</span>
            </label>
          ))}
        </div>

        {/* Branding & Fees */}
        <div className="space-y-4 border-t border-border pt-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className="font-heading text-sm font-bold text-[#002855]">
              Branding &amp; Payment Instructions
            </h4>
            <p className="text-[11px] text-muted-foreground">
              Banner: <strong>1200×400 px</strong> (safe zone 960×280) · Logo:{" "}
              <strong>800×320 px</strong> or <strong>512×512 px</strong> transparent PNG
            </p>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="set-header-url">Header Banner URL</Label>
              <div className="flex gap-2">
                <Input
                  id="set-header-url"
                  disabled={readOnly}
                  value={headerImageUrl}
                  onChange={(e) => setHeaderImageUrl(e.target.value)}
                  placeholder="https://..."
                />
                {!readOnly && (
                  <label className="inline-flex h-10 shrink-0 cursor-pointer items-center gap-1 rounded-md border border-border px-2.5 text-xs font-semibold hover:bg-muted">
                    {uploadingKind === "header" ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Upload className="h-3.5 w-3.5" />
                    )}
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      onChange={(e) => handleBrandingUpload("header", e)}
                      className="sr-only"
                    />
                  </label>
                )}
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="set-logo-url">Event Logo URL</Label>
              <div className="flex gap-2">
                <Input
                  id="set-logo-url"
                  disabled={readOnly}
                  value={logoUrl}
                  onChange={(e) => setLogoUrl(e.target.value)}
                  placeholder="https://..."
                />
                {!readOnly && (
                  <label className="inline-flex h-10 shrink-0 cursor-pointer items-center gap-1 rounded-md border border-border px-2.5 text-xs font-semibold hover:bg-muted">
                    {uploadingKind === "logo" ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Upload className="h-3.5 w-3.5" />
                    )}
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      onChange={(e) => handleBrandingUpload("logo", e)}
                      className="sr-only"
                    />
                  </label>
                )}
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="set-website">Event Website URL (embs.ieeecusb.org)</Label>
              <Input
                id="set-website"
                disabled={readOnly}
                value={websiteUrl}
                onChange={(e) => setWebsiteUrl(e.target.value)}
                placeholder="https://embs.ieeecusb.org/events/cubes"
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="set-accent">Accent Hex Color</Label>
              <Input
                id="set-accent"
                disabled={readOnly}
                value={accentColor}
                onChange={(e) => setAccentColor(e.target.value)}
                placeholder="#ffc627"
              />
            </div>
          </div>

          {requiresPayment && (
            <div className="grid gap-3 rounded-lg border border-[#772583]/20 bg-[#f5edf7]/50 p-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="set-fee-amt">Fee Amount</Label>
                <Input
                  id="set-fee-amt"
                  type="number"
                  min={0}
                  disabled={readOnly}
                  value={feeAmount}
                  onChange={(e) => setFeeAmount(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="set-fee-cur">Currency</Label>
                <Input
                  id="set-fee-cur"
                  disabled={readOnly}
                  value={feeCurrency}
                  onChange={(e) => setFeeCurrency(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="set-vfc">Vodafone Cash</Label>
                <Input
                  id="set-vfc"
                  disabled={readOnly}
                  value={vodafoneCash}
                  onChange={(e) => setVodafoneCash(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="set-insta">InstaPay</Label>
                <Input
                  id="set-insta"
                  disabled={readOnly}
                  value={instaPay}
                  onChange={(e) => setInstaPay(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="set-telda">Telda</Label>
                <Input
                  id="set-telda"
                  disabled={readOnly}
                  value={telda}
                  onChange={(e) => setTelda(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="set-fee-inst">Extra Payment Instructions</Label>
                <Input
                  id="set-fee-inst"
                  disabled={readOnly}
                  value={feeInstructions}
                  onChange={(e) => setFeeInstructions(e.target.value)}
                />
              </div>
            </div>
          )}
        </div>

        {/* Custom Fields Builder */}
        <div className="space-y-3 border-t border-border pt-4">
          <div className="flex items-center justify-between">
            <h4 className="font-heading text-sm font-bold text-[#002855]">
              Custom Registration Fields ({customFields.length})
            </h4>
            {!readOnly && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() =>
                  setCustomFields((prev) => [
                    ...prev,
                    {
                      key: `field_${prev.length + 1}`,
                      label: "New Field",
                      type: "text",
                      required: false,
                    },
                  ])
                }
                className="gap-1 text-xs"
              >
                <Plus className="h-3.5 w-3.5" />
                Add Field
              </Button>
            )}
          </div>

          {customFields.map((cf, idx) => (
            <div
              key={idx}
              className="grid gap-2.5 rounded-lg border border-border bg-[#f8f9fb] p-3 text-xs sm:grid-cols-6"
            >
              <Input
                disabled={readOnly}
                value={cf.key}
                onChange={(e) => {
                  const v = e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, "");
                  setCustomFields((prev) =>
                    prev.map((item, i) => (i === idx ? { ...item, key: v } : item))
                  );
                }}
                placeholder="key_name"
                className="h-9"
              />
              <Input
                disabled={readOnly}
                value={cf.label}
                onChange={(e) =>
                  setCustomFields((prev) =>
                    prev.map((item, i) =>
                      i === idx ? { ...item, label: e.target.value } : item
                    )
                  )
                }
                placeholder="Field Label"
                className="h-9 sm:col-span-2"
              />
              <select
                disabled={readOnly}
                value={cf.type}
                onChange={(e) =>
                  setCustomFields((prev) =>
                    prev.map((item, i) =>
                      i === idx
                        ? { ...item, type: e.target.value as CustomFieldType }
                        : item
                    )
                  )
                }
                className="h-9 rounded-md border border-input bg-white px-2 text-xs"
              >
                <option value="text">Text</option>
                <option value="textarea">Textarea</option>
                <option value="select">Select</option>
                <option value="checkbox">Checkbox</option>
                <option value="image">Image Upload</option>
                <option value="pdf">PDF Upload</option>
              </select>
              <select
                disabled={readOnly}
                value={cf.validator ?? ""}
                onChange={(e) =>
                  setCustomFields((prev) =>
                    prev.map((item, i) =>
                      i === idx
                        ? {
                            ...item,
                            validator: (e.target.value || undefined) as
                              | CustomFieldValidator
                              | undefined,
                          }
                        : item
                    )
                  )
                }
                className="h-9 rounded-md border border-input bg-white px-2 text-xs"
              >
                <option value="">No validator</option>
                <option value="url">URL</option>
                <option value="email">Email</option>
                <option value="eg_phone">EG Phone</option>
                <option value="eg_national_id">EG National ID</option>
                <option value="numeric">Numeric</option>
                <option value="regex">Regex</option>
              </select>
              <div className="flex items-center justify-between gap-2">
                <label className="flex items-center gap-1">
                  <input
                    type="checkbox"
                    disabled={readOnly}
                    checked={Boolean(cf.required)}
                    onChange={(e) =>
                      setCustomFields((prev) =>
                        prev.map((item, i) =>
                          i === idx ? { ...item, required: e.target.checked } : item
                        )
                      )
                    }
                  />
                  Req
                </label>
                <label className="flex items-center gap-1">
                  <input
                    type="checkbox"
                    disabled={readOnly}
                    checked={Boolean(cf.requiresReview)}
                    onChange={(e) =>
                      setCustomFields((prev) =>
                        prev.map((item, i) =>
                          i === idx
                            ? { ...item, requiresReview: e.target.checked }
                            : item
                        )
                      )
                    }
                  />
                  Rev
                </label>
                {!readOnly && (
                  <button
                    type="button"
                    onClick={() =>
                      setCustomFields((prev) => prev.filter((_, i) => i !== idx))
                    }
                    className="text-[#ba0c2f] hover:opacity-75"
                    aria-label="Remove custom field"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                )}
              </div>

              {cf.type === "select" && (
                <div className="sm:col-span-6">
                  <Input
                    disabled={readOnly}
                    value={(cf.options ?? []).join(", ")}
                    onChange={(e) =>
                      setCustomFields((prev) =>
                        prev.map((item, i) =>
                          i === idx
                            ? {
                                ...item,
                                options: e.target.value
                                  .split(",")
                                  .map((s) => s.trim())
                                  .filter(Boolean),
                              }
                            : item
                        )
                      )
                    }
                    placeholder="Comma-separated options: Option A, Option B, Option C"
                    className="h-8 text-xs"
                  />
                </div>
              )}
            </div>
          ))}
        </div>

        {!readOnly && (
          <div className="flex justify-end border-t border-border pt-4">
            <Button
              type="submit"
              disabled={saving}
              className="gap-1.5 bg-[#772583] text-white hover:bg-[#5a1b63]"
            >
              {saving ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Save className="h-4 w-4" />
              )}
              Save Campaign Settings
            </Button>
          </div>
        )}
      </form>

      {/* Sessions Management CRUD */}
      <div className="space-y-4 rounded-xl border border-border bg-white p-5 sm:p-6">
        <div>
          <h3 className="font-heading text-base font-bold text-[#002855]">
            Campaign Sessions &amp; Direct Booking Links
          </h3>
          <p className="text-xs text-muted-foreground">
            Set <code>Slot Duration = 0</code> for plain-capacity sessions, or{" "}
            <code>&gt; 0</code> (e.g. <code>15</code>) for time-slot grid sessions.
            Copy each session&apos;s direct booking URL to paste into Sanity CMS on{" "}
            <code>embs.ieeecusb.org</code>.
          </p>
        </div>

        <div className="divide-y divide-border rounded-lg border border-border">
          {sessions.length === 0 ? (
            <p className="p-4 text-center text-xs text-muted-foreground">
              No sessions created yet.
            </p>
          ) : (
            sessions.map((s) => {
              const directUrl = `${portalOrigin}/e/${encodeURIComponent(campaign.slug)}/sessions/${encodeURIComponent(s.id)}`;
              return (
                <div
                  key={s.id}
                  className="flex flex-col gap-2 p-3.5 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded bg-[#f5edf7] px-2 py-0.5 text-[11px] font-semibold text-[#5a1b63]">
                        {s.category}
                      </span>
                      <p className="font-semibold text-[#002855]">{s.name}</p>
                      {!s.isShown && (
                        <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600">
                          Hidden
                        </span>
                      )}
                    </div>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      {formatDisplayDateTime(s.date)} · {s.durationMinutes} min ·{" "}
                      {s.bookedCount}/{s.bookingLimit} booked
                      {s.slotDurationMinutes > 0
                        ? ` · ${s.slotDurationMinutes}m slots × ${s.parallelCapacity}`
                        : ""}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => copyUrl(s.id, directUrl)}
                      className="h-8 gap-1 text-xs"
                    >
                      {copiedId === s.id ? (
                        <Check className="h-3.5 w-3.5 text-[#1e6b0a]" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                      Copy Link
                    </Button>
                    {!readOnly && (
                      <>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={async () => {
                            await updateCampaignSessionAction(
                              campaign.slug,
                              s.id,
                              { isShown: !s.isShown }
                            );
                            router.refresh();
                          }}
                          className="h-8 text-xs"
                        >
                          {s.isShown ? "Hide" : "Show"}
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={async () => {
                            if (
                              window.confirm(
                                `Delete "${s.name}" and its ${s.bookedCount} booking(s)?`
                              )
                            ) {
                              await deleteCampaignSessionAction(
                                campaign.slug,
                                s.id
                              );
                              router.refresh();
                            }
                          }}
                          className="h-8 border-[#ba0c2f]/40 px-2 text-xs text-[#ba0c2f]"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>

        {!readOnly && (
          <form
            onSubmit={handleAddSession}
            className="grid gap-3 rounded-lg border border-border bg-[#f8f9fb] p-4 sm:grid-cols-3"
          >
            <div className="space-y-1 sm:col-span-2">
              <Label htmlFor="ns-name">Session Name *</Label>
              <Input
                id="ns-name"
                required
                value={sessName}
                onChange={(e) => setSessName(e.target.value)}
                placeholder="e.g. Medical Imaging Workshop or CV Review"
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="ns-cat">Category *</Label>
              <Input
                id="ns-cat"
                required
                value={sessCategory}
                onChange={(e) => setSessCategory(e.target.value)}
                placeholder="Workshop / Career / Talk"
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="ns-date">Date &amp; Time (Cairo) *</Label>
              <Input
                id="ns-date"
                type="datetime-local"
                required
                value={sessDate}
                onChange={(e) => setSessDate(e.target.value)}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="ns-dur">Duration (min)</Label>
              <Input
                id="ns-dur"
                type="number"
                min={0}
                value={sessDuration}
                onChange={(e) => setSessDuration(e.target.value)}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="ns-limit">Seat Limit (plain mode)</Label>
              <Input
                id="ns-limit"
                type="number"
                min={0}
                value={sessLimit}
                onChange={(e) => setSessLimit(e.target.value)}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="ns-slot">Slot Duration min (0 = plain)</Label>
              <Input
                id="ns-slot"
                type="number"
                min={0}
                value={sessSlotDuration}
                onChange={(e) => setSessSlotDuration(e.target.value)}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="ns-par">Parallel Capacity / Slot</Label>
              <Input
                id="ns-par"
                type="number"
                min={1}
                value={sessParallel}
                onChange={(e) => setSessParallel(e.target.value)}
              />
            </div>
            <div className="space-y-1 sm:col-span-3">
              <Label htmlFor="ns-desc">Description</Label>
              <Input
                id="ns-desc"
                value={sessDesc}
                onChange={(e) => setSessDesc(e.target.value)}
                placeholder="Optional short description"
              />
            </div>
            <div className="flex justify-end sm:col-span-3">
              <Button
                type="submit"
                size="sm"
                disabled={addingSession}
                className="gap-1.5 bg-[#772583] text-white hover:bg-[#5a1b63]"
              >
                {addingSession ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Plus className="h-4 w-4" />
                )}
                Add Session
              </Button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
