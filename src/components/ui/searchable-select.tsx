"use client";

import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown, Search, X } from "lucide-react";
import { cn } from "@/lib/utils";

export interface SearchableSelectOption {
  value: string;
  label: string;
  subtitle?: string;
  badge?: string;
  badgeClassName?: string;
  keywords?: string;
  disabled?: boolean;
  title?: string;
}

export interface SearchableSelectProps {
  id?: string;
  options: readonly SearchableSelectOption[];
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  searchPlaceholder?: string;
  ariaLabel?: string;
  disabled?: boolean;
  required?: boolean;
  allowClear?: boolean;
  clearValue?: string;
  className?: string;
  inputClassName?: string;
  emptyText?: string;
  sortOptions?: boolean;
  showSearchIcon?: boolean;
  filterOption?: (option: SearchableSelectOption, query: string) => boolean;
}

interface DropdownRect {
  top?: number;
  bottom?: number;
  left: number;
  width: number;
  maxHeight: number;
}

function measureDropdownRect(anchor: HTMLElement | null): DropdownRect | null {
  if (!anchor || typeof window === "undefined") return null;
  const rect = anchor.getBoundingClientRect();
  const viewportWidth = window.innerWidth || 1024;
  const viewportHeight = window.innerHeight || 768;

  const width =
    rect.width > 0 ? Math.min(rect.width, viewportWidth - 16) : 280;
  const left = Math.max(8, Math.min(rect.left, viewportWidth - width - 8));

  const spaceBelow = viewportHeight - rect.bottom - 12;
  const spaceAbove = rect.top - 12;
  const openUpward = spaceBelow < 180 && spaceAbove > spaceBelow;

  if (openUpward) {
    return {
      bottom: viewportHeight - rect.top + 4,
      left,
      width,
      maxHeight: Math.min(280, Math.max(120, spaceAbove)),
    };
  }

  return {
    top: rect.bottom + 4,
    left,
    width,
    maxHeight: Math.min(280, Math.max(120, spaceBelow)),
  };
}

function defaultFilterOption(
  option: SearchableSelectOption,
  rawQuery: string
): boolean {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return true;
  return (
    option.label.toLowerCase().includes(q) ||
    (option.subtitle ?? "").toLowerCase().includes(q) ||
    (option.badge ?? "").toLowerCase().includes(q) ||
    (option.keywords ?? "").toLowerCase().includes(q)
  );
}

