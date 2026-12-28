"use client";

import { useEffect, useId, type ReactNode } from "react";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ClientPortal } from "@/components/ui/client-portal";
import { cn } from "@/lib/utils";

export interface ModalProps {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  description?: ReactNode;
  maxWidthClassName?: string;
  mobileSheet?: boolean;
  headerExtra?: ReactNode;
  headerClassName?: string;
  bodyClassName?: string;
  footer?: ReactNode;
  children: ReactNode;
  closeOnBackdrop?: boolean;
  closeOnEscape?: boolean;
  ariaLabel?: string;
  panelClassName?: string;
  overlayClassName?: string;
  hideCloseButton?: boolean;
}

export function Modal({
  open,
  onClose,
  title,
  description,
  maxWidthClassName = "max-w-lg",
  mobileSheet = false,
  headerExtra,
  headerClassName,
  bodyClassName,
  footer,
  children,
  closeOnBackdrop = true,
  closeOnEscape = true,
  ariaLabel,
  panelClassName,
  overlayClassName,
  hideCloseButton = false,
}: ModalProps) {
  const titleId = useId();
  const descriptionId = useId();

  useEffect(() => {
    if (!open || !closeOnEscape) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, closeOnEscape, onClose]);

  if (!open) return null;

  return (
    <ClientPortal>
      <div
        className={cn(
          "fixed inset-0 z-50 m-0! flex justify-center bg-black/60 backdrop-blur-xs",
        mobileSheet
          ? "items-end p-0 sm:items-center sm:p-4 lg:p-6"
          : "items-center p-3 sm:p-4",
        overlayClassName
      )}
      role="presentation"
      onClick={(e) => {
        if (closeOnBackdrop && e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={ariaLabel ? undefined : titleId}
        aria-label={ariaLabel}
        aria-describedby={description ? descriptionId : undefined}
        className={cn(
          "flex max-h-[90vh] w-full flex-col overflow-hidden bg-white shadow-2xl",
          mobileSheet
            ? "rounded-t-2xl sm:rounded-xl"
            : "rounded-xl",
          maxWidthClassName,
          panelClassName
        )}
      >
        <div
          className={cn(
            "flex shrink-0 items-start justify-between gap-3 border-b border-border px-4 py-3.5 sm:px-5 sm:py-4",
            headerClassName
          )}
        >
          <div className="min-w-0 flex-1">
            <h2
              id={titleId}
              className="font-heading text-base font-bold leading-snug text-[#002855] sm:text-lg"
            >
              {title}
            </h2>
            {description && (
              <p
                id={descriptionId}
                className="mt-1 text-xs leading-relaxed text-muted-foreground"
              >
                {description}
              </p>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            {headerExtra}
            {!hideCloseButton && (
              <button
                type="button"
                onClick={onClose}
                aria-label="Close dialog"
                className="flex h-9 w-9 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-[#002855]"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            )}
          </div>
        </div>

        <div
          className={cn(
            "min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-5",
            bodyClassName
          )}
        >
          {children}
        </div>

        {footer && (
          <div className="flex shrink-0 flex-col-reverse gap-2 border-t border-border bg-muted/30 px-4 py-3 sm:flex-row sm:items-center sm:justify-end sm:px-5">
            {footer}
          </div>
        )}
      </div>
      </div>
    </ClientPortal>
  );
}

export interface ConfirmModalProps {
  open: boolean;
  title: ReactNode;
  description?: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  variant?: "destructive" | "primary";
  isPending?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
  children?: ReactNode;
  maxWidthClassName?: string;
}

export function ConfirmModal({
  open,
  title,
  description,
  confirmLabel = "Confirm",
  cancelLabel = "Cancel",
  variant = "primary",
  isPending = false,
  onConfirm,
  onCancel,
  children,
  maxWidthClassName = "max-w-md",
}: ConfirmModalProps) {
  return (
    <Modal
      open={open}
      onClose={() => {
        if (!isPending) onCancel();
      }}
      closeOnBackdrop={!isPending}
      closeOnEscape={!isPending}
      title={title}
      description={description}
      maxWidthClassName={maxWidthClassName}
      footer={
        <>
          <Button
            type="button"
            variant="outline"
            onClick={onCancel}
            disabled={isPending}
            className="h-10 w-full sm:h-9 sm:w-auto"
          >
            {cancelLabel}
          </Button>
          <Button
            type="button"
            onClick={onConfirm}
            disabled={isPending}
            className={cn(
              "h-10 w-full text-white sm:h-9 sm:w-auto",
              variant === "destructive"
                ? "bg-[#ba0c2f] hover:bg-[#990a27]"
                : "bg-[#772583] hover:bg-[#5a1b63]"
            )}
          >
            {isPending ? "Working..." : confirmLabel}
          </Button>
        </>
      }
    >
      {children}
    </Modal>
  );
}
