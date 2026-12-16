"use server";

import { revalidatePath } from "next/cache";
import { getActorContext, unauthorizedResult } from "@/lib/action-auth";
import {
  updateContactInquiryStatusAsActor,
  type UpdateContactInquiryStatusInput,
} from "@/services/hr-ops/inquiries.service";

export type { UpdateContactInquiryStatusInput };

function safeRevalidate() {
  try {
    revalidatePath("/hr/inquiries");
    revalidatePath("/hr");
  } catch {
    // Outside Next.js request context
  }
}

export async function updateContactInquiryStatusAction(
  input: UpdateContactInquiryStatusInput
) {
  const actor = await getActorContext();
  if (!actor) return unauthorizedResult();
  const res = await updateContactInquiryStatusAsActor(input, actor);
  if (res.ok) safeRevalidate();
  return res;
}