export function SearchableSelect({
  id,
  options,
  value,
  onChange,
  placeholder = "Search and select...",
  searchPlaceholder,
  ariaLabel = "Select option",
  disabled = false,
  required = false,
  allowClear = true,
  clearValue = "",
  className,
  inputClassName,
  emptyText = "No matching options found.",
  sortOptions = false,
  showSearchIcon = true,
  filterOption = defaultFilterOption,
}: SearchableSelectProps) {
  const generatedId = useId();
  const inputId = id ?? `searchable-select-${generatedId}`;
  const listboxId = `${inputId}-listbox`;
  const containerRef = useRef<HTMLDivElement | null>(null);
  const inputWrapperRef = useRef<HTMLDivElement | null>(null);
  const listboxRef = useRef<HTMLUListElement | null>(null);

  const selectedOption = useMemo(
    () => options.find((opt) => opt.value === value) ?? null,
    [options, value]
  );

  const [isOpen, setIsOpen] = useState(false);
  const [query, setQuery] = useState<string>("");
  const [highlightedIndex, setHighlightedIndex] = useState<number>(-1);
  const [dropdownRect, setDropdownRect] = useState<DropdownRect | null>(null);

  const displayValue = isOpen ? query : (selectedOption?.label ?? "");

  const updateDropdownPosition = useCallback(() => {
    setDropdownRect(measureDropdownRect(inputWrapperRef.current));
  }, []);

  const openDropdown = useCallback(() => {
    setDropdownRect(measureDropdownRect(inputWrapperRef.current));
    setIsOpen(true);
  }, []);

  const filteredOptions = useMemo(() => {
    const base = sortOptions
      ? [...options].sort((a, b) => a.label.localeCompare(b.label))
      : options;
    const q = query.trim();
    if (!q) return base;
    return base.filter((opt) => filterOption(opt, q));
  }, [options, query, sortOptions, filterOption]);

  useEffect(() => {
    if (!isOpen) return;
    const handleOutside = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (
        target &&
        !containerRef.current?.contains(target) &&
        !listboxRef.current?.contains(target)
      ) {
        setIsOpen(false);
        setHighlightedIndex(-1);
      }
    };
    const handleReposition = () => {
      updateDropdownPosition();
    };
    document.addEventListener("mousedown", handleOutside);
    window.addEventListener("scroll", handleReposition, true);
    window.addEventListener("resize", handleReposition);
    return () => {
      document.removeEventListener("mousedown", handleOutside);
      window.removeEventListener("scroll", handleReposition, true);
      window.removeEventListener("resize", handleReposition);
    };
  }, [isOpen, updateDropdownPosition]);

  const selectOption = (opt: SearchableSelectOption) => {
    if (opt.disabled) return;
    onChange(opt.value);
    setQuery(opt.label);
    setIsOpen(false);
    setHighlightedIndex(-1);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (disabled) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (!isOpen) {
        openDropdown();
        setHighlightedIndex(filteredOptions.length > 0 ? 0 : -1);
      } else if (filteredOptions.length > 0) {
        setHighlightedIndex((prev) =>
          prev < filteredOptions.length - 1 ? prev + 1 : 0
        );
      }
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (isOpen && filteredOptions.length > 0) {
        setHighlightedIndex((prev) =>
          prev > 0 ? prev - 1 : filteredOptions.length - 1
        );
      }
    } else if (e.key === "Enter" && isOpen) {
      e.preventDefault();
      const target =
        highlightedIndex >= 0
          ? filteredOptions[highlightedIndex]
          : filteredOptions.length === 1
            ? filteredOptions[0]
            : null;
      if (target && !target.disabled) {
        selectOption(target);
      }
    } else if (e.key === "Escape") {
      setIsOpen(false);
      setHighlightedIndex(-1);
    }
  };

  const listboxStyle: CSSProperties | undefined = dropdownRect
    ? {
        top: dropdownRect.top,
        bottom: dropdownRect.bottom,
        left: dropdownRect.left,
        width: dropdownRect.width,
        maxHeight: dropdownRect.maxHeight,
      }
    : undefined;

  const canShowClear =
    allowClear && !disabled && value !== "" && value !== clearValue;

  const listboxNode = isOpen ? (
    <ul
      ref={listboxRef}
      id={listboxId}
      role="listbox"
      aria-label={ariaLabel}
      style={listboxStyle}
      className="fixed z-[100] max-h-72 overflow-y-auto overscroll-contain rounded-lg border border-border bg-white py-1 shadow-xl"
    >
      {filteredOptions.length === 0 ? (
        <li className="px-3 py-3 text-center text-xs text-muted-foreground">
          {emptyText}
        </li>
      ) : (
        filteredOptions.map((opt, idx) => {
          const isSelected = opt.value === value;
          const isHighlighted = idx === highlightedIndex;

          return (
            <li
              key={opt.value}
              role="option"
              aria-selected={isSelected}
              aria-disabled={opt.disabled || undefined}
              onMouseDown={(e) => {
                e.preventDefault();
                selectOption(opt);
              }}
              onMouseEnter={() => {
                if (!opt.disabled) setHighlightedIndex(idx);
              }}
              className={cn(
                "flex min-h-[44px] cursor-pointer items-center justify-between gap-2 px-3 py-2 text-left transition-colors sm:min-h-[38px]",
                opt.disabled
                  ? "cursor-not-allowed opacity-50"
                  : isHighlighted
                    ? "bg-[#f5edf7] text-[#5a1b63]"
                    : isSelected
                      ? "bg-[#f8f9fb] text-[#002855]"
                      : "text-foreground hover:bg-[#f8f9fb]"
              )}
            >
              <div className="min-w-0 flex-1">
                <div className="flex min-w-0 items-center gap-2">
                  <span
                    className="truncate text-xs font-bold text-[#002855] sm:text-xs"
                    title={opt.title ?? opt.label}
                  >
                    {opt.label}
                  </span>
                  {opt.badge && (
                    <span
                      className={cn(
                        "shrink-0 rounded px-1.5 py-0.5 text-[10px] font-semibold",
                        opt.badgeClassName ?? "bg-[#f5edf7] text-[#772583]"
                      )}
                    >
                      {opt.badge}
                    </span>
                  )}
                </div>
                {opt.subtitle && (
                  <div className="truncate text-[11px] text-muted-foreground">
                    {opt.subtitle}
                  </div>
                )}
              </div>
              {isSelected && (
                <Check
                  className="h-4 w-4 shrink-0 text-[#772583]"
                  aria-hidden="true"
                />
              )}
            </li>
          );
        })
      )}
    </ul>
  ) : null;

  return (
    <div ref={containerRef} className={cn("relative min-w-0 w-full", className)}>
      <div
        ref={inputWrapperRef}
        className="relative flex min-w-0 w-full items-center"
      >
        {showSearchIcon && (
          <Search
            className="pointer-events-none absolute left-3 h-4 w-4 text-muted-foreground"
            aria-hidden="true"
          />
        )}
        <input
          id={inputId}
          type="text"
          role="combobox"
          aria-label={ariaLabel}
          aria-expanded={isOpen}
          aria-controls={listboxId}
          aria-autocomplete="list"
          autoComplete="off"
          disabled={disabled}
          required={required && !value}
          placeholder={isOpen && searchPlaceholder ? searchPlaceholder : placeholder}
          value={displayValue}
          onFocus={() => {
            if (!disabled) {
              setQuery("");
              openDropdown();
              setHighlightedIndex(-1);
            }
          }}
          onClick={() => {
            if (!disabled && !isOpen) {
              setQuery("");
              openDropdown();
              setHighlightedIndex(-1);
            }
          }}
          onChange={(e) => {
            setQuery(e.target.value);
            if (!isOpen) openDropdown();
            setHighlightedIndex(-1);
          }}
          onKeyDown={handleKeyDown}
          className={cn(
            "h-10 w-full min-w-0 max-w-full rounded-lg border border-border bg-white py-2 text-sm font-medium text-[#002855] placeholder:font-normal placeholder:text-muted-foreground focus-visible:outline-2 focus-visible:outline-[#772583] disabled:cursor-not-allowed disabled:opacity-60 sm:text-xs sm:font-semibold",
            showSearchIcon ? "pl-9" : "pl-3",
            canShowClear ? "pr-14" : "pr-9",
            inputClassName
          )}
        />
        <div className="absolute right-1.5 flex items-center gap-0.5">
          {canShowClear && (
            <button
              type="button"
              aria-label="Clear selection"
              onClick={() => {
                onChange(clearValue);
                setQuery("");
                setIsOpen(false);
              }}
              className="flex h-7 w-7 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          )}
          <button
            type="button"
            tabIndex={-1}
            disabled={disabled}
            aria-label={isOpen ? "Close options" : "Open options"}
            onClick={() => {
              if (!disabled) {
                setQuery("");
                if (isOpen) {
                  setIsOpen(false);
                } else {
                  openDropdown();
                }
              }
            }}
            className="flex h-7 w-7 items-center justify-center rounded text-muted-foreground hover:text-foreground"
          >
            <ChevronDown
              className={cn(
                "h-4 w-4 transition-transform duration-150",
                isOpen && "rotate-180"
              )}
              aria-hidden="true"
            />
          </button>
        </div>
      </div>

      {listboxNode && typeof document !== "undefined"
        ? createPortal(listboxNode, document.body)
        : null}
    </div>
  );
}
