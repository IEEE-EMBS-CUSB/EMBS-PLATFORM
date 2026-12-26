import type { MembershipRole } from "@/lib/auth-helpers";

export const FILTER_SELECT_CLASS =
  "h-10 w-full min-w-0 max-w-full rounded-lg border border-border bg-white px-3 text-xs font-semibold text-[#002855] focus:outline-2 focus:outline-[#772583] sm:w-auto";

export const ROLE_LABELS: Record<MembershipRole, string> = {
  master_admin: "Master",
  director: "Director",
  hr_admin: "HR Admin",
  hr_member: "HR Member",
  committee_head: "Head",
  member: "Member",
  attendee: "Attendee",
};

export const TIER_BADGE_CLASSES: Record<string, string> = {
  Diamond: "bg-[#772583] text-white",
  Gold: "bg-[#ffc627] text-[#002855]",
  Silver: "bg-[#00629b] text-white",
  Bronze: "bg-[#007377] text-white",
  Member: "bg-[#ebf3f8] text-[#002855]",
};

export function formatTurnaround(hours: number | null): string {
  if (hours === null) return "—";
  if (hours < 24) return `${hours}h`;
  return `${Math.round((hours / 24) * 10) / 10}d`;
}

export function MeterBar({
  value,
  max = 100,
  color = "#772583",
  bgColor = "#e6ebf2",
}: {
  value: number;
  max?: number;
  color?: string;
  bgColor?: string;
}) {
  const pct = max > 0 ? Math.min(100, Math.max(0, (value / max) * 100)) : 0;
  return (
    <div
      className="h-2 w-full overflow-hidden rounded-full"
      style={{ backgroundColor: bgColor }}
    >
      <div
        className="h-full rounded-full transition-all duration-300"
        style={{ width: `${pct}%`, backgroundColor: color }}
      />
    </div>
  );
}

export function StackedSegmentBar({
  segments,
  total,
}: {
  segments: Array<{ key: string; label: string; count: number; color: string }>;
  total: number;
}) {
  if (total <= 0) {
    return <div className="h-3 w-full rounded-full bg-[#e6ebf2]" />;
  }
  return (
    <div className="flex h-3 w-full overflow-hidden rounded-full bg-[#e6ebf2]">
      {segments.map((seg) => {
        if (seg.count <= 0) return null;
        const pct = (seg.count / total) * 100;
        return (
          <div
            key={seg.key}
            title={`${seg.label}: ${seg.count}`}
            style={{ width: `${pct}%`, backgroundColor: seg.color }}
            className="h-full transition-all duration-300"
          />
        );
      })}
    </div>
  );
}
