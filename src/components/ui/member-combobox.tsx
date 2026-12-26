"use client";

import { useCallback, useMemo } from "react";
import { X } from "lucide-react";
import {
  SearchableSelect,
  type SearchableSelectOption,
} from "@/components/ui/searchable-select";
import { formatDisplayName, getFullNameTitle } from "@/lib/display-name";
import { cn } from "@/lib/utils";

export interface MemberComboboxOption {
  id: string;
  fullName: string;
  email?: string;
  phoneNumber?: string | null;
  committeeName?: string;
  roleLabel?: string;
}

interface MemberComboboxProps {
  id?: string;
  options: readonly MemberComboboxOption[];
  value: string;
  onChange: (memberId: string) => void;
  placeholder?: string;
  ariaLabel?: string;
  disabled?: boolean;
  required?: boolean;
  className?: string;
  emptyText?: string;
}

export function MemberCombobox({
  id,
  options,
  value,
  onChange,
  placeholder = "Search member by name, email, or committee...",
  ariaLabel = "Select member",
  disabled = false,
  required = false,
  className,
  emptyText = "No matching members found.",
}: MemberComboboxProps) {
  const showRole = useMemo(
    () =>
      options.some(
        (o) => o.roleLabel && o.roleLabel.toLowerCase() !== "member"
      ),
    [options]
  );

  const optionById = useMemo(
    () => new Map(options.map((opt) => [opt.id, opt])),
    [options]
  );

  const selectOptions = useMemo<SearchableSelectOption[]>(
    () =>
      options.map((opt) => {
        const metaParts = [
          showRole ? opt.roleLabel : undefined,
          opt.committeeName,
          opt.email,
        ].filter(Boolean);

        return {
          value: opt.id,
          label: formatDisplayName(opt.fullName),
          title: getFullNameTitle(opt.fullName),
          subtitle: metaParts.length > 0 ? metaParts.join(" · ") : undefined,
          keywords: [
            opt.fullName,
            opt.email,
            opt.committeeName,
            opt.roleLabel,
            opt.phoneNumber ?? "",
          ]
            .filter(Boolean)
            .join(" "),
        };
      }),
    [options, showRole]
  );

  const filterOption = useCallback(
    (opt: SearchableSelectOption, rawQuery: string) => {
      const member = optionById.get(opt.value);
      const q = rawQuery.trim().toLowerCase();
      if (!q) return true;
      if (!member) {
        return opt.label.toLowerCase().includes(q);
      }

      if (
        member.fullName.toLowerCase().includes(q) ||
        (member.email ?? "").toLowerCase().includes(q) ||
        (member.committeeName ?? "").toLowerCase().includes(q) ||
        (member.roleLabel ?? "").toLowerCase().includes(q)
      ) {
        return true;
      }

      const qDigits = q.replace(/\D/g, "");
      if (qDigits.length > 0 && member.phoneNumber) {
        const qLocalDigits = qDigits.startsWith("0")
          ? qDigits.slice(1)
          : qDigits;
        const phoneDigits = member.phoneNumber.replace(/\D/g, "");
        return (
          phoneDigits.includes(qDigits) ||
          (qLocalDigits.length > 0 && phoneDigits.includes(qLocalDigits))
        );
      }

      return false;
    },
    [optionById]
  );

  return (
    <SearchableSelect
      id={id}
      options={selectOptions}
      value={value}
      onChange={onChange}
      placeholder={placeholder}
      ariaLabel={ariaLabel}
      disabled={disabled}
      required={required}
      className={className}
      emptyText={emptyText}
      sortOptions
      filterOption={filterOption}
    />
  );
}

interface MemberMultiComboboxProps {
  id?: string;
  options: readonly MemberComboboxOption[];
  values: readonly string[];
  onChange: (memberIds: string[]) => void;
  placeholder?: string;
  allSelectedPlaceholder?: string;
  ariaLabel?: string;
  disabled?: boolean;
  className?: string;
  emptyText?: string;
}

export function MemberMultiCombobox({
  id,
  options,
  values,
  onChange,
  placeholder = "Search and add person...",
  allSelectedPlaceholder = "All eligible people selected",
  ariaLabel = "Select people",
  disabled = false,
  className,
  emptyText = "No matching people found.",
}: MemberMultiComboboxProps) {
  const selectedSet = useMemo(() => new Set(values), [values]);
  const optionById = useMemo(
    () => new Map(options.map((opt) => [opt.id, opt])),
    [options]
  );
  const selectedOptions = useMemo(
    () =>
      values
        .map((val) => optionById.get(val))
        .filter((opt): opt is MemberComboboxOption => Boolean(opt)),
    [values, optionById]
  );
  const remainingOptions = useMemo(
    () => options.filter((opt) => !selectedSet.has(opt.id)),
    [options, selectedSet]
  );

  const handleAdd = (memberId: string) => {
    if (!memberId || selectedSet.has(memberId)) return;
    onChange([...values, memberId]);
  };

  const handleRemove = (memberId: string) => {
    onChange(values.filter((val) => val !== memberId));
  };

  const isExhausted = options.length > 0 && remainingOptions.length === 0;

  return (
    <div className={cn("min-w-0 space-y-2", className)}>
      {selectedOptions.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {selectedOptions.map((opt) => (
            <span
              key={opt.id}
              className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-[#772583]/25 bg-[#f5edf7] py-1 pr-1.5 pl-2.5 text-xs font-semibold text-[#5a1b63]"
            >
              <span
                className="truncate"
                title={getFullNameTitle(opt.fullName)}
              >
                {formatDisplayName(opt.fullName)}
              </span>
              {opt.roleLabel &&
                options.some(
                  (o) => o.roleLabel && o.roleLabel.toLowerCase() !== "member"
                ) && (
                  <span className="shrink-0 rounded bg-white/80 px-1.5 py-0.5 text-[10px] font-semibold text-[#772583]">
                    {opt.roleLabel}
                  </span>
                )}
              {!disabled && (
                <button
                  type="button"
                  aria-label={`Remove ${opt.fullName}`}
                  onClick={() => handleRemove(opt.id)}
                  className="rounded-full p-0.5 text-[#5a1b63]/80 transition-colors hover:bg-[#772583] hover:text-white"
                >
                  <X className="h-3 w-3" aria-hidden="true" />
                </button>
              )}
            </span>
          ))}
        </div>
      )}

      <MemberCombobox
        id={id}
        options={remainingOptions}
        value=""
        onChange={handleAdd}
        placeholder={isExhausted ? allSelectedPlaceholder : placeholder}
        ariaLabel={ariaLabel}
        disabled={disabled || isExhausted}
        emptyText={emptyText}
      />
    </div>
  );
}
