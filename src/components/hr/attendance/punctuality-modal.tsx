"use client";

import { AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import type { SessionItem } from "./types";

export interface PendingReopenPrompt {
  session: SessionItem;
  minutes: number;
  mode: "toggle" | "extend";
}

interface PunctualityModalProps {
  prompt: PendingReopenPrompt | null;
  defaultCutoffMinutes: number;
  onConfirm: (resetGracePeriod: boolean) => void;
  onClose: () => void;
}

export function PunctualityModal({
  prompt,
  defaultCutoffMinutes,
  onConfirm,
  onClose,
}: PunctualityModalProps) {
  return (
    <Modal
      open={Boolean(prompt)}
      onClose={onClose}
      title={
        <span className="flex items-center gap-2.5">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#ffc627]/25 text-[#92400e]">
            <AlertTriangle className="h-4 w-4" aria-hidden="true" />
          </span>
          <span>Punctuality Cutoff Has Passed</span>
        </span>
      }
      description={
        prompt ? (
          <>
            The punctuality window for{" "}
            <span className="font-semibold text-foreground">
              {prompt.session.title}
            </span>{" "}
            has already ended. Choose how attendees checking in during this{" "}
            {prompt.minutes}-minute window should be scored:
          </>
        ) : undefined
      }
      maxWidthClassName="max-w-md"
      ariaLabel="Punctuality Cutoff Has Passed"
    >
      {prompt && (
        <div className="flex flex-col gap-2">
          <Button
            type="button"
            onClick={() => onConfirm(true)}
            className="h-10 w-full justify-center bg-[#772583] text-xs font-bold text-white hover:bg-[#5a1b63]"
          >
            Reset Grace Period from Now (
            {prompt.session.punctualityCutoffMinutes ?? defaultCutoffMinutes}
            m)
          </Button>
          <Button
            type="button"
            variant="outline"
            onClick={() => onConfirm(false)}
            className="h-10 w-full justify-center text-xs font-semibold text-[#002855]"
          >
            Keep Original Start Time (Mark Late)
          </Button>
          <Button
            type="button"
            variant="ghost"
            onClick={onClose}
            className="h-9 w-full justify-center text-xs font-medium text-muted-foreground"
          >
            Cancel
          </Button>
        </div>
      )}
    </Modal>
  );
}
