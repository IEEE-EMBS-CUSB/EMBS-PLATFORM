"use client";

import { Check, Copy } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";

export interface ResetPasswordModalState {
  open: boolean;
  memberName: string;
  memberEmail: string;
  tempPassword: string;
  copied?: boolean;
}

interface PasswordResetModalProps {
  modal: ResetPasswordModalState | null;
  onClose: () => void;
  onCopied: () => void;
}

export function PasswordResetModal({
  modal,
  onClose,
  onCopied,
}: PasswordResetModalProps) {
  return (
    <Modal
      open={Boolean(modal?.open)}
      onClose={onClose}
      title="Temporary Password Generated"
      description={
        modal ? (
          <>
            Share this default temporary password with{" "}
            <strong className="text-foreground">{modal.memberName}</strong> (
            {modal.memberEmail}). They will be prompted to set a personal
            password on first login.
          </>
        ) : undefined
      }
      maxWidthClassName="max-w-md"
      ariaLabel="Temporary Password Generated"
      footer={
        <Button
          type="button"
          onClick={onClose}
          className="h-10 w-full bg-[#002855] px-5 text-xs font-bold text-white hover:bg-[#001c3d] sm:w-auto"
        >
          Done
        </Button>
      }
    >
      {modal && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-[#f8f9fb] p-3">
          <code className="break-all font-mono text-base font-extrabold tracking-wider text-[#772583]">
            {modal.tempPassword}
          </code>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={async () => {
              try {
                await navigator.clipboard?.writeText(modal.tempPassword);
                onCopied();
              } catch {
                // Clipboard unavailable
              }
            }}
            className="h-8 gap-1.5 text-xs font-semibold"
          >
            {modal.copied ? (
              <>
                <Check className="h-3.5 w-3.5 text-[#1e6b0a]" />
                <span>Copied</span>
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5" />
                <span>Copy</span>
              </>
            )}
          </Button>
        </div>
      )}
    </Modal>
  );
}
