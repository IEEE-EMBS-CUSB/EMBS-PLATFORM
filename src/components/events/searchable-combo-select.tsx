"use client";

import { useEffect, useId, useRef, useState } from "react";
import { Check, ChevronDown, PlusCircle, Search, X } from "lucide-react";
import { cn } from "@/lib/utils";

export interface ComboOption {
  id: number;
  name: string;
}

interface SearchableComboSelectProps {
  id: string;
  label: string;
  placeholder: string;
  options: ComboOption[];
  selectedId: string; // numeric id string | "other" | ""
  otherText: string;
  onChange: (next: { selectedId: string; otherText: string }) => void;
  required?: boolean;
}

/**
 * Searchable combobox for University / Faculty:
 * - Type to filter existing options.
 * - Pick an existing match, OR type any unlisted name to automatically record it as "Other".
 */
export function SearchableComboSelect({
  id,
  label,
  placeholder,
  options,
  selectedId,
  otherText,
  onChange,
  required = true,
}: SearchableComboSelectProps) {
  const listboxId = useId();
  const containerRef = useRef<HTMLDivElement>(null);

  const selectedOption =
    selectedId && selectedId !== "other"
      ? options.find((o) => String(o.id) === selectedId) ?? null
      : null;

  const [query, setQuery] = useState<string>(
    selectedOption ? selectedOption.name : selectedId === "other" ? otherText : ""
  );
  const [open, setOpen] = useState(false);

  useEffect(() => {
    function handleOutsideClick(e: MouseEvent) {
      if (
        containerRef.current &&
        !containerRef.current.contains(e.target as Node)
      ) {
        setOpen(false);
      }
    }
    document.addEventListener("mousedown", handleOutsideClick);
    return () => document.removeEventListener("mousedown", handleOutsideClick);
  }, []);

  const trimmed = query.trim();
  const filtered = trimmed
    ? options.filter((o) =>
        o.name.toLowerCase().includes(trimmed.toLowerCase())
      )
    : options;

  const exactMatch = trimmed
    ? options.find((o) => o.name.toLowerCase() === trimmed.toLowerCase())
    : undefined;

  function selectExisting(opt: ComboOption) {
    setQuery(opt.name);
    onChange({ selectedId: String(opt.id), otherText: "" });
    setOpen(false);
  }

  function selectOther(customValue: string) {
    const clean = customValue.trim();
    if (!clean) {
      onChange({ selectedId: "", otherText: "" });
      setOpen(false);
      return;
    }
    setQuery(clean);
    onChange({ selectedId: "other", otherText: clean });
    setOpen(false);
  }

  function handleInputChange(nextText: string) {
    setQuery(nextText);
    setOpen(true);
    const clean = nextText.trim();
    if (!clean) {
      onChange({ selectedId: "", otherText: "" });
      return;
    }
    const exact = options.find(
      (o) => o.name.toLowerCase() === clean.toLowerCase()
    );
    if (exact) {
      onChange({ selectedId: String(exact.id), otherText: "" });
    } else {
      // Automatically treat unlisted typed text as "Other" so users never have to hunt for an Other option
      onChange({ selectedId: "other", otherText: clean });
    }
  }

  return (
    <div ref={containerRef} className="relative min-w-0 space-y-1.5">
      <label
        htmlFor={id}
        className="block text-xs font-semibold text-[#002855]"
      >
        {label}
      </label>

      <div className="relative">
        <Search
          className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-muted-foreground"
          aria-hidden="true"
        />
        <input
          id={id}
          type="text"
          role="combobox"
          aria-expanded={open}
          aria-controls={listboxId}
          aria-autocomplete="list"
          required={required}
          value={query}
          onFocus={() => setOpen(true)}
          onChange={(e) => handleInputChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              setOpen(false);
            } else if (e.key === "Enter" && open) {
              e.preventDefault();
              if (exactMatch) {
                selectExisting(exactMatch);
              } else if (filtered.length === 1) {
                selectExisting(filtered[0]);
              } else if (trimmed) {
                selectOther(trimmed);
              }
            }
          }}
          placeholder={placeholder}
          className="h-10 w-full rounded-md border border-input bg-background py-2 pr-14 pl-9 text-sm text-foreground outline-none transition-colors focus-visible:border-[#772583] focus-visible:ring-2 focus-visible:ring-[#772583]/25"
        />
        <div className="absolute top-1/2 right-2 flex -translate-y-1/2 items-center gap-1">
          {query && (
            <button
              type="button"
              onClick={() => {
                setQuery("");
                onChange({ selectedId: "", otherText: "" });
                setOpen(true);
              }}
              aria-label={`Clear ${label.replace(/\s*\*$/, "")}`}
              className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
          <button
            type="button"
            tabIndex={-1}
            onClick={() => setOpen((prev) => !prev)}
            aria-label={`Toggle ${label.replace(/\s*\*$/, "")} options`}
            className="rounded p-1 text-muted-foreground hover:bg-muted"
          >
            <ChevronDown className="h-4 w-4" />
          </button>
        </div>
      </div>

      {selectedId === "other" && otherText && (
        <p className="text-[11px] font-medium text-[#5a1b63]">
          Will be saved as custom (Other): <strong>{otherText}</strong>
        </p>
      )}

      {open && (
        <ul
          id={listboxId}
          role="listbox"
          className="absolute z-40 mt-1 max-h-56 w-full overflow-y-auto rounded-lg border border-border bg-white py-1 text-sm shadow-lg"
        >
          {filtered.map((opt) => {
            const isSelected = selectedId === String(opt.id);
            return (
              <li key={opt.id} role="option" aria-selected={isSelected}>
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => selectExisting(opt)}
                  className={cn(
                    "flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-sm transition-colors",
                    isSelected
                      ? "bg-[#f5edf7] font-semibold text-[#5a1b63]"
                      : "text-foreground hover:bg-muted/70"
                  )}
                >
                  <span className="truncate">{opt.name}</span>
                  {isSelected && (
                    <Check className="h-4 w-4 shrink-0 text-[#772583]" />
                  )}
                </button>
              </li>
            );
          })}

          {trimmed && !exactMatch && (
            <li role="option" aria-selected={selectedId === "other"}>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => selectOther(trimmed)}
                className="flex w-full items-center gap-2 border-t border-border bg-[#f5edf7]/60 px-3 py-2 text-left text-xs font-semibold text-[#5a1b63] hover:bg-[#f5edf7]"
              >
                <PlusCircle className="h-4 w-4 shrink-0 text-[#772583]" />
                <span>
                  Use &ldquo;{trimmed}&rdquo; (automatically added as Other)
                </span>
              </button>
            </li>
          )}

          {filtered.length === 0 && !trimmed && (
            <li className="px-3 py-2 text-xs text-muted-foreground">
              Type to search or enter your own...
            </li>
          )}
        </ul>
      )}
    </div>
  );
}
