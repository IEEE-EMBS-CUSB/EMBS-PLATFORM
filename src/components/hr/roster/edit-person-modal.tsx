"use client";

import type { FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Modal } from "@/components/ui/modal";
import type { RosterMemberItem } from "./types";

export interface EditPersonModalState {
  member: RosterMemberItem;
  fullName: string;
  email: string;
  phoneNumber: string;
  saving: boolean;
  error: string | null;
}

interface EditPersonModalProps {
  modal: EditPersonModalState | null;
  onClose: () => void;
  onChange: (updater: (prev: EditPersonModalState) => EditPersonModalState) => void;
  onSubmit: (e: FormEvent) => void;
}

export function EditPersonModal({
  modal,
  onClose,
  onChange,
  onSubmit,
}: EditPersonModalProps) {
  return (
    <Modal
      open={Boolean(modal)}
      onClose={() => {
        if (!modal?.saving) onClose();
      }}
      closeOnBackdrop={!modal?.saving}
      closeOnEscape={!modal?.saving}
      title="Edit Person Details"
      maxWidthClassName="max-w-md"
      ariaLabel="Edit Person Details"
    >
      {modal && (
        <form onSubmit={onSubmit} className="space-y-3.5">
          {modal.error && (
            <div
              role="alert"
              className="rounded-md bg-[#ba0c2f]/10 p-2.5 text-xs font-semibold text-[#ba0c2f]"
            >
              {modal.error}
            </div>
          )}

          <div>
            <label
              htmlFor="editPersonFullName"
              className="block text-xs font-semibold text-[#002855]"
            >
              Full name
            </label>
            <Input
              id="editPersonFullName"
              required
              value={modal.fullName}
              onChange={(e) =>
                onChange((prev) => ({ ...prev, fullName: e.target.value }))
              }
              className="mt-1 h-9 text-sm"
            />
          </div>

          <div>
            <label
              htmlFor="editPersonEmail"
              className="block text-xs font-semibold text-[#002855]"
            >
              Email address
            </label>
            <Input
              id="editPersonEmail"
              type="email"
              required
              value={modal.email}
              onChange={(e) =>
                onChange((prev) => ({ ...prev, email: e.target.value }))
              }
              className="mt-1 h-9 font-mono text-xs"
            />
          </div>

          <div>
            <label
              htmlFor="editPersonPhone"
              className="block text-xs font-semibold text-[#002855]"
            >
              Phone number (optional)
            </label>
            <Input
              id="editPersonPhone"
              type="tel"
              placeholder="01012345678 or +20..."
              value={modal.phoneNumber}
              onChange={(e) =>
                onChange((prev) => ({ ...prev, phoneNumber: e.target.value }))
              }
              className="mt-1 h-9 font-mono text-xs"
            />
          </div>

          <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
            <Button
              type="button"
              variant="outline"
              onClick={onClose}
              disabled={modal.saving}
              className="h-9 text-xs"
            >
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={modal.saving}
              className="h-9 bg-[#772583] px-4 text-xs font-semibold text-white hover:bg-[#5a1b63]"
            >
              {modal.saving ? "Saving..." : "Save changes"}
            </Button>
          </div>
        </form>
      )}
    </Modal>
  );
}
