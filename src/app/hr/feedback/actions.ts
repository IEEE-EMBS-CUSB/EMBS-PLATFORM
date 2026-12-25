"use server";

import { revalidatePath } from "next/cache";
import { getActorContext, unauthorizedResult } from "@/lib/action-auth";
import {
  addHrFeedbackAsActor,
  deleteHrFeedbackAsActor,
  updateHrFeedbackAsActor,
  type AddHrFeedbackInput,
  type UpdateHrFeedbackInput,
} from "@/services/hr-ops/feedback.service";

function safeRevalidateFeedback() {
  try {
    revalidatePath("/hr", "layout");
    revalidatePath("/member", "layout");
    revalidatePath("/attendee", "layout");
    revalidatePath("/hr/feedback");
    revalidatePath("/hr/ledger");
    revalidatePath("/hr/publishing");
    revalidatePath("/member/feedback");
    revalidatePath("/member/performance");
    revalidatePath("/member");
    revalidatePath("/attendee/feedback");
    revalidatePath("/attendee/performance");
    revalidatePath("/attendee");
  } catch {
    // Outside Next.js request context
  }
}

export async function addHrFeedbackAction(input: AddHrFeedbackInput) {
  const actor = await getActorContext();
  if (!actor) return unauthorizedResult();
  const res = await addHrFeedbackAsActor(input, actor);
  if (res.ok) safeRevalidateFeedback();
  return res;
}

export async function updateHrFeedbackAction(input: UpdateHrFeedbackInput) {
  const actor = await getActorContext();
  if (!actor) return unauthorizedResult();
  const res = await updateHrFeedbackAsActor(input, actor);
  if (res.ok) safeRevalidateFeedback();
  return res;
}

export async function deleteHrFeedbackAction(feedbackId: string) {
  const actor = await getActorContext();
  if (!actor) return unauthorizedResult();
  const res = await deleteHrFeedbackAsActor(feedbackId, actor);
  if (res.ok) safeRevalidateFeedback();
  return res;
}
