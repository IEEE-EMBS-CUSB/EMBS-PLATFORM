"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  submitTaskAction,
  withdrawTaskSubmissionAction,
} from "@/app/hr/tasks/actions";

export function TaskSubmitForm({
  taskId,
  idPrefix = "",
  requireUrl = false,
  initialUrl,
  initialText,
}: {
  taskId: string;
  idPrefix?: string;
  requireUrl?: boolean;
  initialUrl?: string | null;
  initialText?: string | null;
}) {
  const [text, setText] = useState(initialText ?? "");
  const [url, setUrl] = useState(initialUrl ?? "");
  const [hasSubmitted, setHasSubmitted] = useState(
    Boolean(initialUrl?.trim() || initialText?.trim())
  );
  const [prevInitialUrl, setPrevInitialUrl] = useState(initialUrl);
  const [prevInitialText, setPrevInitialText] = useState(initialText);
  if (initialUrl !== prevInitialUrl || initialText !== prevInitialText) {
    setPrevInitialUrl(initialUrl);
    setPrevInitialText(initialText);
    setUrl(initialUrl ?? "");
    setText(initialText ?? "");
    setHasSubmitted(Boolean(initialUrl?.trim() || initialText?.trim()));
  }
  const urlInputId = idPrefix ? `${idPrefix}-sub-url-${taskId}` : `sub-url-${taskId}`;
  const notesInputId = idPrefix
    ? `${idPrefix}-sub-notes-${taskId}`
    : `sub-notes-${taskId}`;
  const [status, setStatus] = useState<{ type: "ok" | "error"; text: string } | null>(
    null
  );
  const [saving, setSaving] = useState(false);
  const [withdrawing, setWithdrawing] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (requireUrl && !url.trim()) {
      setStatus({
        type: "error",
        text: "Please enter a valid http:// or https:// deliverable link.",
      });
      return;
    }
    if (!text.trim() && !url.trim()) {
      setStatus({ type: "error", text: "Please enter notes or a link." });
      return;
    }
    if (url.trim() && !/^https?:\/\//i.test(url.trim())) {
      setStatus({
        type: "error",
        text: "Link must start with http:// or https://.",
      });
      return;
    }
    setSaving(true);
    setStatus(null);
    try {
      const res = await submitTaskAction({
        taskId,
        submissionText: text.trim() || undefined,
        submissionUrl: url.trim() || undefined,
      });
      if (res.ok) {
        setHasSubmitted(true);
        setStatus({
          type: "ok",
          text: hasSubmitted ? "Submission updated." : "Submitted successfully.",
        });
        if (!requireUrl) {
          setText("");
          setUrl("");
        }
      } else {
        setStatus({
          type: "error",
          text: res.error ?? "Failed to submit deliverable.",
        });
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "";
      setStatus({
        type: "error",
        text:
          msg && !/minified react error|server components render/i.test(msg)
            ? msg
            : "Failed to submit deliverable. Please try again.",
      });
    } finally {
      setSaving(false);
    }
  };

  const handleWithdraw = async () => {
    if (saving || withdrawing) return;
    setWithdrawing(true);
    setStatus(null);
    try {
      const res = await withdrawTaskSubmissionAction({ taskId });
      if (res.ok) {
        setHasSubmitted(false);
        setText("");
        setUrl("");
        setStatus({
          type: "ok",
          text: "Submission withdrawn. You can edit and resubmit anytime.",
        });
      } else {
        setStatus({
          type: "error",
          text: res.error ?? "Failed to withdraw submission.",
        });
      }
    } catch (err: unknown) {
      setStatus({
        type: "error",
        text:
          err instanceof Error
            ? err.message
            : "Failed to withdraw submission.",
      });
    } finally {
      setWithdrawing(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="mt-3 space-y-2.5">
      <div className="space-y-1">
        <label
          htmlFor={urlInputId}
          className="block text-[11px] font-semibold text-[#002855]"
        >
          Deliverable link {requireUrl ? "(required)" : "(optional)"}
        </label>
        <Input
          id={urlInputId}
          aria-label="Submission URL"
          placeholder={
            requireUrl
              ? "https://github.com/... or Google Drive link (required)"
              : "https://... (optional)"
          }
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          className="h-9 text-xs"
        />
      </div>

      <div className="space-y-1">
        <label
          htmlFor={notesInputId}
          className="block text-[11px] font-semibold text-[#002855]"
        >
          Notes
        </label>
        <textarea
          id={notesInputId}
          aria-label="Submission notes"
          rows={3}
          placeholder="Add notes for your reviewer..."
          value={text}
          onChange={(e) => setText(e.target.value)}
          className="w-full min-h-[76px] resize-y rounded-lg border border-input bg-white px-3 py-2 text-xs leading-relaxed text-foreground placeholder:text-muted-foreground focus:outline-2 focus:outline-[#772583]"
        />
      </div>

      <div className="flex flex-wrap items-center justify-end gap-2">
        {hasSubmitted && (
          <Button
            type="button"
            variant="outline"
            disabled={saving || withdrawing}
            onClick={handleWithdraw}
            className="h-9 shrink-0 border-[#ba0c2f]/30 text-xs font-semibold text-[#ba0c2f] hover:bg-[#ba0c2f]/10 hover:text-[#ba0c2f]"
          >
            {withdrawing ? "Withdrawing..." : "Take back submission"}
          </Button>
        )}
        <Button
          type="submit"
          disabled={saving || withdrawing}
          className="h-9 shrink-0 bg-[#772583] px-4 text-xs font-semibold text-white hover:bg-[#5a1b63]"
        >
          {saving ? "Saving..." : hasSubmitted ? "Update submission" : "Submit"}
        </Button>
      </div>
      {status && (
        <p
          role={status.type === "error" ? "alert" : "status"}
          className={`text-xs font-semibold ${
            status.type === "error" ? "text-[#ba0c2f]" : "text-[#1e6b0a]"
          }`}
        >
          {status.text}
        </p>
      )}
    </form>
  );
}
