"use server";

import { revalidatePath } from "next/cache";
import { getActorContext, unauthorizedResult } from "@/lib/action-auth";
import {
  addManualLedgerEntryAsActor,
  deleteManualLedgerEntryAsActor,
  updateManualLedgerEntryAsActor,
} from "@/services/hr-ops/ledger.service";

function safeRevalidateLedger() {
  try {
    revalidatePath("/hr/ledger");
    revalidatePath("/hr/publishing");
    revalidatePath("/member");
    revalidatePath("/member/performance");
    revalidatePath("/attendee");
    revalidatePath("/attendee/performance");
  } catch {
    // Outside Next.js request context
  }
}

export async function addManualLedgerEntryAction(input: {
  membershipId: string;
  points: number;
  month: string;
  reason: string;
}) {
  const actor = await getActorContext();
  if (!actor) return unauthorizedResult();
  const res = await addManualLedgerEntryAsActor(input, actor);
  if (res.ok) safeRevalidateLedger();
  return res;
}

export async function updateManualLedgerEntryAction(input: {
  entryId: string;
  points: number;
  month: string;
  reason: string;
}) {
  const actor = await getActorContext();
  if (!actor) return unauthorizedResult();
  const res = await updateManualLedgerEntryAsActor(input, actor);
  if (res.ok) safeRevalidateLedger();
  return res;
}

export async function deleteManualLedgerEntryAction(entryId: string) {
  const actor = await getActorContext();
  if (!actor) return unauthorizedResult();
  const res = await deleteManualLedgerEntryAsActor(entryId, actor);
  if (res.ok) safeRevalidateLedger();
  return res;
}
