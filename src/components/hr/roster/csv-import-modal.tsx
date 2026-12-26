"use client";

import { FileSpreadsheet } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import type { CsvRosterParseResult } from "@/services/hr.service";

interface CsvImportModalProps {
  open: boolean;
  csvText: string;
  importError: string | null;
  importResult: CsvRosterParseResult | null;
  isImporting: boolean;
  onClose: () => void;
  onCsvTextChange: (next: string) => void;
  onParseCsv: () => void;
  onConfirmImport: () => void;
}

export function CsvImportModal({
  open,
  csvText,
  importError,
  importResult,
  isImporting,
  onClose,
  onCsvTextChange,
  onParseCsv,
  onConfirmImport,
}: CsvImportModalProps) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={
        <span className="flex items-center gap-2">
          <FileSpreadsheet className="h-5 w-5 shrink-0 text-[#772583]" />
          <span>Bulk Import Roster CSV</span>
        </span>
      }
      description={
        <>
          Paste CSV content with headers:{" "}
          <code className="rounded bg-muted px-1 py-0.5 font-mono text-[11px]">
            full_name, email, committee_slug, role[, phone_number]
          </code>
          . New accounts are initialized with the configured default password.
        </>
      }
      maxWidthClassName="max-w-2xl"
      mobileSheet
      ariaLabel="CSV Bulk Import"
      footer={
        <>
          <Button
            type="button"
            variant="outline"
            onClick={onClose}
            className="h-10 w-full text-xs font-semibold sm:w-auto"
          >
            Cancel
          </Button>
          <Button
            type="button"
            disabled={
              isImporting ||
              !importResult ||
              importResult.validRecords.length === 0
            }
            onClick={onConfirmImport}
            className="h-10 w-full bg-[#772583] px-5 text-xs font-bold text-white hover:bg-[#5a1b63] sm:w-auto"
          >
            {isImporting
              ? "Importing..."
              : `Confirm Import (${importResult?.validRecords.length ?? 0})`}
          </Button>
        </>
      }
    >
      {importError && (
        <div
          role="alert"
          className="mb-3 rounded bg-[#ba0c2f]/10 px-3 py-2 text-xs font-semibold text-[#ba0c2f]"
        >
          {importError}
        </div>
      )}

      <label htmlFor="csv-roster-input" className="sr-only">
        CSV Roster Content
      </label>
      <textarea
        id="csv-roster-input"
        rows={6}
        value={csvText}
        onChange={(e) => onCsvTextChange(e.target.value)}
        placeholder={`full_name,email,committee_slug,role\nOmar Tarek,omar.tarek@cu.edu.eg,robotics-and-automation,member`}
        className="w-full rounded-lg border border-border bg-[#f8f9fb] p-3 font-mono text-xs focus:outline-2 focus:outline-[#772583]"
      />

      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
        <Button
          type="button"
          variant="outline"
          onClick={onParseCsv}
          disabled={!csvText.trim()}
          className="h-9 text-xs font-semibold text-[#002855]"
        >
          Validate &amp; Preview
        </Button>

        {importResult && (
          <div className="text-xs font-semibold">
            <span className="text-[#1e6b0a]">
              {importResult.validRecords.length} valid
            </span>
            {importResult.errors.length > 0 && (
              <span className="ml-2 text-[#ba0c2f]">
                · {importResult.errors.length} errors
              </span>
            )}
          </div>
        )}
      </div>

      {importResult && importResult.errors.length > 0 && (
        <div className="mt-3 max-h-28 overflow-y-auto rounded-lg border border-[#ba0c2f]/30 bg-[#ba0c2f]/5 p-2.5 text-xs text-[#ba0c2f]">
          {importResult.errors.map((err, idx) => (
            <p key={idx}>
              Line {err.line}: {err.message}
            </p>
          ))}
        </div>
      )}
    </Modal>
  );
}
