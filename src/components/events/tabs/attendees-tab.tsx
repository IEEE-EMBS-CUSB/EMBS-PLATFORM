"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  Eye,
  Loader2,
  Mail,
  MessageCircle,
  RotateCcw,
  Search,
  Ticket,
  Trash2,
  Utensils,
  X,
} from "lucide-react";
import {
  approveRegistrationAction,
  confirmRegistrationArrivalAction,
  rejectRegistrationAction,
  resendRegistrationQrAction,
  resetRegistrationArrivalAction,
  setRegistrationCateringAction,
  verifyRegistrationFieldAction,
} from "@/app/events-admin/actions";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatDisplayDateTime } from "@/lib/format";
import { buildWhatsAppUrl, formatPhoneDisplay } from "@/lib/phone";
import { cn } from "@/lib/utils";
import type {
  AdminAttendeeRow,
  AdminCampaignViewData,
  AdminPermissionsFlags,
} from "./types";

interface AttendeesTabProps {
  campaign: AdminCampaignViewData;
  attendees: AdminAttendeeRow[];
  permissions: AdminPermissionsFlags;
}

export function AttendeesTab({
  campaign,
  attendees,
  permissions,
}: AttendeesTabProps) {
  const router = useRouter();
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<
    "all" | "pending" | "approved" | "checked_in" | "catering"
  >("all");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [copiedTicketId, setCopiedTicketId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{
    type: "ok" | "err";
    text: string;
  } | null>(null);

  const [inspecting, setInspecting] = useState<AdminAttendeeRow | null>(null);
  const [rejectTarget, setRejectTarget] = useState<AdminAttendeeRow | null>(null);
  const [rejectReason, setRejectReason] = useState("");
  const [rejectSendEmail, setRejectSendEmail] = useState(true);

  useEffect(() => {
    if (!inspecting && !rejectTarget) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        if (rejectTarget) setRejectTarget(null);
        else if (inspecting) setInspecting(null);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [inspecting, rejectTarget]);

  const reviewFields = campaign.customFieldsJson.filter((f) => f.requiresReview);

  const filtered = attendees.filter((a) => {
    if (statusFilter === "pending" && a.isApproved) return false;
    if (statusFilter === "approved" && !a.isApproved) return false;
    if (statusFilter === "checked_in" && !a.isConfirmed) return false;
    if (statusFilter === "catering" && !a.isCateringReceived) return false;

    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      a.name.toLowerCase().includes(q) ||
      a.email.toLowerCase().includes(q) ||
      a.phone.toLowerCase().includes(q) ||
      (a.nationalId ?? "").toLowerCase().includes(q) ||
      a.university.toLowerCase().includes(q)
    );
  });

  const approvedCount = attendees.filter((a) => a.isApproved).length;
  const confirmedCount = attendees.filter((a) => a.isConfirmed).length;
  const cateringCount = attendees.filter((a) => a.isCateringReceived).length;

  async function runAction(id: string, fn: () => Promise<{ ok: boolean; error?: string }>, okText: string) {
    setBusyId(id);
    setFeedback(null);
    try {
      const res = await fn();
      if (!res.ok) {
        setFeedback({ type: "err", text: res.error || "Action failed." });
        return false;
      }
      setFeedback({ type: "ok", text: okText });
      router.refresh();
      return true;
    } finally {
      setBusyId(null);
    }
  }

  async function handleApprove(att: AdminAttendeeRow) {
    const unverified = reviewFields.filter(
      (f) => !att.fieldVerifications[f.key]?.verified
    );
    if (unverified.length > 0) {
      const proceed = window.confirm(
        `The following review fields have not been verified yet: ${unverified
          .map((f) => f.label)
          .join(", ")}. Approve ${att.name} anyway?`
      );
      if (!proceed) return;
    }
    const ok = await runAction(
      att.id,
      () => approveRegistrationAction(campaign.slug, att.id),
      `Approved ${att.name} and emailed QR ticket.`
    );
    if (ok && inspecting?.id === att.id) {
      setInspecting(null);
    }
  }

  async function handleConfirmReject() {
    if (!rejectTarget) return;
    const target = rejectTarget;
    const ok = await runAction(
      target.id,
      () =>
        rejectRegistrationAction(campaign.slug, target.id, {
          reason: rejectReason.trim(),
          sendEmailNotification: rejectSendEmail,
        }),
      `Rejected and deleted registration for ${target.name}.`
    );
    if (ok) {
      setRejectTarget(null);
      setRejectReason("");
      if (inspecting?.id === target.id) setInspecting(null);
    }
  }

  return (
    <div className="space-y-4">
      {/* Live Summary Strip */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-lg border border-border bg-white p-3.5">
          <p className="text-xs text-muted-foreground">Total Registered</p>
          <p className="mt-1 font-heading text-xl font-bold text-[#002855]">
            {attendees.length}
            {campaign.maxRegistrations ? ` / ${campaign.maxRegistrations}` : ""}
          </p>
        </div>
        <div className="rounded-lg border border-border bg-white p-3.5">
          <p className="text-xs text-muted-foreground">Approved</p>
          <p className="mt-1 font-heading text-xl font-bold text-[#00629b]">
            {approvedCount}
          </p>
        </div>
        <div className="rounded-lg border border-border bg-white p-3.5">
          <p className="text-xs text-muted-foreground">Arrived / Checked In</p>
          <p className="mt-1 font-heading text-xl font-bold text-[#1e6b0a]">
            {confirmedCount}
          </p>
        </div>
        <div className="rounded-lg border border-border bg-white p-3.5">
          <p className="text-xs text-muted-foreground">Catering Collected</p>
          <p className="mt-1 font-heading text-xl font-bold text-[#772583]">
            {cateringCount}
          </p>
        </div>
      </div>

      {/* Filter & Export Toolbar */}
      <div className="flex flex-col gap-3 rounded-xl border border-border bg-white p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-1 flex-col gap-2 sm:flex-row sm:items-center">
          <div className="relative min-w-0 flex-1">
            <Search
              className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
            <Input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search name, email, phone, National ID..."
              className="pl-9"
            />
          </div>
          <select
            aria-label="Filter attendees by status"
            value={statusFilter}
            onChange={(e) =>
              setStatusFilter(e.target.value as typeof statusFilter)
            }
            className="h-10 w-full rounded-md border border-input bg-background pl-3 pr-8 text-sm sm:w-44"
          >
            <option value="all">All ({attendees.length})</option>
            <option value="pending">
              Pending ({attendees.length - approvedCount})
            </option>
            <option value="approved">Approved ({approvedCount})</option>
            <option value="checked_in">Checked In ({confirmedCount})</option>
            {campaign.hasCatering && (
              <option value="catering">Catering ({cateringCount})</option>
            )}
          </select>
        </div>

        {permissions.canExport && (
          <div className="flex flex-wrap gap-2">
            <a
              href={`/api/events-admin/${encodeURIComponent(campaign.slug)}/export?format=csv`}
              className={cn(
                buttonVariants({ variant: "outline", size: "sm" }),
                "gap-1.5 text-xs"
              )}
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              CSV
            </a>
            <a
              href={`/api/events-admin/${encodeURIComponent(campaign.slug)}/export?format=xlsx`}
              className={cn(
                buttonVariants({ variant: "outline", size: "sm" }),
                "gap-1.5 text-xs"
              )}
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              XLSX
            </a>
          </div>
        )}
      </div>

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

      {/* Attendees Table */}
      <div className="overflow-x-auto rounded-xl border border-border bg-white">
        <table className="w-full min-w-[780px] text-left text-sm">
          <thead>
            <tr className="border-b border-border bg-[#f5edf7] text-xs font-bold uppercase tracking-wider text-[#5a1b63]">
              <th className="px-3.5 py-2.5">Attendee</th>
              <th className="px-3.5 py-2.5">Academic</th>
              <th className="px-3.5 py-2.5">Uploads</th>
              <th className="px-3.5 py-2.5">Status</th>
              <th className="px-3.5 py-2.5 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {filtered.length === 0 ? (
              <tr>
                <td
                  colSpan={5}
                  className="px-4 py-8 text-center text-sm text-muted-foreground"
                >
                  No matching attendees.
                </td>
              </tr>
            ) : (
              filtered.map((att) => {
                const isBusy = busyId === att.id;
                const waUrl = buildWhatsAppUrl(att.phone);
                const unverifiedCount = reviewFields.filter(
                  (f) => !att.fieldVerifications[f.key]?.verified
                ).length;

                return (
                  <tr key={att.id} className="hover:bg-[#f8f9fb]">
                    <td className="px-3.5 py-3 align-top">
                      <div className="min-w-0">
                        {att.ticketPath ? (
                          <Link
                            href={att.ticketPath}
                            title="Open this attendee's exact ticket & session view"
                            className="font-semibold text-[#002855] hover:text-[#772583] hover:underline"
                          >
                            {att.name}
                          </Link>
                        ) : (
                          <p className="font-semibold text-[#002855]">
                            {att.name}
                          </p>
                        )}
                        <p className="text-xs text-muted-foreground">
                          {att.email}
                        </p>
                        <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                          <span>{formatPhoneDisplay(att.phone)}</span>
                          {waUrl && (
                            <a
                              href={waUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-0.5 text-[#1e6b0a] hover:underline"
                            >
                              <MessageCircle className="h-3 w-3" />
                              WA
                            </a>
                          )}
                        </div>
                        {att.nationalId && (
                          <p className="mt-0.5 font-mono text-[11px] text-muted-foreground">
                            ID: {att.nationalId}
                          </p>
                        )}
                      </div>
                    </td>

                    <td className="px-3.5 py-3 align-top text-xs text-muted-foreground">
                      {att.university && (
                        <p className="font-medium text-foreground">
                          {att.university}
                        </p>
                      )}
                      {att.faculty && <p>{att.faculty}</p>}
                      {att.major && <p>{att.major}</p>}
                      <p className="mt-0.5 text-[11px]">
                        {att.isMale ? "Male" : "Female"}
                      </p>
                    </td>

                    <td className="px-3.5 py-3 align-top">
                      <div className="flex flex-wrap gap-1.5">
                        <button
                          type="button"
                          onClick={() => setInspecting(att)}
                          className="inline-flex items-center gap-1 rounded border border-border px-2.5 py-1 text-xs font-medium text-[#002855] hover:bg-muted"
                        >
                          <Eye className="h-3.5 w-3.5" />
                          Inspect
                          {unverifiedCount > 0 && !att.isApproved && (
                            <span className="rounded-full bg-amber-100 px-1 text-[10px] font-bold text-amber-800">
                              {unverifiedCount}
                            </span>
                          )}
                        </button>
                      </div>
                    </td>

                    <td className="px-3.5 py-3 align-top">
                      <div className="flex flex-col gap-1 text-xs">
                        <span
                          className={cn(
                            "inline-flex w-fit items-center rounded-full px-2 py-0.5 font-semibold",
                            att.isApproved
                              ? "bg-[#78be20]/15 text-[#1e6b0a]"
                              : "bg-amber-100 text-amber-800"
                          )}
                        >
                          {att.isApproved ? "Approved" : "Pending"}
                        </span>
                        {att.isApproved && (
                          <span
                            title={
                              att.lastEmailStatus === "failed"
                                ? `Last email error: ${att.lastEmailError || "Unknown error"}`
                                : att.lastEmailAt
                                  ? `Last email attempt: ${formatDisplayDateTime(att.lastEmailAt)}`
                                  : "Not emailed yet"
                            }
                            className={cn(
                              "inline-flex w-fit items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold",
                              att.lastEmailStatus === "sent"
                                ? "bg-[#78be20]/15 text-[#1e6b0a]"
                                : att.lastEmailStatus === "failed"
                                  ? "bg-[#ba0c2f]/10 text-[#ba0c2f]"
                                  : "bg-slate-100 text-slate-600"
                            )}
                          >
                            <Mail className="h-3 w-3" />
                            {att.lastEmailStatus === "sent"
                              ? "Emailed ✓"
                              : att.lastEmailStatus === "failed"
                                ? "Email Failed ⚠"
                                : att.lastEmailStatus === "skipped_testing"
                                  ? "Email Skipped (Test)"
                                  : "Not Emailed"}
                          </span>
                        )}
                        {att.isConfirmed && (
                          <span className="inline-flex w-fit items-center rounded-full bg-[#ebf3f8] px-2 py-0.5 font-semibold text-[#00629b]">
                            Checked In
                          </span>
                        )}
                        {campaign.hasCatering && att.isCateringReceived && (
                          <span className="inline-flex w-fit items-center rounded-full bg-[#f5edf7] px-2 py-0.5 font-semibold text-[#5a1b63]">
                            Catering ✓
                          </span>
                        )}
                      </div>
                    </td>

                    <td className="px-3.5 py-3 align-top">
                      <div className="flex flex-wrap justify-end gap-1.5">
                        {!att.isApproved && permissions.canApprove && (
                          <>
                            <Button
                              size="sm"
                              disabled={isBusy}
                              onClick={() => handleApprove(att)}
                              className="h-8 bg-[#772583] px-2.5 text-xs text-white hover:bg-[#5a1b63]"
                            >
                              {isBusy ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              ) : (
                                "Approve"
                              )}
                            </Button>
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={isBusy}
                              onClick={() => {
                                setRejectTarget(att);
                                setRejectReason("");
                                setRejectSendEmail(true);
                              }}
                              className="h-8 border-[#ba0c2f]/40 px-2 text-xs text-[#ba0c2f] hover:bg-[#ba0c2f]/10"
                              title="Reject & Delete"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </Button>
                          </>
                        )}

                        {att.isApproved &&
                          att.lastEmailStatus === "failed" &&
                          permissions.canApprove && (
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={isBusy}
                              onClick={() =>
                                runAction(
                                  att.id,
                                  () =>
                                    resendRegistrationQrAction(
                                      campaign.slug,
                                      att.id
                                    ),
                                  `Retried QR confirmation email to ${att.email}.`
                                )
                              }
                              className="h-8 border-[#ba0c2f]/40 px-2.5 text-xs text-[#ba0c2f] hover:bg-[#ba0c2f]/10"
                              title={att.lastEmailError || "Retry failed email"}
                            >
                              <Mail className="mr-1 h-3.5 w-3.5" />
                              Retry Email
                            </Button>
                          )}

                        {permissions.canCheckIn &&
                          (att.isConfirmed ? (
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={isBusy}
                              onClick={() =>
                                runAction(
                                  att.id,
                                  () =>
                                    resetRegistrationArrivalAction(
                                      campaign.slug,
                                      att.id
                                    ),
                                  `Reset check-in for ${att.name}.`
                                )
                              }
                              className="h-8 px-2.5 text-xs text-muted-foreground"
                              title="Undo arrival check-in"
                            >
                              <RotateCcw className="mr-1 h-3.5 w-3.5" />
                              Reset Check-In
                            </Button>
                          ) : (
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={isBusy}
                              onClick={() =>
                                runAction(
                                  att.id,
                                  () =>
                                    confirmRegistrationArrivalAction(
                                      campaign.slug,
                                      att.id
                                    ),
                                  `Confirmed arrival for ${att.name}.`
                                )
                              }
                              className="h-8 border-[#1e6b0a]/40 px-2.5 text-xs text-[#1e6b0a] hover:bg-[#78be20]/10"
                            >
                              <CheckCircle2 className="mr-1 h-3.5 w-3.5" />
                              Check In
                            </Button>
                          ))}

                        {campaign.hasCatering && permissions.canManageCatering && (
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={isBusy}
                            onClick={() =>
                              runAction(
                                att.id,
                                () =>
                                  setRegistrationCateringAction(
                                    campaign.slug,
                                    att.id,
                                    !att.isCateringReceived
                                  ),
                                att.isCateringReceived
                                  ? `Reset catering for ${att.name}.`
                                  : `Marked catering received for ${att.name}.`
                              )
                            }
                            className="h-8 px-2.5 text-xs"
                          >
                            <Utensils className="mr-1 h-3.5 w-3.5" />
                            {att.isCateringReceived ? "Reset" : "Catering"}
                          </Button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* Inspect & Review Modal */}
      {inspecting && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Inspect ${inspecting.name}`}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
        >
          <div className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-xl border border-border bg-white p-5 shadow-xl sm:p-6">
            <div className="flex items-start justify-between gap-2 border-b border-border pb-3">
              <div>
                <h3 className="font-heading text-lg font-bold text-[#002855]">
                  {inspecting.name}
                </h3>
                <p className="text-xs text-muted-foreground">
                  Registered {formatDisplayDateTime(inspecting.createdAt)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setInspecting(null)}
                className="rounded-md p-1 text-muted-foreground hover:bg-muted"
                aria-label="Close modal"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="mt-4 space-y-4 text-sm">
              <div className="grid gap-2 rounded-lg bg-[#f8f9fb] p-3 text-xs sm:grid-cols-2">
                <p><strong>Email:</strong> {inspecting.email}</p>
                <p><strong>Phone:</strong> {formatPhoneDisplay(inspecting.phone)}</p>
                <p><strong>Gender:</strong> {inspecting.isMale ? "Male" : "Female"}</p>
                {inspecting.nationalId && (
                  <p><strong>National ID:</strong> {inspecting.nationalId}</p>
                )}
                {inspecting.university && (
                  <p><strong>University:</strong> {inspecting.university}</p>
                )}
                {inspecting.faculty && (
                  <p><strong>Faculty:</strong> {inspecting.faculty}</p>
                )}
                {inspecting.major && (
                  <p className="sm:col-span-2"><strong>Major / Department:</strong> {inspecting.major}</p>
                )}
              </div>

              {(inspecting.nationalIdImg || inspecting.paymentImg) && (
                <div className="grid gap-3 sm:grid-cols-2">
                  {inspecting.nationalIdImg && (
                    <a
                      href={inspecting.nationalIdImg}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="block overflow-hidden rounded-lg border border-border p-2 hover:border-[#772583]"
                    >
                      <p className="mb-1 text-xs font-bold text-[#002855]">
                        National ID Photo
                      </p>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={inspecting.nationalIdImg}
                        alt="National ID"
                        className="h-36 w-full rounded object-cover"
                      />
                    </a>
                  )}
                  {inspecting.paymentImg && (
                    <a
                      href={inspecting.paymentImg}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="block overflow-hidden rounded-lg border border-border p-2 hover:border-[#00629b]"
                    >
                      <p className="mb-1 text-xs font-bold text-[#002855]">
                        Payment Receipt
                      </p>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={inspecting.paymentImg}
                        alt="Payment receipt"
                        className="h-36 w-full rounded object-cover"
                      />
                    </a>
                  )}
                </div>
              )}

              {campaign.customFieldsJson.length > 0 && (
                <div className="space-y-2 border-t border-border pt-3">
                  <h4 className="font-heading text-xs font-bold uppercase tracking-wider text-[#5a1b63]">
                    Custom Field Answers &amp; Review Checklist
                  </h4>
                  {campaign.customFieldsJson.map((field) => {
                    const rawVal = inspecting.customAnswers[field.key];
                    const ver = inspecting.fieldVerifications[field.key];
                    return (
                      <div
                        key={field.key}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border p-2.5 text-xs"
                      >
                        <div className="min-w-0">
                          <p className="font-semibold text-[#002855]">
                            {field.label}
                          </p>
                          {typeof rawVal === "string" && rawVal.startsWith("http") ? (
                            <a
                              href={rawVal}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 text-[#00629b] hover:underline"
                            >
                              Open uploaded file <ExternalLink className="h-3 w-3" />
                            </a>
                          ) : (
                            <p className="text-muted-foreground">
                              {rawVal === true
                                ? "Yes"
                                : rawVal === false
                                  ? "No"
                                  : rawVal === null ||
                                      rawVal === undefined ||
                                      rawVal === ""
                                    ? "—"
                                    : String(rawVal)}
                            </p>
                          )}
                        </div>

                        {field.requiresReview && permissions.canApprove && (
                          <label className="flex cursor-pointer items-center gap-1.5 font-semibold text-[#5a1b63]">
                            <input
                              type="checkbox"
                              checked={Boolean(ver?.verified)}
                              onChange={async (e) => {
                                const next = e.target.checked;
                                const res = await verifyRegistrationFieldAction(
                                  campaign.slug,
                                  inspecting.id,
                                  field.key,
                                  next
                                );
                                if (res.ok) {
                                  setInspecting((prev) =>
                                    prev
                                      ? {
                                          ...prev,
                                          fieldVerifications:
                                            res.fieldVerifications,
                                        }
                                      : null
                                  );
                                  router.refresh();
                                }
                              }}
                              className="h-4 w-4 accent-[#772583]"
                            />
                            <span>Verified</span>
                          </label>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              {(() => {
                const activeKeys = new Set(campaign.customFieldsJson.map((f) => f.key));
                const orphanedEntries = Object.entries(inspecting.customAnswers ?? {}).filter(
                  ([key, val]) =>
                    !activeKeys.has(key) &&
                    val !== null &&
                    val !== undefined &&
                    val !== ""
                );
                if (orphanedEntries.length === 0) return null;
                return (
                  <div className="space-y-2 border-t border-border pt-3">
                    <h4 className="font-heading text-xs font-bold uppercase tracking-wider text-muted-foreground">
                      Previously Collected Answers (Removed Fields)
                    </h4>
                    {orphanedEntries.map(([key, rawVal]) => (
                      <div
                        key={key}
                        className="rounded-lg border border-dashed border-border bg-[#f8f9fb] p-2.5 text-xs"
                      >
                        <p className="font-mono text-[11px] font-semibold text-[#002855]">
                          {key}
                        </p>
                        {typeof rawVal === "string" && rawVal.startsWith("http") ? (
                          <a
                            href={rawVal}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-[#00629b] hover:underline"
                          >
                            Open uploaded file <ExternalLink className="h-3 w-3" />
                          </a>
                        ) : (
                          <p className="text-muted-foreground">
                            {rawVal === true
                              ? "Yes"
                              : rawVal === false
                                ? "No"
                                : String(rawVal)}
                          </p>
                        )}
                      </div>
                    ))}
                  </div>
                );
              })()}

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
                <div className="flex flex-wrap items-center gap-2">
                  {inspecting.ticketPath && (
                    <Link
                      href={inspecting.ticketPath}
                      className={cn(
                        buttonVariants({ variant: "outline", size: "sm" }),
                        "gap-1.5 border-[#772583]/40 text-xs font-semibold text-[#772583] hover:bg-[#f5edf7]"
                      )}
                    >
                      <Ticket className="h-3.5 w-3.5" />
                      Open Attendee View
                    </Link>
                  )}
                  {inspecting.ticketUrl && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={async () => {
                        try {
                          await navigator.clipboard.writeText(
                            inspecting.ticketUrl!
                          );
                          setCopiedTicketId(inspecting.id);
                          setTimeout(() => setCopiedTicketId(null), 2000);
                        } catch {
                          setFeedback({
                            type: "err",
                            text: "Could not copy link automatically.",
                          });
                        }
                      }}
                      className="gap-1 text-xs"
                    >
                      {copiedTicketId === inspecting.id ? (
                        <>
                          <Check className="h-3.5 w-3.5 text-[#1e6b0a]" />
                          Copied Link
                        </>
                      ) : (
                        <>
                          <Copy className="h-3.5 w-3.5" />
                          Copy Ticket Link
                        </>
                      )}
                    </Button>
                  )}
                </div>
                <div className="flex flex-wrap gap-2">
                  {inspecting.isApproved && permissions.canApprove && (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busyId === inspecting.id}
                      onClick={() =>
                        runAction(
                          inspecting.id,
                          () =>
                            resendRegistrationQrAction(
                              campaign.slug,
                              inspecting.id
                            ),
                          `Resent QR email to ${inspecting.email}.`
                        )
                      }
                      className="gap-1 text-xs"
                    >
                      <Mail className="h-3.5 w-3.5" />
                      Resend QR Email
                    </Button>
                  )}
                  {!inspecting.isApproved && permissions.canApprove && (
                    <Button
                      size="sm"
                      onClick={() => handleApprove(inspecting)}
                      className="bg-[#772583] text-white hover:bg-[#5a1b63]"
                    >
                      Approve &amp; Email QR
                    </Button>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Reject & Delete Modal */}
      {rejectTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Reject registration"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
        >
          <div className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-xl border border-border bg-white p-5 shadow-xl">
            <div className="flex items-center gap-2 text-[#ba0c2f]">
              <AlertTriangle className="h-5 w-5 shrink-0" />
              <h3 className="font-heading text-base font-bold">
                Reject &amp; Delete Registration
              </h3>
            </div>
            <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
              This removes <strong>{rejectTarget.name}</strong> ({rejectTarget.email})
              and cleans up uploaded images so they can re-register cleanly. The
              rejection is recorded permanently in the Audit Log.
            </p>
            <div className="mt-4 space-y-3">
              <div className="space-y-1.5">
                <Label htmlFor="reject-reason">Reason (optional)</Label>
                <textarea
                  id="reject-reason"
                  rows={3}
                  value={rejectReason}
                  onChange={(e) => setRejectReason(e.target.value)}
                  placeholder="e.g. Payment screenshot was unclear — please re-submit."
                  className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                />
              </div>
              <label className="flex cursor-pointer items-center gap-2 text-xs">
                <input
                  type="checkbox"
                  checked={rejectSendEmail}
                  onChange={(e) => setRejectSendEmail(e.target.checked)}
                  className="h-4 w-4 accent-[#772583]"
                />
                <span>Email rejection notice with re-registration link</span>
              </label>
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => setRejectTarget(null)}
              >
                Cancel
              </Button>
              <Button
                size="sm"
                disabled={busyId === rejectTarget.id}
                onClick={handleConfirmReject}
                className="bg-[#ba0c2f] text-white hover:bg-[#990a26]"
              >
                {busyId === rejectTarget.id ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  "Reject & Delete"
                )}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
