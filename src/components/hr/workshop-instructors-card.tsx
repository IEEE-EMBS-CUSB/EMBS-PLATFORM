"use client";

import { useMemo, useState, useTransition } from "react";
import { GraduationCap, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  MemberCombobox,
  type MemberComboboxOption,
} from "@/components/ui/member-combobox";

export interface WorkshopInstructorRecord {
  id: string;
  committeeId: string;
  committeeName: string;
  membershipId: string;
  memberName: string;
  memberEmail: string;
}

export interface WorkshopInstructorCandidate {
  membershipId: string;
  fullName: string;
  email: string;
  phoneNumber?: string | null;
  committeeId: string | null;
  committeeName: string;
}

interface WorkshopInstructorsCardProps {
  committees: Array<{ id: string; name: string }>;
  instructors: WorkshopInstructorRecord[];
  candidates: WorkshopInstructorCandidate[];
  readOnly?: boolean;
  onAssign?: (input: {
    committeeId: string;
    membershipId: string;
  }) => Promise<{ ok: boolean; error?: string }>;
  onRemove?: (input: {
    committeeId: string;
    membershipId: string;
  }) => Promise<{ ok: boolean; error?: string }>;
}

export function WorkshopInstructorsCard({
  committees,
  instructors: initialInstructors,
  candidates,
  readOnly = false,
  onAssign,
  onRemove,
}: WorkshopInstructorsCardProps) {
  const [instructors, setInstructors] =
    useState<WorkshopInstructorRecord[]>(initialInstructors);
  const [selectedCommitteeId, setSelectedCommitteeId] = useState(
    committees[0]?.id ?? ""
  );
  const [selectedMembershipId, setSelectedMembershipId] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  // Strictly allow assigning regular members who belong to the selected committee
  const memberOptions = useMemo<MemberComboboxOption[]>(() => {
    const assignedSet = new Set(
      instructors
        .filter((i) => i.committeeId === selectedCommitteeId)
        .map((i) => i.membershipId)
    );
    return candidates
      .filter(
        (c) =>
          c.committeeId === selectedCommitteeId &&
          !assignedSet.has(c.membershipId)
      )
      .map((c) => ({
        id: c.membershipId,
        fullName: c.fullName,
        email: c.email,
        phoneNumber: c.phoneNumber ?? null,
        committeeName: c.committeeName,
      }));
  }, [candidates, instructors, selectedCommitteeId]);

  const handleAssign = () => {
    if (readOnly || !onAssign || !selectedCommitteeId || !selectedMembershipId) {
      return;
    }
    setError(null);
    const committee = committees.find((c) => c.id === selectedCommitteeId);
    const candidate = candidates.find(
      (c) => c.membershipId === selectedMembershipId
    );
    startTransition(async () => {
      const res = await onAssign({
        committeeId: selectedCommitteeId,
        membershipId: selectedMembershipId,
      });
      if (!res.ok) {
        setError(res.error ?? "Failed to assign workshop instructor.");
        return;
      }
      if (committee && candidate) {
        setInstructors((prev) => [
          ...prev,
          {
            id: `${committee.id}:${candidate.membershipId}`,
            committeeId: committee.id,
            committeeName: committee.name,
            membershipId: candidate.membershipId,
            memberName: candidate.fullName,
            memberEmail: candidate.email,
          },
        ]);
      }
      setSelectedMembershipId("");
    });
  };

  const handleRemove = (inst: WorkshopInstructorRecord) => {
    if (readOnly || !onRemove) return;
    setError(null);
    startTransition(async () => {
      const res = await onRemove({
        committeeId: inst.committeeId,
        membershipId: inst.membershipId,
      });
      if (!res.ok) {
        setError(res.error ?? "Failed to remove workshop instructor.");
        return;
      }
      setInstructors((prev) =>
        prev.filter(
          (item) =>
            !(
              item.committeeId === inst.committeeId &&
              item.membershipId === inst.membershipId
            )
        )
      );
    });
  };

  if (committees.length === 0) return null;

  return (
    <Card className="border-[#772583]/25 bg-white shadow-xs">
      <CardHeader className="border-b border-border/70 bg-[#f5edf7]/50 px-5 py-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <GraduationCap
              className="h-4 w-4 text-[#772583]"
              aria-hidden="true"
            />
            <CardTitle className="font-heading text-sm font-bold text-[#002855]">
              Assigned Workshop Instructors ({instructors.length})
            </CardTitle>
          </div>
          <span className="text-xs text-muted-foreground">
            Committee Heads and Directors already have workshop access
          </span>
        </div>
      </CardHeader>
      <CardContent className="space-y-4 p-4">
        {!readOnly && (
          <div
            className={`grid gap-3 ${
              committees.length > 1
                ? "sm:grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)_180px]"
                : "sm:grid-cols-[minmax(0,1fr)_180px]"
            }`}
          >
            {committees.length > 1 && (
              <div className="min-w-0 space-y-1">
                <label
                  htmlFor="ws-inst-committee"
                  className="block text-xs font-semibold text-[#002855]"
                >
                  Committee
                </label>
                <select
                  id="ws-inst-committee"
                  value={selectedCommitteeId}
                  onChange={(e) => {
                    setSelectedCommitteeId(e.target.value);
                    setSelectedMembershipId("");
                    setError(null);
                  }}
                  className="h-10 w-full min-w-0 rounded-lg border border-border bg-white pl-3 pr-7 text-xs font-semibold text-[#002855] focus:outline-2 focus:outline-[#772583]"
                >
                  {committees.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
            )}
            <div className="min-w-0 space-y-1">
              <label
                htmlFor="ws-inst-member"
                className="block text-xs font-semibold text-[#002855]"
              >
                Committee Member
              </label>
              <MemberCombobox
                id="ws-inst-member"
                options={memberOptions}
                value={selectedMembershipId}
                onChange={setSelectedMembershipId}
                disabled={memberOptions.length === 0}
                ariaLabel="Select committee member to assign as workshop instructor"
                placeholder={
                  memberOptions.length === 0
                    ? "No unassigned members in this committee"
                    : "Search member by name, email, or phone..."
                }
                emptyText="No unassigned members found in this committee."
              />
            </div>
            <div className="flex items-end">
              <Button
                type="button"
                onClick={handleAssign}
                disabled={
                  isPending || !selectedCommitteeId || !selectedMembershipId
                }
                className="h-10 w-full bg-[#772583] text-xs font-semibold text-white hover:bg-[#5a1b63]"
              >
                <Plus className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                Assign Instructor
              </Button>
            </div>
          </div>
        )}

        {error && (
          <p
            role="alert"
            className="rounded-md bg-[#ba0c2f]/10 px-3 py-2 text-xs font-semibold text-[#ba0c2f]"
          >
            {error}
          </p>
        )}

        {instructors.length === 0 ? (
          <p className="text-xs text-muted-foreground">
            No members assigned as workshop instructors yet.
          </p>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {instructors.map((inst) => (
              <div
                key={`${inst.committeeId}:${inst.membershipId}`}
                className="flex min-w-0 items-center justify-between gap-2 rounded-lg border border-border bg-[#f8f9fb] p-3"
              >
                <div className="min-w-0">
                  <p className="truncate font-heading text-xs font-bold text-[#002855]">
                    {inst.memberName}
                  </p>
                  <p className="truncate font-mono text-[11px] text-muted-foreground">
                    {inst.memberEmail}
                  </p>
                  <span className="mt-1 inline-flex max-w-full items-center truncate rounded-full bg-[#f5edf7] px-2 py-0.5 text-[10px] font-semibold text-[#5a1b63]">
                    {inst.committeeName}
                  </span>
                </div>
                {!readOnly && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    aria-label={`Remove ${inst.memberName} as instructor for ${inst.committeeName}`}
                    disabled={isPending}
                    onClick={() => handleRemove(inst)}
                    className="h-8 shrink-0 px-2.5 text-xs text-[#ba0c2f] hover:bg-[#ba0c2f]/10"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  </Button>
                )}
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
