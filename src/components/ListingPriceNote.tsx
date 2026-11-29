import Link from "next/link";
import type { ListingPrice } from "@/lib/domain/listing";
import { BASIS_ISSUE_LABEL } from "@/lib/domain/scenario";

const issueLabels = { ...BASIS_ISSUE_LABEL, CHOSEN_SCENARIO_MISSING: "선택한 개인 판매 계산이 없어졌습니다." };

export function ListingPriceNote({ price, itemHref = "" }: { price: ListingPrice; itemHref?: string }) {
  if (price.kind === "stale") {
    const missingSelection = price.issues.includes("CHOSEN_SCENARIO_MISSING");
    return (
      <p className="warn mt-2" data-testid="listing-price-warning">
        판매글에 가격을 넣지 않았습니다. {price.issues.map((issue) => issueLabels[issue]).join(" ")}{" "}
        <Link href={`${itemHref}${missingSelection ? "#choose" : "#net"}`} className="underline">
          {missingSelection ? "판매 방법 선택" : "실수령액 계산 확인"}
        </Link>
      </p>
    );
  }
  if (price.kind === "valid" && price.changedSinceChoice) {
    return (
      <p className="notice mt-2" data-testid="listing-price-updated">
        판매글 가격은 지금 저장된 계산을 따릅니다. 판매 방법을 선택했을 때의 금액과 다릅니다.
      </p>
    );
  }
  return null;
}
