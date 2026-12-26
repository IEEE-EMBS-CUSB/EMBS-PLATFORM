"use client";

import type { FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Modal } from "@/components/ui/modal";
import { SearchableSelect } from "@/components/ui/searchable-select";
import type { MembershipRole } from "@/lib/auth-helpers";
import type { CommitteeOption, TrackOption } from "./types";

interface AddMemberModalProps {
  open: boolean;
  onClose: () => void;
  onSubmit: (e: FormEvent) => void;
  addAutofillSource: string | null;
  addError: string | null;
  addFullName: string;
  onAddFullNameChange: (val: string) => void;
  addEmail: string;
  onAddEmailChange: (val: string) => void;
  addPhoneNumber: string;
  onAddPhoneNumberChange: (val: string) => void;
  addRole: MembershipRole;
  onAddRoleChange: (val: MembershipRole) => void;
  addCommitteeId: string;
  onAddCommitteeIdChange: (val: string) => void;
  addTrackedCommitteeIds: string[];
  onAddTrackedCommitteeIdsChange: (
    updater: (prev: string[]) => string[]
  ) => void;
  addManagedTrackId: string;
  onAddManagedTrackIdChange: (val: string) => void;
  availableTracks: TrackOption[];
  availableCommittees: CommitteeOption[];
  trackableCommittees: CommitteeOption[];
  isAdding: boolean;
}

