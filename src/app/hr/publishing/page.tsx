import { AudienceSwitcherBar } from "@/components/hr/audience-switcher-bar";
import {
  LeaderboardPublisherView,
  type SnapshotDisplayData,
} from "@/components/hr/leaderboard-publisher-view";
import { resolveActiveHrAudience } from "@/lib/hr-audience";
import { requireHrModule } from "@/lib/portal-guards";
import { pickDefaultPublishingMonth } from "@/lib/publishing-state";
import { formatMonthInCairo } from "@/services/hr-ops/helpers";
import {
  getPublishingMonthOptions,
  getSnapshotForPublishingPage,
} from "@/services/hr-ops/publishing.service";
import {
  loadPublishingSnapshotAction,
  publishMonthlySnapshotAction,
} from "./actions";

export default async function HrPublishingPage({
  searchParams,
}: {
  searchParams?: Promise<{ audience?: string }>;
}) {
  const { profile } = await requireHrModule("publishing");
  const resolvedParams = searchParams ? await searchParams : {};
  const { audience, canSwitch } = resolveActiveHrAudience(
    profile,
    resolvedParams.audience
  );

  const currentMonth = formatMonthInCairo(new Date());
  const monthOptions = await getPublishingMonthOptions(undefined, audience);
  const availableMonths =
    monthOptions.length > 0
      ? monthOptions.map((o) => o.month)
      : [currentMonth];
  const monthStatuses: Record<string, "draft" | "published"> =
    Object.fromEntries(monthOptions.map((o) => [o.month, o.status]));
  const defaultMonth = pickDefaultPublishingMonth(monthOptions, currentMonth);
  const draft = await getSnapshotForPublishingPage(defaultMonth, audience);

  const snapshot: SnapshotDisplayData = draft
    ? {
        month: draft.month,
        status: draft.status,
        publishedAt: draft.publishedAt,
        publishedByName: draft.publishedByName,
        committeeEntries: draft.committeeEntries,
      }
    : {
        month: defaultMonth,
        status: "draft",
        committeeEntries: {},
      };

  const handlePublish = async (month: string) => {
    "use server";
    return publishMonthlySnapshotAction(month, audience);
  };

  const handleLoadMonth = async (month: string) => {
    "use server";
    return loadPublishingSnapshotAction(month, audience);
  };

  return (
    <div>
      <AudienceSwitcherBar audience={audience} canSwitch={canSwitch} />
      <LeaderboardPublisherView
        key={audience}
        snapshot={snapshot}
        availableMonths={availableMonths}
        monthStatuses={monthStatuses}
        currentMonth={currentMonth}
        onPublish={handlePublish}
        onLoadMonth={handleLoadMonth}
      />
    </div>
  );
}
