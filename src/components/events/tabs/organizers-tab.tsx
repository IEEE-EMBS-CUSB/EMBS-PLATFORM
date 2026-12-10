"use client";

import { useState, type ChangeEvent, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import {
  Loader2,
  Plus,
  Search,
  Trash2,
  Upload,
  Utensils,
  X,
} from "lucide-react";
import {
  addCampaignOrganizerAction,
  deleteCampaignOrganizerAction,
  setOrganizerCateringAction,
} from "@/app/events-admin/actions";
import { PersonPicker } from "@/components/events/person-picker";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import type {
  AdminCampaignViewData,
  AdminOrganizerRow,
  AdminPermissionsFlags,
} from "./types";

interface OrganizersTabProps {
  campaign: AdminCampaignViewData;
  organizers: AdminOrganizerRow[];
  permissions: AdminPermissionsFlags;
}

export function OrganizersTab({
  campaign,
  organizers,
  permissions,
}: OrganizersTabProps) {
  const router = useRouter();
  const [search, setSearch] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [feedback, setFeedback] = useState<{
    type: "ok" | "err";
    text: string;
  } | null>(null);

  const [addOpen, setAddOpen] = useState(false);
  const [mode, setMode] = useState<"member" | "external">("external");
  const [selectedPersonId, setSelectedPersonId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [position, setPosition] = useState("Member");
  const [nationalId, setNationalId] = useState("");
  const [university, setUniversity] = useState("");
  const [major, setMajor] = useState("");
  const [savingAdd, setSavingAdd] = useState(false);

  const filtered = organizers.filter((o) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      o.name.toLowerCase().includes(q) ||
      o.position.toLowerCase().includes(q) ||
      o.university.toLowerCase().includes(q) ||
      o.major.toLowerCase().includes(q)
    );
  });

  const receivedCount = organizers.filter((o) => o.isCateringReceived).length;

  async function handleToggleCatering(org: AdminOrganizerRow) {
    setBusyId(org.id);
    setFeedback(null);
    try {
      const res = await setOrganizerCateringAction(
        campaign.slug,
        org.id,
        !org.isCateringReceived
      );
      if (!res.ok) {
        setFeedback({ type: "err", text: res.error || "Failed to update catering." });
        return;
      }
      setFeedback({
        type: "ok",
        text: org.isCateringReceived
          ? `Reset catering for ${org.name}.`
          : `Marked catering received for ${org.name}.`,
      });
      router.refresh();
    } finally {
      setBusyId(null);
    }
  }

  async function handleDelete(org: AdminOrganizerRow) {
    if (!window.confirm(`Remove ${org.name} from the organizers list?`)) return;
    setBusyId(org.id);
    setFeedback(null);
    try {
      const res = await deleteCampaignOrganizerAction(campaign.slug, org.id);
      if (!res.ok) {
        setFeedback({ type: "err", text: res.error || "Failed to remove organizer." });
        return;
      }
      setFeedback({ type: "ok", text: `Removed ${org.name}.` });
      router.refresh();
    } finally {
      setBusyId(null);
    }
  }

  async function handleXlsxUpload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;

    setUploading(true);
    setFeedback(null);
    try {
      const fd = new FormData();
      fd.set("file", file);
      const res = await fetch(
        `/api/events-admin/${encodeURIComponent(campaign.slug)}/organizers/import`,
        { method: "POST", body: fd }
      );
      const data = (await res.json()) as {
        ok?: boolean;
        created?: number;
        skipped?: number;
        error?: string;
      };
      if (!res.ok || !data.ok) {
        setFeedback({ type: "err", text: data.error || "Import failed." });
        return;
      }
      setFeedback({
        type: "ok",
        text: `Imported ${data.created ?? 0} organizer(s) (${data.skipped ?? 0} duplicates skipped).`,
      });
      router.refresh();
    } catch {
      setFeedback({ type: "err", text: "Network error uploading spreadsheet." });
    } finally {
      setUploading(false);
    }
  }

  async function handleAddSubmit(e: FormEvent) {
    e.preventDefault();
    setSavingAdd(true);
    setFeedback(null);
    try {
      const res = await addCampaignOrganizerAction(campaign.slug, {
        personId: mode === "member" ? selectedPersonId : null,
        name: name.trim(),
        position: position.trim() || "Member",
        nationalId: nationalId.trim() || null,
        university: university.trim(),
        major: major.trim(),
      });
      if (!res.ok) {
        setFeedback({ type: "err", text: res.error || "Failed to add organizer." });
        return;
      }
      setAddOpen(false);
      setSelectedPersonId(null);
      setName("");
      setPosition("Member");
      setNationalId("");
      setUniversity("");
      setMajor("");
      setFeedback({ type: "ok", text: "Added organizer." });
      router.refresh();
    } finally {
      setSavingAdd(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="rounded-lg border border-[#00629b]/25 bg-[#ebf3f8] px-4 py-2.5 text-xs text-[#002855]">
        <strong>Organizers &amp; Volunteers (Catering Roster):</strong> On-site OC
        members and external non-EMBS volunteers who receive event catering —
        no portal account needed. To grant dashboard/check-in permissions, use
        the <strong>Staff</strong> tab.
      </div>

      <div className="flex flex-col gap-3 rounded-xl border border-border bg-white p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative min-w-0 flex-1">
          <Search
            className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <Input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search organizer by name, position, or university..."
            className="pl-9"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className="rounded-full bg-[#f5edf7] px-3 py-1 text-xs font-semibold text-[#5a1b63]">
            Catering: {receivedCount} / {organizers.length}
          </span>

          {permissions.canManageOrganizers && (
            <>
              <label className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-md border border-border bg-white px-3 text-xs font-semibold text-[#002855] hover:bg-muted">
                {uploading ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Upload className="h-3.5 w-3.5" />
                )}
                <span>Import .xlsx</span>
                <input
                  type="file"
                  accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                  onChange={handleXlsxUpload}
                  disabled={uploading}
                  className="sr-only"
                />
              </label>
              <Button
                size="sm"
                onClick={() => setAddOpen(true)}
                className="h-9 gap-1.5 bg-[#772583] text-xs text-white hover:bg-[#5a1b63]"
              >
                <Plus className="h-3.5 w-3.5" />
                Add Organizer
              </Button>
            </>
          )}
        </div>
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

      <div className="overflow-x-auto rounded-xl border border-border bg-white">
        <table className="w-full min-w-[640px] text-left text-sm">
          <thead>
            <tr className="border-b border-border bg-[#f5edf7] text-xs font-bold uppercase tracking-wider text-[#5a1b63]">
              <th className="px-3.5 py-2.5">Organizer</th>
              <th className="px-3.5 py-2.5">Position</th>
              <th className="px-3.5 py-2.5">University / Major</th>
              <th className="px-3.5 py-2.5">Catering</th>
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
                  No organizers listed yet. Import an `.xlsx` sheet (columns:{" "}
                  <code>Name</code>, <code>position</code>,{" "}
                  <code>National Id number</code>, <code>University</code>,{" "}
                  <code>major</code>) or add manually.
                </td>
              </tr>
            ) : (
              filtered.map((org) => {
                const isBusy = busyId === org.id;
                return (
                  <tr key={org.id} className="hover:bg-[#f8f9fb]">
                    <td className="px-3.5 py-2.5">
                      <p className="font-semibold text-[#002855]">{org.name}</p>
                      <div className="flex flex-wrap gap-1.5 text-[11px] text-muted-foreground">
                        <span>{org.personId ? "Chapter Member" : "External Volunteer"}</span>
                        {org.nationalId && <span>· ID: {org.nationalId}</span>}
                      </div>
                    </td>
                    <td className="px-3.5 py-2.5 text-xs">{org.position}</td>
                    <td className="px-3.5 py-2.5 text-xs text-muted-foreground">
                      <p className="text-foreground">{org.university || "—"}</p>
                      <p>{org.major}</p>
                    </td>
                    <td className="px-3.5 py-2.5">
                      <span
                        className={cn(
                          "inline-flex rounded-full px-2 py-0.5 text-xs font-semibold",
                          org.isCateringReceived
                            ? "bg-[#78be20]/15 text-[#1e6b0a]"
                            : "bg-amber-100 text-amber-800"
                        )}
                      >
                        {org.isCateringReceived ? "Received" : "Pending"}
                      </span>
                    </td>
                    <td className="px-3.5 py-2.5 text-right">
                      <div className="flex justify-end gap-1.5">
                        {permissions.canManageCatering && (
                          <Button
                            size="sm"
                            variant={org.isCateringReceived ? "outline" : "default"}
                            disabled={isBusy}
                            onClick={() => handleToggleCatering(org)}
                            className={cn(
                              "h-8 px-2.5 text-xs",
                              !org.isCateringReceived &&
                                "bg-[#772583] text-white hover:bg-[#5a1b63]"
                            )}
                          >
                            {isBusy ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <>
                                <Utensils className="mr-1 h-3.5 w-3.5" />
                                {org.isCateringReceived ? "Reset" : "Mark Received"}
                              </>
                            )}
                          </Button>
                        )}
                        {permissions.canManageOrganizers && (
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={isBusy}
                            onClick={() => handleDelete(org)}
                            className="h-8 border-[#ba0c2f]/40 px-2 text-xs text-[#ba0c2f] hover:bg-[#ba0c2f]/10"
                            title="Delete organizer"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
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

      {/* Add Organizer Modal */}
      {addOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Add organizer"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
        >
          <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-xl border border-border bg-white p-5 shadow-xl sm:p-6">
            <div className="flex items-center justify-between border-b border-border pb-3">
              <h3 className="font-heading text-base font-bold text-[#002855]">
                Add Organizer / Volunteer
              </h3>
              <button
                type="button"
                onClick={() => setAddOpen(false)}
                className="rounded-md p-1 text-muted-foreground hover:bg-muted"
                aria-label="Close"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="mt-4 flex gap-2">
              <button
                type="button"
                onClick={() => {
                  setMode("external");
                  setSelectedPersonId(null);
                }}
                className={cn(
                  "flex-1 rounded-md border px-3 py-2 text-xs font-semibold",
                  mode === "external"
                    ? "border-[#772583] bg-[#f5edf7] text-[#5a1b63]"
                    : "border-border text-muted-foreground"
                )}
              >
                External Volunteer (No Account)
              </button>
              <button
                type="button"
                onClick={() => setMode("member")}
                className={cn(
                  "flex-1 rounded-md border px-3 py-2 text-xs font-semibold",
                  mode === "member"
                    ? "border-[#772583] bg-[#f5edf7] text-[#5a1b63]"
                    : "border-border text-muted-foreground"
                )}
              >
                Existing Chapter Member
              </button>
            </div>

            <form onSubmit={handleAddSubmit} className="mt-4 space-y-3">
              {mode === "member" && (
                <div className="space-y-1.5">
                  <Label>Select Chapter Member</Label>
                  <PersonPicker
                    selectedPersonId={selectedPersonId}
                    onSelect={(person) => {
                      setSelectedPersonId(person.personId);
                      setName(person.fullName);
                      if (person.committeeName) {
                        setPosition(person.committeeName);
                      }
                    }}
                  />
                </div>
              )}

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="org-name">Full Name *</Label>
                  <Input
                    id="org-name"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="org-pos">Position / Team</Label>
                  <Input
                    id="org-pos"
                    value={position}
                    onChange={(e) => setPosition(e.target.value)}
                    placeholder="e.g. Logistics OC"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="org-uni">University</Label>
                  <Input
                    id="org-uni"
                    value={university}
                    onChange={(e) => setUniversity(e.target.value)}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="org-major">Major</Label>
                  <Input
                    id="org-major"
                    value={major}
                    onChange={(e) => setMajor(e.target.value)}
                  />
                </div>
                <div className="space-y-1.5 sm:col-span-2">
                  <Label htmlFor="org-nid">National ID / Badge Number (optional)</Label>
                  <Input
                    id="org-nid"
                    value={nationalId}
                    onChange={(e) => setNationalId(e.target.value)}
                  />
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setAddOpen(false)}
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  size="sm"
                  disabled={savingAdd}
                  className="bg-[#772583] text-white hover:bg-[#5a1b63]"
                >
                  {savingAdd ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    "Add Organizer"
                  )}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
