"use client";

import { useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  Check,
  ChevronDown,
  Clock,
  Copy,
  Download,
  ImageIcon,
  Loader2,
  Palette,
  Pencil,
  Plus,
  RotateCcw,
  Save,
  Trash2,
  Upload,
  User,
  Users,
  X,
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
import { compressImageLosslessly } from "@/lib/client-image-compression";
import { buildSessionSlots } from "@/lib/events-slots";
import { MAX_SINGLE_FILE_BYTES } from "@/lib/events-validation";
import {
  formatCairoDateTimeLocal,
  formatDisplayDateTime,
  parseTaskDueAt,
} from "@/lib/format";
import { cn } from "@/lib/utils";
import type {
  AdminCampaignViewData,
  AdminPermissionsFlags,
  AdminSessionRow,
} from "./types";

const IEEE_BRAND_SWATCHES = [
  { name: "CUBES Gold", hex: "#ffc627" },
  { name: "EMBS Purple", hex: "#772583" },
  { name: "IEEE Blue", hex: "#00629b" },
  { name: "IEEE Navy", hex: "#002855" },
  { name: "EMBS Teal", hex: "#009ca6" },
  { name: "EMBS Cyan", hex: "#00a3e0" },
  { name: "EMBS Green", hex: "#78be20" },
] as const;

const SLOT_PRESET_MINUTES = [10, 15, 20, 30, 45, 60] as const;

function previewSlotSchedule(input: {
  dateLocal: string;
  durationMinutes: string;
  slotDurationMinutes: string;
  parallelCapacity: string;
}) {
  const dur = Math.max(0, Math.floor(Number(input.durationMinutes) || 0));
  const slotDur = Math.max(0, Math.floor(Number(input.slotDurationMinutes) || 0));
  const parallel = Math.max(1, Math.floor(Number(input.parallelCapacity) || 1));
  if (dur <= 0 || slotDur <= 0 || slotDur > dur) {
    return { slotCount: 0, totalCapacity: 0, labels: [] as string[] };
  }
  const baseDate =
    (input.dateLocal.trim() ? parseTaskDueAt(input.dateLocal.trim()) : null) ??
    new Date("2026-01-01T08:00:00Z"); // 10:00 AM Cairo fallback when date not picked yet
  const slots = buildSessionSlots({
    date: baseDate,
    durationMinutes: dur,
    slotDurationMinutes: slotDur,
    parallelCapacity: parallel,
    bookedSlotStarts: [],
  });
  return {
    slotCount: slots.length,
    totalCapacity: slots.length * parallel,
    labels: slots.map((s) => s.label),
  };
}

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
  const [uploadingSlots, setUploadingSlots] = useState<{
    header: boolean;
    logo: boolean;
  }>({ header: false, logo: false });
  const [slotFeedback, setSlotFeedback] = useState<{
    header: { type: "ok" | "err"; text: string } | null;
    logo: { type: "ok" | "err"; text: string } | null;
  }>({ header: null, logo: null });
  const uploadSeqRef = useRef<{ header: number; logo: number }>({
    header: 0,
    logo: 0,
  });
  const isAnyBrandingUploading = uploadingSlots.header || uploadingSlots.logo;
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{
    type: "ok" | "err";
    text: string;
  } | null>(null);

  // Campaign settings state
  const [title, setTitle] = useState(campaign.title);
  const [description, setDescription] = useState(campaign.description ?? "");
  const [locationName, setLocationName] = useState(campaign.locationName ?? "");
  const [locationUrl, setLocationUrl] = useState(campaign.locationUrl ?? "");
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
  const [requiresUniversity, setRequiresUniversity] = useState(
    campaign.requiresUniversity
  );
  const [requiresFaculty, setRequiresFaculty] = useState(
    campaign.requiresFaculty
  );
  const [requiresMajor, setRequiresMajor] = useState(campaign.requiresMajor);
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

  // Per-category booking caps (`brandingJson.categoryBookingCaps`)
  const [categoryCaps, setCategoryCaps] = useState<
    Array<{ category: string; cap: string }>
  >(() =>
    Object.entries(campaign.brandingJson.categoryBookingCaps ?? {}).map(
      ([category, cap]) => ({ category, cap: String(cap) })
    )
  );

  // Custom fields builder
  const [customFields, setCustomFields] = useState<CustomFieldDefinition[]>(
    campaign.customFieldsJson ?? []
  );

  // Edit session modal state
  const [editingSession, setEditingSession] = useState<{
    id: string;
    name: string;
    category: string;
    instructorName: string;
    date: string;
    durationMinutes: string;
    format: "plain" | "slots";
    bookingLimit: string;
    slotDurationMinutes: string;
    parallelCapacity: string;
    location: string;
    description: string;
  } | null>(null);
  const [savingEditSession, setSavingEditSession] = useState(false);

  // New session form
  const [sessName, setSessName] = useState("");
  const [sessCategory, setSessCategory] = useState("Workshop");
  const [sessInstructor, setSessInstructor] = useState("");
  const [sessDate, setSessDate] = useState("");
  const [sessDuration, setSessDuration] = useState("90");
  const [sessFormat, setSessFormat] = useState<"plain" | "slots">("plain");
  const [sessLimit, setSessLimit] = useState("30");
  const [sessSlotDuration, setSessSlotDuration] = useState("15");
  const [sessParallel, setSessParallel] = useState("1");
  const [sessLocation, setSessLocation] = useState("");
  const [sessDesc, setSessDesc] = useState("");
  const [addingSession, setAddingSession] = useState(false);

  const readOnly = !permissions.canManageSettings;

  const currentSettingsSnapshot = useMemo(
    () =>
      JSON.stringify({
        title: title.trim(),
        description:
          description.trim().length > 0
            ? description.replace(/\r\n?/g, "\n")
            : "",
        locationName: locationName.trim(),
        locationUrl: locationUrl.trim(),
        startsAt,
        endsAt,
        registrationDeadline,
        maxRegistrations,
        maxSessionsPerAttendee,
        isRegistrationOpen,
        isBookingOpen,
        requiresNationalId,
        requiresUniversity,
        requiresFaculty,
        requiresMajor,
        requiresPayment,
        requiresApproval,
        hasSessions,
        hasCatering,
        headerImageUrl: headerImageUrl.trim(),
        logoUrl: logoUrl.trim(),
        accentColor: accentColor.trim(),
        websiteUrl: websiteUrl.trim(),
        feeAmount,
        feeCurrency: feeCurrency.trim(),
        vodafoneCash: vodafoneCash.trim(),
        instaPay: instaPay.trim(),
        telda: telda.trim(),
        feeInstructions: feeInstructions.trim(),
        categoryCaps,
        customFields,
      }),
    [
      title,
      description,
      locationName,
      locationUrl,
      startsAt,
      endsAt,
      registrationDeadline,
      maxRegistrations,
      maxSessionsPerAttendee,
      isRegistrationOpen,
      isBookingOpen,
      requiresNationalId,
      requiresUniversity,
      requiresFaculty,
      requiresMajor,
      requiresPayment,
      requiresApproval,
      hasSessions,
      hasCatering,
      headerImageUrl,
      logoUrl,
      accentColor,
      websiteUrl,
      feeAmount,
      feeCurrency,
      vodafoneCash,
      instaPay,
      telda,
      feeInstructions,
      categoryCaps,
      customFields,
    ]
  );

  const [savedSnapshot, setSavedSnapshot] = useState(currentSettingsSnapshot);
  const isDirty = !readOnly && currentSettingsSnapshot !== savedSnapshot;

  useEffect(() => {
    if (!isDirty) return;
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [isDirty]);

  useEffect(() => {
    if (!editingSession) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setEditingSession(null);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [editingSession]);

  function handleDiscardSettings() {
    setTitle(campaign.title);
    setDescription(campaign.description ?? "");
    setLocationName(campaign.locationName ?? "");
    setLocationUrl(campaign.locationUrl ?? "");
    setStartsAt(campaign.startsAt ? formatCairoDateTimeLocal(campaign.startsAt) : "");
    setEndsAt(campaign.endsAt ? formatCairoDateTimeLocal(campaign.endsAt) : "");
    setRegistrationDeadline(
      campaign.registrationDeadline
        ? formatCairoDateTimeLocal(campaign.registrationDeadline)
        : ""
    );
    setMaxRegistrations(
      campaign.maxRegistrations ? String(campaign.maxRegistrations) : ""
    );
    setMaxSessionsPerAttendee(
      campaign.maxSessionsPerAttendee ? String(campaign.maxSessionsPerAttendee) : ""
    );
    setIsRegistrationOpen(campaign.isRegistrationOpen);
    setIsBookingOpen(campaign.isBookingOpen);
    setRequiresNationalId(campaign.requiresNationalId);
    setRequiresUniversity(campaign.requiresUniversity);
    setRequiresFaculty(campaign.requiresFaculty);
    setRequiresMajor(campaign.requiresMajor);
    setRequiresPayment(campaign.requiresPayment);
    setRequiresApproval(campaign.requiresApproval);
    setHasSessions(campaign.hasSessions);
    setHasCatering(campaign.hasCatering);
    setHeaderImageUrl(campaign.brandingJson.headerImageUrl ?? "");
    setLogoUrl(campaign.brandingJson.logoUrl ?? "");
    setAccentColor(campaign.brandingJson.accentColor ?? "#ffc627");
    setWebsiteUrl(campaign.brandingJson.websiteUrl ?? "");
    setFeeAmount(
      campaign.brandingJson.fees?.amount !== undefined
        ? String(campaign.brandingJson.fees.amount)
        : ""
    );
    setFeeCurrency(campaign.brandingJson.fees?.currency ?? "EGP");
    setVodafoneCash(campaign.brandingJson.fees?.vodafoneCash ?? "");
    setInstaPay(campaign.brandingJson.fees?.instaPay ?? "");
    setTelda(campaign.brandingJson.fees?.telda ?? "");
    setFeeInstructions(campaign.brandingJson.fees?.instructions ?? "");
    setCategoryCaps(
      Object.entries(campaign.brandingJson.categoryBookingCaps ?? {}).map(
        ([category, cap]) => ({ category, cap: String(cap) })
      )
    );
    setCustomFields(campaign.customFieldsJson ?? []);
    setFeedback(null);
  }

  function toCairoIso(localDt: string): string | null {
    if (!localDt.trim()) return null;
    const d = parseTaskDueAt(localDt.trim());
    return d ? d.toISOString() : null;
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
    const pickedFile = e.target.files?.[0];
    e.target.value = "";
    if (!pickedFile) return;

    const seq = ++uploadSeqRef.current[kind];
    setUploadingSlots((prev) => ({ ...prev, [kind]: true }));
    setSlotFeedback((prev) => ({ ...prev, [kind]: null }));
    try {
      const optimized = await compressImageLosslessly(pickedFile);
      if (uploadSeqRef.current[kind] !== seq) return;

      const fileToUpload = optimized.file;
      if (fileToUpload.size > MAX_SINGLE_FILE_BYTES) {
        setSlotFeedback((prev) => ({
          ...prev,
          [kind]: {
            type: "err",
            text: "Image exceeds the 2 MB limit even after lossless optimization.",
          },
        }));
        return;
      }

      const fd = new FormData();
      fd.set("file", fileToUpload);
      fd.set("kind", kind);
      const res = await fetch(
        `/api/events-admin/${encodeURIComponent(campaign.slug)}/branding/upload`,
        { method: "POST", body: fd }
      );
      if (uploadSeqRef.current[kind] !== seq) return;

      const rawText = await res.text();
      let data: { ok?: boolean; url?: string; error?: string } = {};
      try {
        data = rawText ? (JSON.parse(rawText) as typeof data) : {};
      } catch {
        data = {};
      }

      if (!res.ok || !data.ok || !data.url) {
        const errMsg =
          data.error ||
          (res.status === 413
            ? "Image exceeds the 2 MB server upload limit."
            : `Upload failed (HTTP ${res.status}).`);
        setSlotFeedback((prev) => ({
          ...prev,
          [kind]: { type: "err", text: errMsg },
        }));
        return;
      }
      if (kind === "header") setHeaderImageUrl(data.url);
      else setLogoUrl(data.url);

      const savedNote =
        optimized.savedBytes > 0
          ? ` (losslessly saved ${Math.max(1, Math.round(optimized.savedBytes / 1024))} KB)`
          : "";
      setSlotFeedback((prev) => ({
        ...prev,
        [kind]: {
          type: "ok",
          text: `Uploaded ${kind} image${savedNote}. Click "Save Campaign Settings" to apply.`,
        },
      }));
    } catch {
      if (uploadSeqRef.current[kind] !== seq) return;
      setSlotFeedback((prev) => ({
        ...prev,
        [kind]: { type: "err", text: "Network error uploading image." },
      }));
    } finally {
      if (uploadSeqRef.current[kind] === seq) {
        setUploadingSlots((prev) => ({ ...prev, [kind]: false }));
      }
    }
  }

  async function handleSaveSettings(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setFeedback(null);

    const categoryBookingCaps: Record<string, number> = {};
    for (const row of categoryCaps) {
      const cat = row.category.trim();
      const num = Math.floor(Number(row.cap));
      if (cat && Number.isFinite(num) && num > 0) {
        categoryBookingCaps[cat] = num;
      }
    }

    const brandingJson: CampaignBrandingConfig = {
      ...(headerImageUrl.trim() ? { headerImageUrl: headerImageUrl.trim() } : {}),
      ...(logoUrl.trim() ? { logoUrl: logoUrl.trim() } : {}),
      ...(accentColor.trim() ? { accentColor: accentColor.trim() } : {}),
      ...(websiteUrl.trim() ? { websiteUrl: websiteUrl.trim() } : {}),
      ...(Object.keys(categoryBookingCaps).length > 0
        ? { categoryBookingCaps }
        : {}),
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
        description:
          description.trim().length > 0
            ? description.replace(/\r\n?/g, "\n")
            : null,
        locationName: locationName.trim() || null,
        locationUrl: locationUrl.trim() || null,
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
        requiresUniversity,
        requiresFaculty,
        requiresMajor,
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
      setSavedSnapshot(currentSettingsSnapshot);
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
      const isSlots = sessFormat === "slots";
      const slotDur = isSlots ? Math.max(5, Number(sessSlotDuration) || 15) : 0;
      const parallel = isSlots ? Math.max(1, Number(sessParallel) || 1) : 1;
      const preview = isSlots
        ? previewSlotSchedule({
            dateLocal: sessDate,
            durationMinutes: sessDuration,
            slotDurationMinutes: String(slotDur),
            parallelCapacity: String(parallel),
          })
        : null;
      const res = await createCampaignSessionAction(campaign.slug, {
        name: sessName.trim(),
        category: sessCategory.trim() || "Workshop",
        instructorName: sessInstructor.trim() || null,
        date: toCairoIso(sessDate) || new Date().toISOString(),
        durationMinutes: Number(sessDuration) || 0,
        bookingLimit: isSlots
          ? preview?.totalCapacity ?? 0
          : Number(sessLimit) || 0,
        slotDurationMinutes: slotDur,
        parallelCapacity: parallel,
        location: sessLocation.trim() || null,
        description: sessDesc.trim() || null,
      });
      if (!res.ok) {
        setFeedback({ type: "err", text: res.error || "Failed to add session." });
        return;
      }
      setSessName("");
      setSessInstructor("");
      setSessLocation("");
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

      {/* Lifecycle Bar */}
      <div className="flex flex-col gap-3 rounded-xl border border-border bg-white p-5 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-1">
          <h3 className="font-heading text-sm font-bold text-[#002855]">
            Campaign Lifecycle
          </h3>
          <p className="text-xs text-muted-foreground">
            Current status: <strong className="uppercase">{campaign.status}</strong>{" "}
            &middot; Copy public links for{" "}
            <code className="text-[11px]">embs.ieeecusb.org</code> anytime.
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
        id="campaign-settings-form"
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
              rows={4}
              disabled={readOnly}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
            />
            <p className="text-[11px] text-muted-foreground">
              Supports Markdown (<code>**bold**</code>, <code>*italic*</code>, headings, lists, links). Line breaks and spacing are preserved.
            </p>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="set-loc-name">Venue / Location Name</Label>
            <Input
              id="set-loc-name"
              disabled={readOnly}
              value={locationName}
              onChange={(e) => setLocationName(e.target.value)}
              placeholder="e.g. Faculty of Engineering, Cairo University"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="set-loc-url">Google Maps URL (optional)</Label>
            <Input
              id="set-loc-url"
              type="url"
              disabled={readOnly}
              value={locationUrl}
              onChange={(e) => setLocationUrl(e.target.value)}
              placeholder="https://maps.google.com/..."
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
            { label: "Show University Field", v: requiresUniversity, set: setRequiresUniversity },
            { label: "Show Faculty Field", v: requiresFaculty, set: setRequiresFaculty },
            { label: "Show Major / Department Field", v: requiresMajor, set: setRequiresMajor },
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

        {/* Visual Branding & Fees */}
        <div className="space-y-4 border-t border-border pt-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className="font-heading text-sm font-bold text-[#002855]">
              Visual Branding &amp; Payment Info
            </h4>
            <details className="group text-xs">
              <summary className="inline-flex cursor-pointer list-none items-center gap-1 rounded-md border border-border bg-[#f8f9fb] px-2.5 py-1 text-[11px] font-semibold text-[#5a1b63] hover:bg-[#f5edf7]">
                <Download className="h-3 w-3" aria-hidden="true" />
                <span>Design Committee Templates &amp; Dimensions</span>
                <ChevronDown className="h-3 w-3 transition-transform group-open:rotate-180" aria-hidden="true" />
              </summary>
              <div className="mt-2 space-y-2 rounded-lg border border-border bg-[#f8f9fb] p-3 text-[11px]">
                <p className="text-muted-foreground">
                  Banner: <strong>1200&times;400 px</strong> (safe zone 960&times;280) &middot; Logo:{" "}
                  <strong>800&times;320 px</strong> or <strong>512&times;512 px</strong> transparent PNG
                </p>
                <div className="flex flex-wrap gap-1.5">
                  <a
                    href="/design-templates/campaign-header-banner-template-1200x400.png"
                    download
                    className="inline-flex items-center gap-1 rounded border border-border bg-white px-2 py-0.5 font-medium text-[#00629b] hover:bg-[#ebf3f8]"
                  >
                    <Download className="h-3 w-3" /> Banner PNG (1200&times;400)
                  </a>
                  <a
                    href="/design-templates/campaign-logo-horizontal-template-800x320.png"
                    download
                    className="inline-flex items-center gap-1 rounded border border-border bg-white px-2 py-0.5 font-medium text-[#00629b] hover:bg-[#ebf3f8]"
                  >
                    <Download className="h-3 w-3" /> Logo Horiz PNG (800&times;320)
                  </a>
                  <a
                    href="/design-templates/campaign-logo-square-template-512x512.png"
                    download
                    className="inline-flex items-center gap-1 rounded border border-border bg-white px-2 py-0.5 font-medium text-[#00629b] hover:bg-[#ebf3f8]"
                  >
                    <Download className="h-3 w-3" /> Logo Square PNG (512&times;512)
                  </a>
                </div>
              </div>
            </details>
          </div>

          {/* Visual Banner & Logo Upload Cards */}
          <div className="grid gap-4 lg:grid-cols-2">
            {/* Header Banner Visual Card */}
            <div className="flex min-w-0 flex-col justify-between gap-3 rounded-xl border border-border bg-[#f8f9fb] p-3.5">
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-[#002855]">
                    Header Banner (3:1)
                  </span>
                  <span className="text-[11px] text-muted-foreground">
                    1200&times;400 px
                  </span>
                </div>

                {headerImageUrl.trim() ? (
                  <div className="relative aspect-[3/1] w-full overflow-hidden rounded-lg border border-border bg-[#772583]">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={headerImageUrl}
                      alt="Campaign header banner preview"
                      className="h-full w-full object-cover"
                    />
                  </div>
                ) : (
                  <div className="flex aspect-[3/1] w-full flex-col items-center justify-center rounded-lg border border-dashed border-[#772583]/40 bg-[#772583] px-4 text-center text-white">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-white/75">
                      Default EMBS Header Preview
                    </p>
                    <p className="mt-0.5 truncate max-w-full font-heading text-sm font-bold">
                      {title || "Event Title"}
                    </p>
                  </div>
                )}
              </div>

              <div className="space-y-2">
                {!readOnly && (
                  <div className="flex flex-wrap items-center gap-2">
                    <label
                      aria-label="Upload header banner image"
                      className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md bg-[#772583] px-3 text-xs font-semibold text-white transition-colors hover:bg-[#5a1b63]"
                    >
                      {uploadingSlots.header ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Upload className="h-3.5 w-3.5" />
                      )}
                      <span>
                        {uploadingSlots.header
                          ? "Uploading..."
                          : headerImageUrl
                            ? "Replace Banner"
                            : "Upload Banner"}
                      </span>
                      <input
                        type="file"
                        accept="image/jpeg,image/png,image/webp"
                        onChange={(e) => handleBrandingUpload("header", e)}
                        className="sr-only"
                      />
                    </label>
                    {headerImageUrl && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => setHeaderImageUrl("")}
                        className="h-8 gap-1 border-[#ba0c2f]/35 text-xs text-[#ba0c2f] hover:bg-[#ba0c2f]/10"
                      >
                        <X className="h-3.5 w-3.5" />
                        Remove
                      </Button>
                    )}
                  </div>
                )}
                {slotFeedback.header && (
                  <p
                    role="status"
                    className={cn(
                      "text-[11px] font-medium",
                      slotFeedback.header.type === "ok"
                        ? "text-[#1e6b0a]"
                        : "text-[#ba0c2f]"
                    )}
                  >
                    {slotFeedback.header.text}
                  </p>
                )}

                <details className="text-[11px] text-muted-foreground">
                  <summary className="cursor-pointer font-medium hover:text-[#002855]">
                    Or paste banner URL directly
                  </summary>
                  <div className="mt-1.5">
                    <Label htmlFor="set-header-url" className="sr-only">
                      Header Banner URL
                    </Label>
                    <Input
                      id="set-header-url"
                      disabled={readOnly}
                      value={headerImageUrl}
                      onChange={(e) => setHeaderImageUrl(e.target.value)}
                      placeholder="https://res.cloudinary.com/..."
                      className="h-8 bg-white text-xs"
                    />
                  </div>
                </details>
              </div>
            </div>

            {/* Event Logo Visual Card */}
            <div className="flex min-w-0 flex-col justify-between gap-3 rounded-xl border border-border bg-[#f8f9fb] p-3.5">
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-[#002855]">
                    Event Logo (Optional)
                  </span>
                  <span className="text-[11px] text-muted-foreground">
                    PNG / WEBP
                  </span>
                </div>

                <div className="flex aspect-[3/1] w-full items-center justify-center rounded-lg border border-dashed border-border bg-white p-3">
                  {logoUrl.trim() ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={logoUrl}
                      alt="Campaign logo preview"
                      className="max-h-full max-w-full object-contain"
                    />
                  ) : (
                    <div className="flex flex-col items-center gap-1 text-muted-foreground">
                      <ImageIcon className="h-6 w-6 opacity-50" aria-hidden="true" />
                      <span className="text-[11px]">No event logo uploaded</span>
                    </div>
                  )}
                </div>
              </div>

              <div className="space-y-2">
                {!readOnly && (
                  <div className="flex flex-wrap items-center gap-2">
                    <label
                      aria-label="Upload event logo image"
                      className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md bg-[#772583] px-3 text-xs font-semibold text-white transition-colors hover:bg-[#5a1b63]"
                    >
                      {uploadingSlots.logo ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Upload className="h-3.5 w-3.5" />
                      )}
                      <span>
                        {uploadingSlots.logo
                          ? "Uploading..."
                          : logoUrl
                            ? "Replace Logo"
                            : "Upload Logo"}
                      </span>
                      <input
                        type="file"
                        accept="image/jpeg,image/png,image/webp"
                        onChange={(e) => handleBrandingUpload("logo", e)}
                        className="sr-only"
                      />
                    </label>
                    {logoUrl && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => setLogoUrl("")}
                        className="h-8 gap-1 border-[#ba0c2f]/35 text-xs text-[#ba0c2f] hover:bg-[#ba0c2f]/10"
                      >
                        <X className="h-3.5 w-3.5" />
                        Remove
                      </Button>
                    )}
                  </div>
                )}
                {slotFeedback.logo && (
                  <p
                    role="status"
                    className={cn(
                      "text-[11px] font-medium",
                      slotFeedback.logo.type === "ok"
                        ? "text-[#1e6b0a]"
                        : "text-[#ba0c2f]"
                    )}
                  >
                    {slotFeedback.logo.text}
                  </p>
                )}

                <details className="text-[11px] text-muted-foreground">
                  <summary className="cursor-pointer font-medium hover:text-[#002855]">
                    Or paste logo URL directly
                  </summary>
                  <div className="mt-1.5">
                    <Label htmlFor="set-logo-url" className="sr-only">
                      Event Logo URL
                    </Label>
                    <Input
                      id="set-logo-url"
                      disabled={readOnly}
                      value={logoUrl}
                      onChange={(e) => setLogoUrl(e.target.value)}
                      placeholder="https://res.cloudinary.com/..."
                      className="h-8 bg-white text-xs"
                    />
                  </div>
                </details>
              </div>
            </div>
          </div>

          {/* Visual Accent Color Picker (IEEE Brand Defaults) + Website URL */}
          <div className="grid gap-4 lg:grid-cols-2">
            <div className="min-w-0 space-y-2.5 rounded-xl border border-border bg-[#f8f9fb] p-3.5">
              <div className="flex items-center justify-between gap-2">
                <Label
                  htmlFor="set-accent"
                  className="flex items-center gap-1.5 text-xs font-bold text-[#002855]"
                >
                  <Palette className="h-3.5 w-3.5 text-[#772583]" aria-hidden="true" />
                  <span>Accent Color (IEEE Brand Presets)</span>
                </Label>
                <span className="font-mono text-[11px] font-semibold uppercase text-muted-foreground">
                  {accentColor || "#ffc627"}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {IEEE_BRAND_SWATCHES.map((swatch) => {
                  const active =
                    accentColor.trim().toLowerCase() === swatch.hex.toLowerCase();
                  const isLight = swatch.hex === "#ffc627";
                  return (
                    <button
                      key={swatch.hex}
                      type="button"
                      disabled={readOnly}
                      onClick={() => setAccentColor(swatch.hex)}
                      title={`${swatch.name} (${swatch.hex})`}
                      aria-label={`Select ${swatch.name} (${swatch.hex})`}
                      aria-pressed={active}
                      className={cn(
                        "flex h-8 w-8 items-center justify-center rounded-full border-2 transition-transform hover:scale-105 disabled:opacity-50",
                        active
                          ? "border-[#002855] ring-2 ring-[#772583]/35 ring-offset-1"
                          : "border-white shadow-xs"
                      )}
                      style={{ backgroundColor: swatch.hex }}
                    >
                      {active && (
                        <Check
                          className={cn(
                            "h-4 w-4 stroke-[2.5]",
                            isLight ? "text-[#002855]" : "text-white"
                          )}
                          aria-hidden="true"
                        />
                      )}
                    </button>
                  );
                })}

                {/* Custom visual color wheel picker */}
                <label
                  title="Pick any custom accent color"
                  className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full border border-border bg-white px-2.5 text-[11px] font-semibold text-[#002855] hover:bg-muted"
                >
                  <input
                    type="color"
                    disabled={readOnly}
                    aria-label="Custom accent color picker"
                    value={
                      /^#[0-9a-fA-F]{6}$/.test(accentColor.trim())
                        ? accentColor.trim()
                        : "#ffc627"
                    }
                    onChange={(e) => setAccentColor(e.target.value)}
                    className="h-4 w-4 cursor-pointer rounded border-0 bg-transparent p-0"
                  />
                  <span>Custom</span>
                </label>

                <Input
                  id="set-accent"
                  disabled={readOnly}
                  value={accentColor}
                  onChange={(e) => setAccentColor(e.target.value)}
                  placeholder="#ffc627"
                  className="h-8 w-24 bg-white font-mono text-xs"
                />
              </div>

              {/* Live preview strip */}
              <div className="overflow-hidden rounded-md border border-border bg-white">
                <div className="bg-[#772583] px-2.5 py-1 text-[10px] font-semibold text-white">
                  Header Accent Preview
                </div>
                <div
                  className="h-1.5 w-full"
                  style={{
                    backgroundColor: /^#[0-9a-fA-F]{6}$/.test(accentColor.trim())
                      ? accentColor.trim()
                      : "#ffc627",
                  }}
                />
              </div>
            </div>

            <div className="min-w-0 space-y-2 rounded-xl border border-border bg-[#f8f9fb] p-3.5">
              <Label htmlFor="set-website" className="text-xs font-bold text-[#002855]">
                Event Website URL (embs.ieeecusb.org)
              </Label>
              <Input
                id="set-website"
                disabled={readOnly}
                value={websiteUrl}
                onChange={(e) => setWebsiteUrl(e.target.value)}
                placeholder="https://embs.ieeecusb.org/events/cubes"
                className="bg-white"
              />
              <p className="text-[11px] text-muted-foreground">
                Displays a back-link button in the public event header pointing to
                your editorial event mini-site.
              </p>
            </div>
          </div>

          <div className="space-y-2 rounded-lg border border-[#772583]/20 bg-[#f5edf7]/50 p-4">
            <div>
              <p className="text-xs font-bold text-[#5a1b63]">
                Registration Fee &amp; Payment Info (Optional)
              </p>
              <p className="text-[11px] text-muted-foreground">
                Shown on the registration page whenever a fee is set — even if payment receipt upload is turned off (e.g. pay at the door).
              </p>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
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
          </div>
        </div>

        {/* Per-Category Booking Caps */}
        <div className="space-y-2.5 border-t border-border pt-4">
          <div className="flex items-center justify-between">
            <div>
              <h4 className="font-heading text-sm font-bold text-[#002855]">
                Per-Category Booking Caps (Optional)
              </h4>
              <p className="text-[11px] text-muted-foreground">
                Limit how many sessions an attendee can book within a specific category (e.g. Career = 1).
              </p>
            </div>
            {!readOnly && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() =>
                  setCategoryCaps((prev) => [...prev, { category: "", cap: "1" }])
                }
                className="gap-1 text-xs"
              >
                <Plus className="h-3.5 w-3.5" />
                Add Cap
              </Button>
            )}
          </div>
          {categoryCaps.map((row, idx) => (
            <div key={idx} className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <Input
                disabled={readOnly}
                value={row.category}
                onChange={(e) =>
                  setCategoryCaps((prev) =>
                    prev.map((item, i) =>
                      i === idx ? { ...item, category: e.target.value } : item
                    )
                  )
                }
                placeholder="Category name (e.g. Career)"
                className="h-9 sm:flex-1"
              />
              <Input
                disabled={readOnly}
                type="number"
                min={1}
                value={row.cap}
                onChange={(e) =>
                  setCategoryCaps((prev) =>
                    prev.map((item, i) =>
                      i === idx ? { ...item, cap: e.target.value } : item
                    )
                  )
                }
                placeholder="Max per attendee"
                className="h-9 sm:w-36"
              />
              {!readOnly && (
                <button
                  type="button"
                  onClick={() =>
                    setCategoryCaps((prev) => prev.filter((_, i) => i !== idx))
                  }
                  className="self-end text-[#ba0c2f] hover:opacity-75 sm:self-center"
                  aria-label="Remove category cap"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              )}
            </div>
          ))}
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
                aria-label={`Field type for ${cf.label || cf.key}`}
                disabled={readOnly}
                value={cf.type}
                onChange={(e) => {
                  const nextType = e.target.value as CustomFieldType;
                  const allowsValidator =
                    nextType === "text" || nextType === "textarea";
                  setCustomFields((prev) =>
                    prev.map((item, i) =>
                      i === idx
                        ? {
                            ...item,
                            type: nextType,
                            ...(allowsValidator
                              ? {}
                              : { validator: undefined, pattern: undefined }),
                          }
                        : item
                    )
                  );
                }}
                className="h-9 rounded-md border border-input bg-white pl-2.5 pr-8 text-xs"
              >
                <option value="text">Text</option>
                <option value="textarea">Textarea</option>
                <option value="select">Select</option>
                <option value="checkbox">Checkbox</option>
                <option value="image">Image Upload</option>
                <option value="pdf">PDF Upload</option>
              </select>
              {cf.type === "text" || cf.type === "textarea" ? (
                <select
                  aria-label={`Validator for ${cf.label || cf.key}`}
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
                  className="h-9 rounded-md border border-input bg-white pl-2.5 pr-8 text-xs"
                >
                  <option value="">No validator</option>
                  <option value="url">URL</option>
                  <option value="email">Email</option>
                  <option value="eg_phone">EG Phone</option>
                  <option value="eg_national_id">EG National ID</option>
                  <option value="numeric">Numeric</option>
                  <option value="regex">Regex</option>
                </select>
              ) : (
                <span className="flex h-9 items-center rounded-md border border-dashed border-border bg-white/60 px-2.5 text-[11px] text-muted-foreground">
                  {cf.type === "image"
                    ? "JPG/PNG/WEBP"
                    : cf.type === "pdf"
                      ? "PDF file"
                      : cf.type === "select"
                        ? "Dropdown"
                        : "Boolean"}
                </span>
              )}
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

              {cf.validator === "regex" && (
                <div className="sm:col-span-6">
                  <Input
                    disabled={readOnly}
                    value={cf.pattern ?? ""}
                    onChange={(e) =>
                      setCustomFields((prev) =>
                        prev.map((item, i) =>
                          i === idx
                            ? { ...item, pattern: e.target.value || undefined }
                            : item
                        )
                      )
                    }
                    placeholder="Regex pattern (e.g. ^EMBS-\d{3}$)"
                    className="h-8 font-mono text-xs"
                  />
                </div>
              )}

              <div className="sm:col-span-6">
                <Input
                  disabled={readOnly}
                  value={cf.helpText ?? ""}
                  onChange={(e) =>
                    setCustomFields((prev) =>
                      prev.map((item, i) =>
                        i === idx
                          ? { ...item, helpText: e.target.value || undefined }
                          : item
                      )
                    )
                  }
                  placeholder="Optional help text shown below this field on the registration form"
                  className="h-8 text-xs"
                />
              </div>
            </div>
          ))}
        </div>

        {!readOnly && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-4">
            <span className="text-xs text-muted-foreground">
              {isDirty ? (
                <span className="inline-flex items-center gap-1.5 font-semibold text-amber-700">
                  <AlertCircle className="h-3.5 w-3.5" aria-hidden="true" />
                  You have unsaved settings changes.
                </span>
              ) : (
                "All settings are saved."
              )}
            </span>
            <div className="flex items-center gap-2">
              {isDirty && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={saving}
                  onClick={handleDiscardSettings}
                  className="gap-1.5 text-xs"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Discard
                </Button>
              )}
              <Button
                type="submit"
                disabled={saving || isAnyBrandingUploading}
                className="gap-1.5 bg-[#772583] text-white hover:bg-[#5a1b63]"
              >
                {saving || isAnyBrandingUploading ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Save className="h-4 w-4" />
                )}
                {isAnyBrandingUploading
                  ? "Waiting for Upload..."
                  : "Save Campaign Settings"}
              </Button>
            </div>
          </div>
        )}
      </form>

      {/* Sticky Floating Unsaved Changes Bar (impossible to miss while scrolling) */}
      {isDirty && (
        <div
          role="region"
          aria-label="Unsaved campaign settings"
          className="sticky bottom-3 z-30 flex flex-col gap-2.5 rounded-xl border-2 border-[#772583] bg-white px-4 py-3 shadow-lg sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="flex items-center gap-2 text-xs font-semibold text-[#002855] sm:text-sm">
            <AlertCircle
              className="h-4 w-4 shrink-0 text-[#772583]"
              aria-hidden="true"
            />
            <span>You have unsaved campaign settings changes.</span>
          </div>
          <div className="flex items-center justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={saving}
              onClick={handleDiscardSettings}
              className="h-9 gap-1.5 text-xs"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Discard
            </Button>
            <Button
              type="submit"
              form="campaign-settings-form"
              size="sm"
              disabled={saving || isAnyBrandingUploading}
              className="h-9 gap-1.5 bg-[#772583] px-4 text-xs font-bold text-white hover:bg-[#5a1b63]"
            >
              {saving || isAnyBrandingUploading ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Save className="h-3.5 w-3.5" />
              )}
              {isAnyBrandingUploading ? "Waiting for Upload..." : "Save Changes"}
            </Button>
          </div>
        </div>
      )}

      {/* Sessions Management CRUD */}
      <div className="space-y-4 rounded-xl border border-border bg-white p-5 sm:p-6">
        <div>
          <h3 className="font-heading text-base font-bold text-[#002855]">
            Campaign Sessions &amp; Direct Booking Links
          </h3>
          <p className="text-xs text-muted-foreground">
            Create fixed-capacity workshops/talks or multi-timeslot 1-on-1 shifts
            (like CV Reviews). Copy each session&apos;s direct link for{" "}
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
                      {s.slotDurationMinutes > 0 && (
                        <span className="inline-flex items-center gap-1 rounded bg-[#ebf3f8] px-1.5 py-0.5 text-[10px] font-semibold text-[#00629b]">
                          <Clock className="h-3 w-3" />
                          {s.slotDurationMinutes}m slots
                        </span>
                      )}
                      {!s.isShown && (
                        <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600">
                          Hidden
                        </span>
                      )}
                    </div>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      {s.instructorName ? (
                        <span className="inline-flex items-center gap-1 font-medium text-[#002855]">
                          <User className="h-3 w-3 text-[#772583]" aria-hidden="true" />
                          {s.instructorName}
                          <span className="text-muted-foreground">&middot;</span>{" "}
                        </span>
                      ) : null}
                      {formatDisplayDateTime(s.date)} &middot; {s.durationMinutes} min &middot;{" "}
                      {s.bookedCount}/{s.bookingLimit} booked
                      {s.slotDurationMinutes > 0
                        ? ` (${s.slots?.length ?? Math.floor(s.durationMinutes / s.slotDurationMinutes)} slots × ${s.parallelCapacity}/slot)`
                        : ""}
                      {s.location ? ` · ${s.location}` : ""}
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
                          onClick={() =>
                            setEditingSession({
                              id: s.id,
                              name: s.name,
                              category: s.category,
                              instructorName: s.instructorName ?? "",
                              date: formatCairoDateTimeLocal(s.date),
                              durationMinutes: String(s.durationMinutes),
                              format: s.slotDurationMinutes > 0 ? "slots" : "plain",
                              bookingLimit: String(s.bookingLimit),
                              slotDurationMinutes: String(
                                s.slotDurationMinutes > 0
                                  ? s.slotDurationMinutes
                                  : 15
                              ),
                              parallelCapacity: String(s.parallelCapacity),
                              location: s.location ?? "",
                              description: s.description ?? "",
                            })
                          }
                          className="h-8 gap-1 text-xs"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                          Edit
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          aria-label={`${s.isShown ? "Hide" : "Show"} session ${s.name}`}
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
                          aria-label={`Delete session ${s.name}`}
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

        {!readOnly && (() => {
          const newSlotPreview =
            sessFormat === "slots"
              ? previewSlotSchedule({
                  dateLocal: sessDate,
                  durationMinutes: sessDuration,
                  slotDurationMinutes: sessSlotDuration,
                  parallelCapacity: sessParallel,
                })
              : null;

          return (
            <form
              onSubmit={handleAddSession}
              className="space-y-4 rounded-xl border border-border bg-[#f8f9fb] p-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-bold uppercase tracking-wider text-[#002855]">
                  Add New Session
                </p>
                {/* Visual Format Toggle */}
                <div className="inline-flex rounded-lg border border-border bg-white p-0.5 text-xs">
                  <button
                    type="button"
                    onClick={() => setSessFormat("plain")}
                    className={cn(
                      "inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 font-semibold transition-colors",
                      sessFormat === "plain"
                        ? "bg-[#772583] text-white"
                        : "text-muted-foreground hover:text-[#002855]"
                    )}
                  >
                    <Users className="h-3.5 w-3.5" />
                    Single Session
                  </button>
                  <button
                    type="button"
                    onClick={() => setSessFormat("slots")}
                    className={cn(
                      "inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 font-semibold transition-colors",
                      sessFormat === "slots"
                        ? "bg-[#772583] text-white"
                        : "text-muted-foreground hover:text-[#002855]"
                    )}
                  >
                    <Clock className="h-3.5 w-3.5" />
                    Multiple Time Slots
                  </button>
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-3">
                <div className="space-y-1 sm:col-span-2">
                  <Label htmlFor="ns-name">Session Name *</Label>
                  <Input
                    id="ns-name"
                    required
                    value={sessName}
                    onChange={(e) => setSessName(e.target.value)}
                    placeholder="e.g. Medical Imaging Workshop or CV Review"
                    className="bg-white"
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
                    className="bg-white"
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="ns-instructor">Instructor / Speaker</Label>
                  <Input
                    id="ns-instructor"
                    value={sessInstructor}
                    onChange={(e) => setSessInstructor(e.target.value)}
                    placeholder="e.g. Dr. Ahmed Hassan"
                    className="bg-white"
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="ns-date">Start Date &amp; Time (Cairo) *</Label>
                  <Input
                    id="ns-date"
                    type="datetime-local"
                    required
                    value={sessDate}
                    onChange={(e) => setSessDate(e.target.value)}
                    className="bg-white"
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="ns-dur">Total Duration (min)</Label>
                  <Input
                    id="ns-dur"
                    type="number"
                    min={5}
                    value={sessDuration}
                    onChange={(e) => setSessDuration(e.target.value)}
                    className="bg-white"
                  />
                </div>

                {sessFormat === "plain" ? (
                  <div className="space-y-1">
                    <Label htmlFor="ns-limit">Seat Capacity *</Label>
                    <Input
                      id="ns-limit"
                      type="number"
                      min={1}
                      value={sessLimit}
                      onChange={(e) => setSessLimit(e.target.value)}
                      className="bg-white"
                    />
                  </div>
                ) : (
                  <>
                    <div className="space-y-1.5 sm:col-span-2">
                      <Label htmlFor="ns-slot">Each Time Slot Length (min)</Label>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {SLOT_PRESET_MINUTES.map((mins) => (
                          <button
                            key={mins}
                            type="button"
                            onClick={() => setSessSlotDuration(String(mins))}
                            className={cn(
                              "rounded-md border px-2.5 py-1 text-xs font-semibold transition-colors",
                              sessSlotDuration === String(mins)
                                ? "border-[#772583] bg-[#772583] text-white"
                                : "border-border bg-white text-[#002855] hover:bg-[#f5edf7]"
                            )}
                          >
                            {mins}m
                          </button>
                        ))}
                        <Input
                          id="ns-slot"
                          type="number"
                          min={5}
                          value={sessSlotDuration}
                          onChange={(e) => setSessSlotDuration(e.target.value)}
                          className="h-8 w-20 bg-white text-xs"
                        />
                      </div>
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="ns-par">People per Slot</Label>
                      <Input
                        id="ns-par"
                        type="number"
                        min={1}
                        value={sessParallel}
                        onChange={(e) => setSessParallel(e.target.value)}
                        className="bg-white"
                      />
                    </div>
                  </>
                )}

                <div className="space-y-1 sm:col-span-2">
                  <Label htmlFor="ns-loc">Room / Hall Location</Label>
                  <Input
                    id="ns-loc"
                    value={sessLocation}
                    onChange={(e) => setSessLocation(e.target.value)}
                    placeholder="e.g. Hall 3201 or SBME Lab 2"
                    className="bg-white"
                  />
                </div>
                <div className="space-y-1 sm:col-span-3">
                  <Label htmlFor="ns-desc">Description</Label>
                  <Input
                    id="ns-desc"
                    value={sessDesc}
                    onChange={(e) => setSessDesc(e.target.value)}
                    placeholder="Optional short description"
                    className="bg-white"
                  />
                </div>
              </div>

              {/* Live Time-Slot Schedule Preview */}
              {sessFormat === "slots" && newSlotPreview && (
                <div className="rounded-lg border border-[#772583]/25 bg-white p-3 text-xs">
                  {newSlotPreview.slotCount === 0 ? (
                    <p className="font-medium text-[#ba0c2f]">
                      Increase Total Duration or lower Slot Length so at least 1
                      time slot fits.
                    </p>
                  ) : (
                    <div className="space-y-2">
                      <p className="font-semibold text-[#5a1b63]">
                        Auto-Generated Schedule:{" "}
                        <strong>{newSlotPreview.slotCount}</strong> slots &times;{" "}
                        <strong>{Math.max(1, Number(sessParallel) || 1)}</strong>{" "}
                        / slot ={" "}
                        <strong>{newSlotPreview.totalCapacity} total seats</strong>
                        {!sessDate && (
                          <span className="font-normal text-muted-foreground">
                            {" "}
                            (sample times from 10:00 AM until you pick a start time)
                          </span>
                        )}
                      </p>
                      <div className="flex flex-wrap gap-1.5">
                        {newSlotPreview.labels.slice(0, 12).map((lbl) => (
                          <span
                            key={lbl}
                            className="rounded border border-[#772583]/25 bg-[#f5edf7] px-2 py-0.5 text-[11px] font-medium text-[#5a1b63]"
                          >
                            {lbl}
                          </span>
                        ))}
                        {newSlotPreview.labels.length > 12 && (
                          <span className="px-1 py-0.5 text-[11px] text-muted-foreground">
                            +{newSlotPreview.labels.length - 12} more
                          </span>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              )}

              <div className="flex justify-end">
                <Button
                  type="submit"
                  size="sm"
                  disabled={
                    addingSession ||
                    (sessFormat === "slots" &&
                      (newSlotPreview?.slotCount ?? 0) === 0)
                  }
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
          );
        })()}
      </div>

      {/* Edit Session Modal */}
      {editingSession && (() => {
        const editSlotPreview =
          editingSession.format === "slots"
            ? previewSlotSchedule({
                dateLocal: editingSession.date,
                durationMinutes: editingSession.durationMinutes,
                slotDurationMinutes: editingSession.slotDurationMinutes,
                parallelCapacity: editingSession.parallelCapacity,
              })
            : null;

        return (
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Edit session"
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          >
            <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-xl border border-border bg-white p-5 shadow-xl sm:p-6">
              <div className="flex items-center justify-between border-b border-border pb-3">
                <h3 className="font-heading text-base font-bold text-[#002855]">
                  Edit Session
                </h3>
                <button
                  type="button"
                  onClick={() => setEditingSession(null)}
                  className="rounded-md p-1 text-muted-foreground hover:bg-muted"
                  aria-label="Close modal"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  setSavingEditSession(true);
                  setFeedback(null);
                  try {
                    const isSlots = editingSession.format === "slots";
                    const slotDur = isSlots
                      ? Math.max(5, Number(editingSession.slotDurationMinutes) || 15)
                      : 0;
                    const parallel = isSlots
                      ? Math.max(1, Number(editingSession.parallelCapacity) || 1)
                      : 1;
                    const res = await updateCampaignSessionAction(
                      campaign.slug,
                      editingSession.id,
                      {
                        name: editingSession.name.trim(),
                        category: editingSession.category.trim() || "Workshop",
                        instructorName:
                          editingSession.instructorName.trim() || null,
                        date:
                          toCairoIso(editingSession.date) ||
                          new Date().toISOString(),
                        durationMinutes:
                          Number(editingSession.durationMinutes) || 0,
                        bookingLimit: isSlots
                          ? editSlotPreview?.totalCapacity ?? 0
                          : Number(editingSession.bookingLimit) || 0,
                        slotDurationMinutes: slotDur,
                        parallelCapacity: parallel,
                        location: editingSession.location.trim() || null,
                        description: editingSession.description.trim() || null,
                      }
                    );
                    if (!res.ok) {
                      setFeedback({
                        type: "err",
                        text: res.error || "Failed to update session.",
                      });
                      return;
                    }
                    setEditingSession(null);
                    setFeedback({ type: "ok", text: "Session updated." });
                    router.refresh();
                  } finally {
                    setSavingEditSession(false);
                  }
                }}
                className="mt-4 grid gap-3 sm:grid-cols-2"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 sm:col-span-2">
                  <span className="text-xs font-semibold text-[#002855]">
                    Session Format
                  </span>
                  <div className="inline-flex rounded-lg border border-border bg-[#f8f9fb] p-0.5 text-xs">
                    <button
                      type="button"
                      onClick={() =>
                        setEditingSession((prev) =>
                          prev ? { ...prev, format: "plain" } : null
                        )
                      }
                      className={cn(
                        "rounded-md px-2.5 py-1 font-semibold transition-colors",
                        editingSession.format === "plain"
                          ? "bg-[#772583] text-white"
                          : "text-muted-foreground hover:text-[#002855]"
                      )}
                    >
                      Single Session
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setEditingSession((prev) =>
                          prev ? { ...prev, format: "slots" } : null
                        )
                      }
                      className={cn(
                        "rounded-md px-2.5 py-1 font-semibold transition-colors",
                        editingSession.format === "slots"
                          ? "bg-[#772583] text-white"
                          : "text-muted-foreground hover:text-[#002855]"
                      )}
                    >
                      Multiple Time Slots
                    </button>
                  </div>
                </div>

                <div className="space-y-1 sm:col-span-2">
                  <Label htmlFor="es-name">Session Name *</Label>
                  <Input
                    id="es-name"
                    required
                    value={editingSession.name}
                    onChange={(e) =>
                      setEditingSession((prev) =>
                        prev ? { ...prev, name: e.target.value } : null
                      )
                    }
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="es-cat">Category *</Label>
                  <Input
                    id="es-cat"
                    required
                    value={editingSession.category}
                    onChange={(e) =>
                      setEditingSession((prev) =>
                        prev ? { ...prev, category: e.target.value } : null
                      )
                    }
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="es-instructor">Instructor / Speaker</Label>
                  <Input
                    id="es-instructor"
                    value={editingSession.instructorName}
                    onChange={(e) =>
                      setEditingSession((prev) =>
                        prev ? { ...prev, instructorName: e.target.value } : null
                      )
                    }
                    placeholder="e.g. Dr. Ahmed Hassan"
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="es-date">Start Date &amp; Time (Cairo) *</Label>
                  <Input
                    id="es-date"
                    type="datetime-local"
                    required
                    value={editingSession.date}
                    onChange={(e) =>
                      setEditingSession((prev) =>
                        prev ? { ...prev, date: e.target.value } : null
                      )
                    }
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="es-dur">Total Duration (min)</Label>
                  <Input
                    id="es-dur"
                    type="number"
                    min={5}
                    value={editingSession.durationMinutes}
                    onChange={(e) =>
                      setEditingSession((prev) =>
                        prev ? { ...prev, durationMinutes: e.target.value } : null
                      )
                    }
                  />
                </div>

                {editingSession.format === "plain" ? (
                  <div className="space-y-1 sm:col-span-2">
                    <Label htmlFor="es-limit">Seat Capacity *</Label>
                    <Input
                      id="es-limit"
                      type="number"
                      min={1}
                      value={editingSession.bookingLimit}
                      onChange={(e) =>
                        setEditingSession((prev) =>
                          prev ? { ...prev, bookingLimit: e.target.value } : null
                        )
                      }
                    />
                  </div>
                ) : (
                  <>
                    <div className="space-y-1.5 sm:col-span-2">
                      <Label htmlFor="es-slot">Each Time Slot Length (min)</Label>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {SLOT_PRESET_MINUTES.map((mins) => (
                          <button
                            key={mins}
                            type="button"
                            onClick={() =>
                              setEditingSession((prev) =>
                                prev
                                  ? { ...prev, slotDurationMinutes: String(mins) }
                                  : null
                              )
                            }
                            className={cn(
                              "rounded-md border px-2 py-1 text-xs font-semibold transition-colors",
                              editingSession.slotDurationMinutes === String(mins)
                                ? "border-[#772583] bg-[#772583] text-white"
                                : "border-border bg-white text-[#002855] hover:bg-[#f5edf7]"
                            )}
                          >
                            {mins}m
                          </button>
                        ))}
                        <Input
                          id="es-slot"
                          type="number"
                          min={5}
                          value={editingSession.slotDurationMinutes}
                          onChange={(e) =>
                            setEditingSession((prev) =>
                              prev
                                ? { ...prev, slotDurationMinutes: e.target.value }
                                : null
                            )
                          }
                          className="h-8 w-20 text-xs"
                        />
                      </div>
                    </div>
                    <div className="space-y-1 sm:col-span-2">
                      <Label htmlFor="es-par">People per Slot</Label>
                      <Input
                        id="es-par"
                        type="number"
                        min={1}
                        value={editingSession.parallelCapacity}
                        onChange={(e) =>
                          setEditingSession((prev) =>
                            prev
                              ? { ...prev, parallelCapacity: e.target.value }
                              : null
                          )
                        }
                      />
                    </div>
                    {editSlotPreview && (
                      <div className="rounded-lg border border-[#772583]/25 bg-[#f5edf7]/50 p-2.5 text-xs sm:col-span-2">
                        {editSlotPreview.slotCount === 0 ? (
                          <p className="font-medium text-[#ba0c2f]">
                            Increase Total Duration or lower Slot Length so at
                            least 1 slot fits.
                          </p>
                        ) : (
                          <div className="space-y-1.5">
                            <p className="font-semibold text-[#5a1b63]">
                              {editSlotPreview.slotCount} slots &times;{" "}
                              {Math.max(
                                1,
                                Number(editingSession.parallelCapacity) || 1
                              )}{" "}
                              / slot = {editSlotPreview.totalCapacity} total seats
                            </p>
                            <div className="flex flex-wrap gap-1">
                              {editSlotPreview.labels.slice(0, 10).map((lbl) => (
                                <span
                                  key={lbl}
                                  className="rounded bg-white px-1.5 py-0.5 text-[11px] font-medium text-[#5a1b63]"
                                >
                                  {lbl}
                                </span>
                              ))}
                              {editSlotPreview.labels.length > 10 && (
                                <span className="text-[11px] text-muted-foreground">
                                  +{editSlotPreview.labels.length - 10} more
                                </span>
                              )}
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </>
                )}

                <div className="space-y-1 sm:col-span-2">
                  <Label htmlFor="es-loc">Room / Hall Location</Label>
                  <Input
                    id="es-loc"
                    value={editingSession.location}
                    onChange={(e) =>
                      setEditingSession((prev) =>
                        prev ? { ...prev, location: e.target.value } : null
                      )
                    }
                    placeholder="e.g. Hall 3201 or SBME Lab 2"
                  />
                </div>
                <div className="space-y-1 sm:col-span-2">
                  <Label htmlFor="es-desc">Description</Label>
                  <Input
                    id="es-desc"
                    value={editingSession.description}
                    onChange={(e) =>
                      setEditingSession((prev) =>
                        prev ? { ...prev, description: e.target.value } : null
                      )
                    }
                  />
                </div>
                <div className="flex justify-end gap-2 pt-2 sm:col-span-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setEditingSession(null)}
                  >
                    Cancel
                  </Button>
                  <Button
                    type="submit"
                    size="sm"
                    disabled={
                      savingEditSession ||
                      (editingSession.format === "slots" &&
                        (editSlotPreview?.slotCount ?? 0) === 0)
                    }
                    className="bg-[#772583] text-white hover:bg-[#5a1b63]"
                  >
                    {savingEditSession ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      "Save Changes"
                    )}
                  </Button>
                </div>
              </form>
            </div>
          </div>
        );
      })()}
    </div>
  );
}