export function AddMemberModal({
  open,
  onClose,
  onSubmit,
  addAutofillSource,
  addError,
  addFullName,
  onAddFullNameChange,
  addEmail,
  onAddEmailChange,
  addPhoneNumber,
  onAddPhoneNumberChange,
  addRole,
  onAddRoleChange,
  addCommitteeId,
  onAddCommitteeIdChange,
  addTrackedCommitteeIds,
  onAddTrackedCommitteeIdsChange,
  addManagedTrackId,
  onAddManagedTrackIdChange,
  availableTracks,
  availableCommittees,
  trackableCommittees,
  isAdding,
}: AddMemberModalProps) {
  const committeeOptions =
    addRole === "member" || addRole === "committee_head"
      ? trackableCommittees
      : availableCommittees;

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Add Member to Roster"
      description="New people are automatically assigned the default password from environment settings. Existing people keep their account and gain an additional role."
      maxWidthClassName="max-w-md"
      mobileSheet
      ariaLabel="Add Member to Roster"
    >
      {addAutofillSource && (
        <div className="mb-3 rounded-lg border border-[#00629b]/25 bg-[#ebf3f8] px-3 py-2 text-xs text-[#002855]">
          {addAutofillSource}
        </div>
      )}

      {addError && (
        <div
          role="alert"
          className="mb-3 rounded bg-[#ba0c2f]/10 px-3 py-2 text-xs font-semibold text-[#ba0c2f]"
        >
          {addError}
        </div>
      )}

      <form onSubmit={onSubmit} className="space-y-4">
        <div>
          <label
            htmlFor="add-member-name"
            className="block font-heading text-xs font-bold text-[#002855]"
          >
            Full Name
          </label>
          <Input
            id="add-member-name"
            type="text"
            required
            placeholder="e.g. Ahmed Mostafa"
            value={addFullName}
            onChange={(e) => onAddFullNameChange(e.target.value)}
            className="mt-1 h-10 text-sm"
          />
        </div>

        <div>
          <label
            htmlFor="add-member-email"
            className="block font-heading text-xs font-bold text-[#002855]"
          >
            Email Address
          </label>
          <Input
            id="add-member-email"
            type="email"
            required
            placeholder="e.g. ahmed.mostafa@cu.edu.eg"
            value={addEmail}
            onChange={(e) => onAddEmailChange(e.target.value)}
            className="mt-1 h-10 text-sm"
          />
        </div>

        <div>
          <label
            htmlFor="add-member-phone"
            className="block font-heading text-xs font-bold text-[#002855]"
          >
            Phone Number{" "}
            <span className="font-normal text-muted-foreground">
              (Optional · WhatsApp &amp; Login)
            </span>
          </label>
          <Input
            id="add-member-phone"
            type="tel"
            placeholder="e.g. 01012345678 or +201012345678"
            value={addPhoneNumber}
            onChange={(e) => onAddPhoneNumberChange(e.target.value)}
            className="mt-1 h-10 font-mono text-sm"
          />
        </div>

        <div>
          <label
            htmlFor="add-member-role"
            className="block font-heading text-xs font-bold text-[#002855]"
          >
            Member Role
          </label>
          <div className="mt-1">
            <SearchableSelect
              id="add-member-role"
              ariaLabel="Member Role"
              allowClear={false}
              showSearchIcon={false}
              value={addRole}
              onChange={(val) => {
                if (!val) return;
                onAddRoleChange(val as MembershipRole);
                onAddCommitteeIdChange("");
                onAddTrackedCommitteeIdsChange(() => []);
                onAddManagedTrackIdChange("");
              }}
              placeholder="Select role..."
              options={[
                { value: "member", label: "Member" },
                { value: "committee_head", label: "Committee Head" },
                { value: "hr_member", label: "HR Member" },
                { value: "hr_admin", label: "HR Admin" },
                { value: "director", label: "Director" },
                { value: "attendee", label: "Attendee" },
                { value: "master_admin", label: "Master Admin" },
              ]}
            />
          </div>
        </div>

        {addRole === "director" ? (
          <div>
            <label
              htmlFor="add-member-track"
              className="block font-heading text-xs font-bold text-[#002855]"
            >
              Managed Committee Track
            </label>
            <div className="mt-1">
              <SearchableSelect
                id="add-member-track"
                ariaLabel="Managed Committee Track"
                value={addManagedTrackId}
                onChange={onAddManagedTrackIdChange}
                placeholder="All Tracks (Chapter-wide Director)"
                options={[
                  { value: "", label: "All Tracks (Chapter-wide Director)" },
                  ...availableTracks.map((t) => ({
                    value: t.id,
                    label: `${t.name} Track`,
                  })),
                ]}
              />
            </div>
          </div>
        ) : addRole === "hr_member" ? (
          <div className="space-y-2">
            <label className="block font-heading text-xs font-bold text-[#002855]">
              Tracked Committees (Optional — select one or more)
            </label>
            <div className="max-h-40 space-y-1 overflow-y-auto rounded-lg border border-border bg-[#f8f9fb] p-2.5">
              {trackableCommittees.length === 0 ? (
                <p className="text-xs text-muted-foreground">
                  No trackable committees available.
                </p>
              ) : (
                trackableCommittees.map((c) => {
                  const checked = addTrackedCommitteeIds.includes(c.id);
                  return (
                    <label
                      key={c.id}
                      className="flex cursor-pointer items-center gap-2 rounded px-1.5 py-1 text-xs font-medium text-[#002855] hover:bg-white"
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) => {
                          if (e.target.checked) {
                            onAddTrackedCommitteeIdsChange((prev) =>
                              prev.includes(c.id) ? prev : [...prev, c.id]
                            );
                          } else {
                            onAddTrackedCommitteeIdsChange((prev) =>
                              prev.filter((id) => id !== c.id)
                            );
                          }
                        }}
                        className="h-3.5 w-3.5 rounded border-border accent-[#772583]"
                      />
                      <span className="truncate">{c.name}</span>
                    </label>
                  );
                })
              )}
            </div>
          </div>
        ) : addRole !== "master_admin" && addRole !== "hr_admin" ? (
          <div>
            <label
              htmlFor="add-member-committee"
              className="block font-heading text-xs font-bold text-[#002855]"
            >
              Committee
            </label>
            <div className="mt-1">
              <SearchableSelect
                id="add-member-committee"
                ariaLabel="Committee"
                value={addCommitteeId}
                onChange={onAddCommitteeIdChange}
                placeholder="Unassigned"
                options={[
                  { value: "", label: "Unassigned" },
                  ...committeeOptions.map((c) => ({
                    value: c.id,
                    label: c.name,
                  })),
                ]}
              />
            </div>
          </div>
        ) : null}

        <div className="flex flex-col-reverse gap-2 border-t border-border pt-4 sm:flex-row sm:items-center sm:justify-end">
          <Button
            type="button"
            variant="outline"
            onClick={onClose}
            className="h-10 w-full text-xs font-semibold sm:w-auto"
          >
            Cancel
          </Button>
          <Button
            type="submit"
            disabled={isAdding || !addFullName.trim() || !addEmail.trim()}
            className="h-10 w-full bg-[#772583] px-5 text-xs font-bold text-white hover:bg-[#5a1b63] sm:w-auto"
          >
            {isAdding ? "Adding..." : "Add to Roster"}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
