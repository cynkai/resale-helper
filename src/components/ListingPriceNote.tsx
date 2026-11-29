import Link from "next/link";
import type { ListingPrice } from "@/lib/domain/listing";
import { BASIS_ISSUE_LABEL } from "@/lib/domain/scenario";

export function ListingPriceNote({ price, calculationHref }: { price: ListingPrice; calculationHref: string }) {
  if (price.kind === "stale") {
    return (
      <p className="warn mt-2" data-testid="listing-price-warning">
        판매글에 가격을 넣지 않았습니다. {price.issues.map((issue) => BASIS_ISSUE_LABEL[issue]).join(" ")}{" "}
        <Link href={calculationHref} className="underline">실수령액 계산 확인</Link>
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
