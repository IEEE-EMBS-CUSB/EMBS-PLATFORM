"use client";

import type { FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Modal } from "@/components/ui/modal";

interface SeasonCreateModalProps {
  open: boolean;
  onClose: () => void;
  onSubmit: (e: FormEvent) => void;
  createName: string;
  onCreateNameChange: (val: string) => void;
  createStartDate: string;
  onCreateStartDateChange: (val: string) => void;
  createEndDate: string;
  onCreateEndDateChange: (val: string) => void;
  createError: string | null;
  isCreating: boolean;
}

export function SeasonCreateModal({
  open,
  onClose,
  onSubmit,
  createName,
  onCreateNameChange,
  createStartDate,
  onCreateStartDateChange,
  createEndDate,
  onCreateEndDateChange,
  createError,
  isCreating,
}: SeasonCreateModalProps) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Create New Draft Season"
      description="Starts in draft mode with default grading rules and Technical, Creative, and Operations tracks ready to customize."
      maxWidthClassName="max-w-md"
      ariaLabel="Create New Draft Season"
    >
      <form onSubmit={onSubmit} className="space-y-4">
        {createError && (
          <div
            role="alert"
            className="rounded-lg bg-[#ba0c2f]/10 p-3 text-xs font-semibold text-[#ba0c2f]"
          >
            {createError}
          </div>
        )}

        <div>
          <label
            htmlFor="create-season-name"
            className="block text-xs font-semibold text-[#002855]"
          >
            Season Name
          </label>
          <Input
            id="create-season-name"
            type="text"
            required
            value={createName}
            onChange={(e) => onCreateNameChange(e.target.value)}
            placeholder="e.g. Spring 2027"
            className="mt-1 h-10 text-sm"
          />
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label
              htmlFor="create-season-start"
              className="block text-xs font-semibold text-[#002855]"
            >
              Start Date
            </label>
            <Input
              id="create-season-start"
              type="date"
              required
              value={createStartDate}
              onChange={(e) => onCreateStartDateChange(e.target.value)}
              className="mt-1 h-10 text-sm"
            />
          </div>
          <div>
            <label
              htmlFor="create-season-end"
              className="block text-xs font-semibold text-[#002855]"
            >
              End Date (Optional)
            </label>
            <Input
              id="create-season-end"
              type="date"
              value={createEndDate}
              onChange={(e) => onCreateEndDateChange(e.target.value)}
              className="mt-1 h-10 text-sm"
            />
          </div>
        </div>

        <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:items-center sm:justify-end">
          <Button
            type="button"
            variant="outline"
            onClick={onClose}
            className="h-9 text-xs font-semibold"
          >
            Cancel
          </Button>
          <Button
            type="submit"
            disabled={isCreating}
            className="h-9 bg-[#772583] text-xs font-semibold text-white hover:bg-[#5a1b63]"
          >
            {isCreating ? "Creating..." : "Create Draft Season"}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
