import { buildListingDraft, listingCopyText, resolveListingPrice, type ListingCopyTarget } from "../domain/listing";
import { renderTemplate } from "../domain/listing-template";
import type { Db } from "./client";
import { getItem, getPrice, getTemplate, listScenarios } from "./repo";
import type { Item } from "./schema";

export function readListingPrice(db: Db, item: Item, today: string) {
  return resolveListingPrice(item, listScenarios(db, item.id), (id) => {
    const basis = getPrice(db, item.id, id);
    return basis?.isDemo === item.isDemo ? basis : undefined;
  }, today);
}

export type ListingCopyCheck = { kind: "current"; text: string } | { kind: "changed" | "unavailable" };

/** 미리보기와 지금의 공개용 문구가 완전히 같을 때만 복사할 문구를 돌려준다. */
export function checkListingCopy(
  db: Db,
  demo: boolean,
  itemId: number,
  target: ListingCopyTarget,
  shownText: string,
  today: string,
): ListingCopyCheck {
  if (!Number.isSafeInteger(itemId) || itemId <= 0 || typeof shownText !== "string" || shownText === "") return { kind: "unavailable" };
  return db.transaction((tx) => {
    const item = getItem(tx, demo, itemId);
    if (!item) return { kind: "unavailable" };

    let text: string;
    if (target === "title" || target === "full" || target === "compact") {
      const price = target === "title" ? null : readListingPrice(tx, item, today).amount;
      text = listingCopyText(buildListingDraft(item, price), target);
    } else {
      if (!Number.isSafeInteger(target) || target <= 0) return { kind: "unavailable" };
      const template = getTemplate(tx, demo, target);
      if (!template) return { kind: "unavailable" };
      text = renderTemplate(template.body, item, readListingPrice(tx, item, today).amount).text;
    }
    return text === shownText ? { kind: "current", text } : { kind: "changed" };
  });
}
