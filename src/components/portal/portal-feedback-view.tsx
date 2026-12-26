import type { ComponentProps } from "react";
import { FeedbackList } from "@/components/data-display/feedback-list";

export interface PortalFeedbackViewProps {
  title?: string;
  items: ComponentProps<typeof FeedbackList>["items"];
}

export function PortalFeedbackView({
  title = "Feedback",
  items,
}: PortalFeedbackViewProps) {
  return (
    <div className="space-y-6">
      <div className="border-b border-border pb-4">
        <h1 className="font-heading text-2xl font-bold text-[#002855]">
          {title}
        </h1>
      </div>

      <FeedbackList items={items} />
    </div>
  );
}
