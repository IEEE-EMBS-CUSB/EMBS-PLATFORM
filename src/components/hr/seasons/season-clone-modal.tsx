"use client";

import type { FormEvent } from "react";
import { Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Modal } from "@/components/ui/modal";

interface SeasonCloneModalProps {
  open: boolean;
  targetSeasonName: string | null;
  onClose: () => void;
  onSubmit: (e: FormEvent) => void;
  newSeasonName: string;
  onNewSeasonNameChange: (val: string) => void;
  includeRoster: boolean;
  onIncludeRosterChange: (val: boolean) => void;
  cloneError: string | null;
  cloneSuccess: boolean;
  isCloning: boolean;
}

export function SeasonCloneModal({
  open,
  targetSeasonName,
  onClose,
  onSubmit,
  newSeasonName,
  onNewSeasonNameChange,
  includeRoster,
  onIncludeRosterChange,
  cloneError,
  cloneSuccess,
  isCloning,
}: SeasonCloneModalProps) {
  return (
    <Modal
      open={Boolean(open && targetSeasonName)}
      onClose={onClose}
      title={
        targetSeasonName ? (
          <span className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#f5edf7] text-[#772583]">
              <Sparkles className="h-4 w-4" aria-hidden="true" />
            </span>
            <span className="truncate">Clone Season: {targetSeasonName}</span>
          </span>
        ) : (
          "Clone Season"
        )
      }
      description="Zero-code rollover for the upcoming academic year."
      maxWidthClassName="max-w-md"
    >
      {targetSeasonName && (
        <div>
          <p className="text-xs leading-relaxed text-foreground/80">
            This creates a new draft season and copies{" "}
            <strong>grading settings, committee tracks, and committees</strong>{" "}
            from <strong>{targetSeasonName}</strong>. Attendance and score
            records are never copied so historical records remain untouched.
          </p>

          <form onSubmit={onSubmit} className="mt-5 space-y-4">
            <div>
              <label
                htmlFor="new-season-name"
                className="block text-xs font-semibold text-[#002855]"
              >
                New Season Name
              </label>
              <Input
                id="new-season-name"
                type="text"
                required
                value={newSeasonName}
                onChange={(e) => onNewSeasonNameChange(e.target.value)}
                placeholder="e.g. 2027-2028 or Fall 2027"
                className="mt-1.5 h-11 text-sm"
              />
            </div>

            <label className="flex items-center gap-2 text-xs text-foreground">
              <input
                type="checkbox"
                checked={includeRoster}
                onChange={(e) => onIncludeRosterChange(e.target.checked)}
                className="h-4 w-4 rounded border-border"
              />
              <span>
                Also carry over active roster memberships &amp; director tracks
              </span>
            </label>

            {cloneError && (
              <div
                role="alert"
                className="rounded-lg bg-[#ba0c2f]/10 p-3 text-xs font-semibold text-[#ba0c2f]"
              >
                {cloneError}
              </div>
            )}
            {cloneSuccess && (
              <div className="rounded-lg bg-[#ebf3f8] p-3 text-xs font-semibold text-[#00629b]">
                Season cloned successfully into draft!
              </div>
            )}

            <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:items-center sm:justify-end">
              <Button
                type="button"
                variant="outline"
                onClick={onClose}
                className="h-10 text-xs font-semibold"
              >
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={cloneSuccess || isCloning}
                className="h-10 bg-[#772583] text-xs font-semibold text-white hover:bg-[#5a1b63]"
              >
                Create Cloned Season
              </Button>
            </div>
          </form>
        </div>
      )}
    </Modal>
  );
}
