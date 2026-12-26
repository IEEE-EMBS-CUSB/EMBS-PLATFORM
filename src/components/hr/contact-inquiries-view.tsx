"use client";

import { useMemo, useState } from "react";
import {
  Building2,
  CheckCircle2,
  Clock,
  Mail,
  MailOpen,
  Reply,
  RotateCcw,
  Search,
  Tag,
} from "lucide-react";
import { EmptyState } from "@/components/states/empty-state";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { formatDisplayDateTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { ContactInquiryStatus } from "@/services/hr-ops/inquiries.service";

export interface ContactInquiryViewItem {
  id: string;
  name: string;
  email: string;
  organization: string | null;
  topic: string;
  message: string;
  status: ContactInquiryStatus;
  submittedAt: string;
  createdAt: string;
}

interface ContactInquiriesViewProps {
  inquiries: ContactInquiryViewItem[];
  onUpdateStatus?: (input: {
    inquiryId: string;
    status: ContactInquiryStatus;
  }) => Promise<{ ok: boolean; error?: string } | void>;
}

type StatusFilter = "all" | ContactInquiryStatus;

const STATUS_META: Record<
  ContactInquiryStatus,
  { label: string; badgeClass: string; cardClass: string }
> = {
  new: {
    label: "New",
    badgeClass: "border-[#772583]/35 bg-[#f5edf7] text-[#5a1b63]",
    cardClass: "border-[#772583]/35 bg-white",
  },
  read: {
    label: "Read",
    badgeClass: "border-[#00629b]/35 bg-[#ebf3f8] text-[#002855]",
    cardClass: "border-border bg-white",
  },
  replied: {
    label: "Replied",
    badgeClass: "border-[#78be20]/40 bg-[#eef8e0] text-[#1e6b0a]",
    cardClass: "border-[#78be20]/30 bg-white",
  },
};

export function ContactInquiriesView({
  inquiries: initialInquiries,
  onUpdateStatus,
}: ContactInquiriesViewProps) {
  const [items, setItems] = useState<ContactInquiryViewItem[]>(initialInquiries);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [topicFilter, setTopicFilter] = useState<string>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const counts = useMemo(() => {
    let newCount = 0;
    let readCount = 0;
    let repliedCount = 0;
    for (const item of items) {
      if (item.status === "new") newCount += 1;
      else if (item.status === "read") readCount += 1;
      else if (item.status === "replied") repliedCount += 1;
    }
    return {
      total: items.length,
      new: newCount,
      read: readCount,
      replied: repliedCount,
    };
  }, [items]);

  const availableTopics = useMemo(() => {
    const set = new Set<string>();
    for (const item of items) {
      if (item.topic.trim()) set.add(item.topic.trim());
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [items]);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return items.filter((item) => {
      if (statusFilter !== "all" && item.status !== statusFilter) {
        return false;
      }
      if (topicFilter !== "all" && item.topic !== topicFilter) {
        return false;
      }
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        item.email.toLowerCase().includes(q) ||
        (item.organization?.toLowerCase().includes(q) ?? false) ||
        item.topic.toLowerCase().includes(q) ||
        item.message.toLowerCase().includes(q)
      );
    });
  }, [items, statusFilter, topicFilter, searchQuery]);

  async function handleStatusChange(
    inquiryId: string,
    nextStatus: ContactInquiryStatus
  ) {
    setErrorMessage(null);
    setPendingId(inquiryId);
    const previous = items;
    setItems((prev) =>
      prev.map((item) =>
        item.id === inquiryId ? { ...item, status: nextStatus } : item
      )
    );

    try {
      const res = await onUpdateStatus?.({ inquiryId, status: nextStatus });
      if (res && !res.ok) {
        setItems(previous);
        setErrorMessage(res.error ?? "Could not update inquiry status.");
      }
    } catch {
      setItems(previous);
      setErrorMessage("Could not update inquiry status. Please try again.");
    } finally {
      setPendingId(null);
    }
  }

  return (
    <div className="space-y-6">
      <div className="min-w-0">
        <p className="text-xs font-semibold tracking-wider text-[#772583] uppercase">
          Master Admin Inbox
        </p>
        <h1 className="font-heading mt-1 text-2xl font-bold tracking-tight text-[#002855]">
          Contact Inquiries
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Public website contact form submissions forwarded from IEEE EMBS CUSB.
          Visible only to Master Admins.
        </p>
      </div>

      {/* Summary metrics */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Card className="border-border bg-white">
          <CardContent className="p-4">
            <p className="text-xs font-medium text-muted-foreground">Total</p>
            <p className="font-heading mt-1 text-2xl font-bold text-[#002855]">
              {counts.total}
            </p>
          </CardContent>
        </Card>
        <Card className="border-[#772583]/30 bg-[#f5edf7]/40">
          <CardContent className="p-4">
            <p className="text-xs font-medium text-[#5a1b63]">New</p>
            <p className="font-heading mt-1 text-2xl font-bold text-[#772583]">
              {counts.new}
            </p>
          </CardContent>
        </Card>
        <Card className="border-[#00629b]/25 bg-white">
          <CardContent className="p-4">
            <p className="text-xs font-medium text-[#00629b]">Read</p>
            <p className="font-heading mt-1 text-2xl font-bold text-[#002855]">
              {counts.read}
            </p>
          </CardContent>
        </Card>
        <Card className="border-[#78be20]/35 bg-white">
          <CardContent className="p-4">
            <p className="text-xs font-medium text-[#1e6b0a]">Replied</p>
            <p className="font-heading mt-1 text-2xl font-bold text-[#1e6b0a]">
              {counts.replied}
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Filters */}
      <Card className="border-border bg-white">
        <CardContent className="space-y-3 p-4">
          <div className="flex flex-wrap items-center gap-2">
            {(
              [
                { key: "all", label: `All (${counts.total})` },
                { key: "new", label: `New (${counts.new})` },
                { key: "read", label: `Read (${counts.read})` },
                { key: "replied", label: `Replied (${counts.replied})` },
              ] as const
            ).map((tab) => {
              const active = statusFilter === tab.key;
              return (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => setStatusFilter(tab.key)}
                  aria-pressed={active}
                  className={cn(
                    "inline-flex min-h-9 items-center rounded-md border px-3 py-1.5 text-xs font-semibold transition-colors",
                    active
                      ? "border-[#772583] bg-[#772583] text-white"
                      : "border-border bg-white text-foreground/80 hover:border-[#772583]/40 hover:bg-[#f5edf7] hover:text-[#5a1b63]"
                  )}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_220px]">
            <div className="relative min-w-0">
              <Search
                className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-muted-foreground"
                aria-hidden="true"
              />
              <Input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search by name, email, organization, topic, or message..."
                className="pl-9"
              />
            </div>
            <div className="min-w-0 sm:w-52">
              <label htmlFor="inquiry-topic-filter" className="sr-only">
                Filter by topic
              </label>
              <SearchableSelect
                id="inquiry-topic-filter"
                ariaLabel="Filter by topic"
                value={topicFilter}
                clearValue="all"
                onChange={(val) => setTopicFilter(val || "all")}
                placeholder="All Topics"
                options={[
                  { value: "all", label: "All Topics" },
                  ...availableTopics.map((topic) => ({
                    value: topic,
                    label: topic,
                  })),
                ]}
              />
            </div>
          </div>
        </CardContent>
      </Card>

      {errorMessage && (
        <div
          role="alert"
          className="rounded-md border border-[#ba0c2f]/35 bg-[#ba0c2f]/10 px-4 py-3 text-sm font-medium text-[#ba0c2f]"
        >
          {errorMessage}
        </div>
      )}

      {/* Inquiries list */}
      {items.length === 0 ? (
        <EmptyState
          icon={<Mail className="h-5 w-5" aria-hidden="true" />}
          title="No contact inquiries yet"
          description="Submissions sent through the public IEEE EMBS website contact form will appear here for Master Admin review."
        />
      ) : filteredItems.length === 0 ? (
        <EmptyState
          icon={<Search className="h-5 w-5" aria-hidden="true" />}
          title="No matching inquiries"
          description="Try clearing the status filter, topic filter, or search query."
          action={
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setStatusFilter("all");
                setTopicFilter("all");
                setSearchQuery("");
              }}
            >
              Reset filters
            </Button>
          }
        />
      ) : (
        <div className="space-y-4">
          {filteredItems.map((item) => {
            const meta = STATUS_META[item.status];
            const isUpdating = pendingId === item.id;
            const replyHref = `mailto:${encodeURIComponent(item.email)}?subject=${encodeURIComponent(`Re: ${item.topic}`)}`;

            return (
              <Card key={item.id} className={cn("overflow-hidden", meta.cardClass)}>
                <CardContent className="space-y-4 p-4 sm:p-5">
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                    <div className="min-w-0 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="font-heading text-base font-bold text-[#002855] break-words">
                          {item.name}
                        </h2>
                        <span
                          className={cn(
                            "inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold",
                            meta.badgeClass
                          )}
                        >
                          {meta.label}
                        </span>
                        <span className="inline-flex items-center gap-1 rounded-full border border-border bg-muted/50 px-2.5 py-0.5 text-xs font-medium text-foreground/85">
                          <Tag className="h-3 w-3 shrink-0" aria-hidden="true" />
                          <span className="truncate">{item.topic}</span>
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
                        <a
                          href={replyHref}
                          className="inline-flex min-w-0 items-center gap-1 font-medium text-[#00629b] hover:underline"
                        >
                          <Mail className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                          <span className="truncate">{item.email}</span>
                        </a>
                        {item.organization && (
                          <span className="inline-flex min-w-0 items-center gap-1 text-foreground/80">
                            <Building2
                              className="h-3.5 w-3.5 shrink-0 text-muted-foreground"
                              aria-hidden="true"
                            />
                            <span className="truncate">{item.organization}</span>
                          </span>
                        )}
                        <span className="inline-flex items-center gap-1">
                          <Clock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                          {formatDisplayDateTime(item.submittedAt)}
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="rounded-md border border-border bg-muted/25 p-3.5 text-sm leading-relaxed whitespace-pre-wrap break-words text-foreground">
                    {item.message}
                  </div>

                  <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3">
                    <a
                      href={replyHref}
                      className={cn(
                        buttonVariants({ variant: "outline", size: "sm" }),
                        "gap-1.5"
                      )}
                    >
                      <Reply className="h-3.5 w-3.5" aria-hidden="true" />
                      Reply via Email
                    </a>

                    {item.status !== "read" && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={isUpdating}
                        onClick={() => handleStatusChange(item.id, "read")}
                        className="gap-1.5"
                      >
                        <MailOpen className="h-3.5 w-3.5" aria-hidden="true" />
                        Mark as Read
                      </Button>
                    )}

                    {item.status !== "replied" && (
                      <Button
                        type="button"
                        size="sm"
                        disabled={isUpdating}
                        onClick={() => handleStatusChange(item.id, "replied")}
                        className="gap-1.5 bg-[#772583] text-white hover:bg-[#5a1b63]"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                        Mark as Replied
                      </Button>
                    )}

                    {item.status !== "new" && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={isUpdating}
                        onClick={() => handleStatusChange(item.id, "new")}
                        className="gap-1.5 text-muted-foreground hover:text-foreground"
                      >
                        <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                        Mark as New
                      </Button>
                    )}
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
