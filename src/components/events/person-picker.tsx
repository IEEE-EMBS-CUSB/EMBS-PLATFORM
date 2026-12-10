"use client";

import { useEffect, useState } from "react";
import { Check, Loader2, Search, User } from "lucide-react";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import type { PersonPickerCandidate } from "@/services/events/access.service";

interface PersonPickerProps {
  selectedPersonId: string | null;
  onSelect: (person: PersonPickerCandidate) => void;
  excludePersonIds?: readonly string[];
  placeholder?: string;
}

export function PersonPicker({
  selectedPersonId,
  onSelect,
  excludePersonIds = [],
  placeholder = "Search chapter member by name, email, or committee...",
}: PersonPickerProps) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<PersonPickerCandidate[]>([]);
  const [loading, setLoading] = useState(false);
  const [hasLoaded, setHasLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const timer = setTimeout(async () => {
      setLoading(true);
      setError(null);
      try {
        const res = await fetch(
          `/api/events-admin/persons?q=${encodeURIComponent(query.trim())}`
        );
        if (!res.ok) {
          throw new Error("Failed to load chapter members.");
        }
        const data = (await res.json()) as { persons?: PersonPickerCandidate[] };
        if (active) {
          setResults(data.persons ?? []);
        }
      } catch {
        if (active) {
          setError("Could not search chapter members.");
        }
      } finally {
        if (active) {
          setLoading(false);
          setHasLoaded(true);
        }
      }
    }, 200);

    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [query]);

  const excludeSet = new Set(excludePersonIds);
  const visible = results.filter((p) => !excludeSet.has(p.personId));

  return (
    <div className="min-w-0 space-y-2">
      <div className="relative">
        <Search
          className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-muted-foreground"
          aria-hidden="true"
        />
        <Input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={placeholder}
          className="pl-9"
        />
        {loading && (
          <Loader2
            className="absolute top-1/2 right-3 h-4 w-4 -translate-y-1/2 animate-spin text-[#772583]"
            aria-hidden="true"
          />
        )}
      </div>

      {error && (
        <p className="text-xs font-medium text-[#ba0c2f]">{error}</p>
      )}

      <div className="max-h-52 overflow-y-auto rounded-lg border border-border bg-white divide-y divide-border">
        {visible.length === 0 ? (
          <p className="px-3 py-4 text-center text-xs text-muted-foreground">
            {!hasLoaded || loading
              ? "Loading chapter members..."
              : "No matching active chapter members found."}
          </p>
        ) : (
          visible.map((person) => {
            const selected = person.personId === selectedPersonId;
            return (
              <button
                key={person.personId}
                type="button"
                onClick={() => onSelect(person)}
                className={cn(
                  "flex w-full min-w-0 items-center justify-between gap-2 px-3 py-2 text-left text-sm transition-colors",
                  selected
                    ? "bg-[#f5edf7] text-[#5a1b63]"
                    : "hover:bg-muted/60"
                )}
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  <User
                    className="h-4 w-4 shrink-0 text-[#772583]"
                    aria-hidden="true"
                  />
                  <div className="min-w-0">
                    <p className="truncate font-semibold text-[#002855]">
                      {person.fullName}
                    </p>
                    <p className="truncate text-xs text-muted-foreground">
                      {person.email}
                      {person.committeeName ? ` · ${person.committeeName}` : ""}
                    </p>
                  </div>
                </div>
                {selected && (
                  <Check
                    className="h-4 w-4 shrink-0 text-[#772583]"
                    aria-hidden="true"
                  />
                )}
              </button>
            );
          })
        )}
      </div>
    </div>
  );
}
