"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Shield, Trash2, UserPlus } from "lucide-react";
import {
  assignCampaignStaffAction,
  removeCampaignStaffAction,
} from "@/app/events-admin/actions";
import { PersonPicker } from "@/components/events/person-picker";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { SearchableSelect } from "@/components/ui/searchable-select";
import type { EventStaffRole } from "@/db/schema/events";
import { cn } from "@/lib/utils";
import type {
  AdminCampaignViewData,
  AdminPermissionsFlags,
  AdminStaffRow,
} from "./types";

interface StaffTabProps {
  campaign: AdminCampaignViewData;
  staff: AdminStaffRow[];
  permissions: AdminPermissionsFlags;
}

const ROLE_LABELS: Record<EventStaffRole, string> = {
  lead: "Event Lead",
  approver: "Approver",
  checkin: "Check-In Staff",
};

export function StaffTab({ campaign, staff, permissions }: StaffTabProps) {
  const router = useRouter();
  const [selectedPersonId, setSelectedPersonId] = useState<string | null>(null);
  const [selectedName, setSelectedName] = useState<string>("");
  const [role, setRole] = useState<EventStaffRole>("checkin");
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{
    type: "ok" | "err";
    text: string;
  } | null>(null);

  async function handleAssign(e: FormEvent) {
    e.preventDefault();
    if (!selectedPersonId) return;
    setSaving(true);
    setFeedback(null);
    try {
      const res = await assignCampaignStaffAction(
        campaign.slug,
        selectedPersonId,
        role
      );
      if (!res.ok) {
        setFeedback({ type: "err", text: res.error || "Failed to assign staff." });
        return;
      }
      setFeedback({
        type: "ok",
        text: `Assigned ${selectedName || "member"} as ${ROLE_LABELS[role]}.`,
      });
      setSelectedPersonId(null);
      setSelectedName("");
      router.refresh();
    } finally {
      setSaving(false);
    }
  }

  async function handleRemove(member: AdminStaffRow) {
    if (!window.confirm(`Remove ${member.fullName} from event staff?`)) return;
    setBusyId(member.personId);
    setFeedback(null);
    try {
      const res = await removeCampaignStaffAction(
        campaign.slug,
        member.personId
      );
      if (!res.ok) {
        setFeedback({ type: "err", text: res.error || "Failed to remove staff." });
        return;
      }
      setFeedback({ type: "ok", text: `Removed ${member.fullName}.` });
      router.refresh();
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="space-y-6">
      <div className="rounded-lg border border-[#772583]/25 bg-[#f5edf7] px-4 py-2.5 text-xs text-[#5a1b63]">
        <strong>Event Staff (Portal Access Control):</strong> EMBS chapter
        members authorized to sign into this dashboard (Event Lead, Approver, or
        QR Check-In). For on-site volunteer/catering lists that do not require
        portal access, use the <strong>Organizers</strong> tab.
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

      {permissions.canAssignStaff && (
        <form
          onSubmit={handleAssign}
          className="space-y-4 rounded-xl border border-border bg-white p-5"
        >
          <div className="flex items-center gap-2">
            <UserPlus className="h-4 w-4 text-[#772583]" aria-hidden="true" />
            <h3 className="font-heading text-sm font-bold text-[#002855]">
              Assign Chapter Member to Event Staff
            </h3>
          </div>

          <PersonPicker
            selectedPersonId={selectedPersonId}
            onSelect={(p) => {
              setSelectedPersonId(p.personId);
              setSelectedName(p.fullName);
            }}
          />

          <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
            <div className="min-w-0 flex-1 space-y-1.5">
              <Label htmlFor="staff-role">Event Staff Role</Label>
              <SearchableSelect
                id="staff-role"
                ariaLabel="Event Staff Role"
                allowClear={false}
                showSearchIcon={false}
                value={role}
                onChange={(val) => {
                  if (val) setRole(val as EventStaffRole);
                }}
                placeholder="Select staff role..."
                options={[
                  ...(permissions.canAssignLead
                    ? [
                        {
                          value: "lead",
                          label:
                            "Event Lead — Full campaign management + assign approver/checkin",
                        },
                      ]
                    : []),
                  {
                    value: "approver",
                    label:
                      "Approver — Review/approve/reject registrations, cancel bookings, check-in, catering",
                  },
                  {
                    value: "checkin",
                    label:
                      "Check-In — Scan QR codes, confirm arrival/sessions, mark/reset catering",
                  },
                ]}
              />
            </div>
            <Button
              type="submit"
              disabled={!selectedPersonId || saving}
              className="h-10 bg-[#772583] px-5 text-white hover:bg-[#5a1b63]"
            >
              {saving ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                "Assign Role"
              )}
            </Button>
          </div>
        </form>
      )}

      <div className="overflow-x-auto rounded-xl border border-border bg-white">
        <div className="flex items-center gap-2 border-b border-border px-4 py-3">
          <Shield className="h-4 w-4 text-[#772583]" aria-hidden="true" />
          <h3 className="font-heading text-sm font-bold text-[#002855]">
            Assigned Campaign Staff ({staff.length})
          </h3>
        </div>
        <table className="w-full min-w-[520px] text-left text-sm">
          <thead>
            <tr className="border-b border-border bg-[#f5edf7] text-xs font-bold uppercase text-[#5a1b63]">
              <th className="px-3.5 py-2.5">Member</th>
              <th className="px-3.5 py-2.5">Role</th>
              <th className="px-3.5 py-2.5 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {staff.length === 0 ? (
              <tr>
                <td
                  colSpan={3}
                  className="px-4 py-8 text-center text-sm text-muted-foreground"
                >
                  No staff assigned yet. Master Admin always has global access.
                </td>
              </tr>
            ) : (
              staff.map((m) => {
                const canRemove =
                  permissions.canAssignStaff &&
                  (m.role !== "lead" || permissions.canAssignLead);
                return (
                  <tr key={m.id} className="hover:bg-[#f8f9fb]">
                    <td className="px-3.5 py-2.5">
                      <p className="font-semibold text-[#002855]">{m.fullName}</p>
                      <p className="text-xs text-muted-foreground">{m.email}</p>
                    </td>
                    <td className="px-3.5 py-2.5">
                      <span className="rounded-full bg-[#f5edf7] px-2.5 py-0.5 text-xs font-semibold text-[#5a1b63]">
                        {ROLE_LABELS[m.role]}
                      </span>
                    </td>
                    <td className="px-3.5 py-2.5 text-right">
                      {canRemove && (
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={busyId === m.personId}
                          onClick={() => handleRemove(m)}
                          aria-label={`Remove ${m.fullName} from event staff`}
                          className="h-8 border-[#ba0c2f]/40 px-2 text-xs text-[#ba0c2f]"
                        >
                          {busyId === m.personId ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Trash2 className="h-3.5 w-3.5" />
                          )}
                        </Button>
                      )}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
