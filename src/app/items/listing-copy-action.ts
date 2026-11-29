"use server";

import { getDb } from "@/lib/db/client";
import { checkListingCopy, type ListingCopyCheck } from "@/lib/db/listing-copy";
import type { ListingCopyTarget } from "@/lib/domain/listing";
import { isDemoMode } from "@/lib/mode";
import { todayYmd } from "@/lib/today";

export async function checkListingCopyAction(itemId: number, target: ListingCopyTarget, shownText: string): Promise<ListingCopyCheck> {
  return checkListingCopy(getDb(), await isDemoMode(), itemId, target, shownText, todayYmd());
}
