import Link from "next/link";
import { deletePostedPriceAction, setItemStatusAction } from "@/app/actions";
import { PostedPriceForm, ReviewedDeleteForm } from "@/components/client-bits";
import { ListingCopyArea, ListingCopyButton } from "@/components/ListingCopy";
import { ListingPriceNote } from "@/components/ListingPriceNote";
import { RenderedTemplateBody } from "@/components/RenderedTemplateBody";
import { Section } from "@/components/ui";
import { renderTemplate } from "@/lib/domain/listing-template";
import { charCount, listingCopyText } from "@/lib/domain/listing";
import { withInventoryList } from "@/lib/domain/next-step";
import { withPriceView } from "@/lib/domain/price-view";
import { postedPriceRevision } from "@/lib/db/repo";
import { formatMoney } from "@/lib/domain/money";
import { signed } from "./shared";
import type { ItemView } from "../view";

export function ListingSection({ v }: { v: ItemView }) {
  const { item, photos, today, channelNames, postedBreakEven, templates, posted, postedSummary, postedDelta, postedVsAsking, askingEligibleCount, listingPrice, draft } = v;

  return (
    <Section id="listing" step={4} title="판매글 초안">
      <p className="text-sm text-stone-700">
        입력한 사실만으로 만든 초안입니다. 입력하지 않은 내용은 쓰지 않았으니 복사한 뒤 직접 다듬어 주세요. 판매처에 자동으로 등록되지 않습니다.
      </p>
      <p className="mt-1 text-sm text-stone-700" data-testid="listing-photos">
        {photos.length > 0 ? (
          <>
            판매글에 올릴 사진 {photos.length}장은 <a href="#photos" className="underline">사진</a>에서 내려받으세요. 위치 정보를 지운 사진입니다.
          </>
        ) : (
          <>
            판매글에 쓸 사진은 <a href="#photos" className="underline">사진</a>에 모아 둘 수 있습니다.
          </>
        )}
      </p>
      <ListingPriceNote price={listingPrice} />
      {listingPrice.kind === "missing" ? (
        <p className="mt-2 text-sm text-stone-700">
          판매글에 사용할 개인 판매금액이 정해지지 않았습니다. <a href="#net" className="underline">실수령액 계산 확인</a>
        </p>
      ) : null}
      {draft.missing.length > 0 ? (
        <p className="warn mt-2">
          초안에 빠진 내용: {draft.missing.join(", ")}.{" "}
          <Link href={withInventoryList(`/items/${item.id}/edit`, v.listQuery)} className="underline">
            물건 정보에서 입력
          </Link>
          하면 반영됩니다.
        </p>
      ) : null}
      <ListingCopyArea>
        <div>
          <p className="mb-1 text-sm font-medium">
            제목 <span className="font-normal text-stone-600">({charCount(draft.title)}자)</span>
          </p>
          <p data-testid="draft-title" className="rounded-md border border-stone-300 bg-stone-50 px-3 py-2 text-sm">
            {draft.title}
          </p>
        </div>
        <div>
          <p className="mb-1 text-sm font-medium">
            본문 — 항목별 <span className="font-normal text-stone-600">({charCount(draft.body)}자)</span>
          </p>
          <pre data-testid="draft-body" className="whitespace-pre-wrap rounded-md border border-stone-300 bg-stone-50 px-3 py-2 font-sans text-sm">
            {draft.body}
          </pre>
        </div>
        <div className="flex flex-wrap gap-2">
          <ListingCopyButton itemId={item.id} target="title" text={listingCopyText(draft, "title")} label="제목 복사" />
          <ListingCopyButton itemId={item.id} target="full" text={listingCopyText(draft, "full")} label="제목+본문 복사" />
        </div>
        <div>
          <p className="mb-1 text-sm font-medium">
            본문 — 한 줄 <span className="font-normal text-stone-600">({charCount(draft.compact)}자)</span>
          </p>
          <p data-testid="draft-compact" className="rounded-md border border-stone-300 bg-stone-50 px-3 py-2 text-sm">
            {draft.compact}
          </p>
          <p className="mt-1 text-xs text-stone-600">
            같은 내용을 한 줄로 이은 것입니다(채팅이나 짧은 글용). 판매처마다 글자 수 제한이 다르니 글자 수를 보고 직접 줄여 주세요.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <ListingCopyButton itemId={item.id} target="compact" text={listingCopyText(draft, "compact")} label="한 줄 본문 복사" />
        </div>
        <div className="border-t border-stone-200 pt-3" data-testid="posted-prices">
          <p className="text-sm font-medium">내 판매글에 올린 가격</p>
          <p className="mt-1 text-xs text-stone-600">
            처음 가격과 최근 가격은 전체 기록에서 가져옵니다. 가격 변동은 같은 판매처의 직전 기록과 비교하며, 판매처를 비워 둔 기록은 따로 묶습니다.
            손익분기는 최근 판매처의 비용으로 비교합니다. 해당 계산이 없으면 판매처 이름 없는 기준 계산만 공통 비용으로 사용합니다.
          </p>
          {posted.length > 0 && item.status === "OWNED" ? (
            <form action={setItemStatusAction} className="mt-2 flex flex-wrap items-center gap-2 text-sm" data-testid="posted-status-hint">
              <input type="hidden" name="itemId" value={item.id} />
              <input type="hidden" name="status" value="LISTED" />
              <span className="text-stone-700">올린 가격을 적어 두었는데 상태는 ‘보유 중’입니다.</span>
              <button type="submit" className="btn px-2 py-0.5 text-xs">
                판매 중으로 표시
              </button>
            </form>
          ) : null}
          {posted.length > 0 ? (
            <>
              {postedSummary ? (
                <p className="mt-2 text-sm" data-testid="posted-summary">
                  처음 {formatMoney(postedSummary.first)} → 지금 {formatMoney(postedSummary.latest)} · 내린 횟수 {postedSummary.lowered}번, 올린 횟수{" "}
                  {postedSummary.raised}번
                  {postedBreakEven !== null
                    ? ` · 지금 가격은 손익분기 개인 판매금액(${formatMoney(postedBreakEven)})${
                        postedSummary.latest >= postedBreakEven ? " 이상" : "보다 낮음"
                      }`
                    : ""}
                </p>
              ) : null}
              {postedSummary ? (
                <p className="mt-1 text-sm text-stone-700" data-testid="posted-vs-asking">
                  {postedVsAsking
                    ? `비교에 포함된 판매 중 희망가 ${postedVsAsking.total}건 가운데 지금 가격보다 낮은 것 ${postedVsAsking.below}건, 같은 것 ${postedVsAsking.equal}건, 높은 것 ${postedVsAsking.above}건(가격 자료의 기준 기간 안). 다른 판매글이 그 가격에 팔렸다는 뜻은 아닙니다.`
                    : `비교에 포함된 판매 중 희망가가 ${askingEligibleCount}건이라 지금 가격과 견주지 않습니다(3건 이상일 때 견줍니다).`}
                </p>
              ) : null}
              <ul className="mt-2 divide-y divide-stone-200 text-sm">
                {posted.map((pp) => {
                  const d = postedDelta.get(pp.id) ?? null;
                  return (
                    <li id={`posted-${pp.id}`} key={pp.id} className="scroll-mt-4 flex flex-wrap items-center gap-2 py-1.5 target:bg-amber-50" data-testid={`posted-${pp.id}`}>
                      <span className="text-stone-600">{pp.postedDate}</span>
                      <strong>{formatMoney(pp.amount)}</strong>
                      {d !== null ? <span className="text-stone-700">({d === 0 ? "직전과 같음" : `직전보다 ${signed(d)}`})</span> : null}
                      {pp.channel ? <span className="text-stone-600">· {pp.channel}</span> : null}
                      {pp.memo ? <span className="text-stone-600">· {pp.memo}</span> : null}
                      <Link href={withPriceView(withInventoryList(`/items/${item.id}/posted/${pp.id}/edit`, v.listQuery), v)} className="btn ml-auto px-2 py-0.5 text-xs">
                        수정
                      </Link>
                      <ReviewedDeleteForm action={deletePostedPriceAction} field="postedPriceId" id={pp.id} itemId={item.id}
                        revision={postedPriceRevision(pp)} message="이 기록을 지울까요?" label="지우기" href={`#posted-${pp.id}`} />
                    </li>
                  );
                })}
              </ul>
            </>
          ) : null}
          <div className="mt-3">
            <PostedPriceForm itemId={item.id} today={today} channelNames={channelNames} />
          </div>
        </div>
        <div className="border-t border-stone-200 pt-3" data-testid="my-templates">
          <p className="text-sm font-medium">내 템플릿</p>
          {templates.length === 0 ? (
            <p className="mt-1 text-sm text-stone-600">
              자주 쓰는 판매글 틀을{" "}
              <Link href="/templates" className="underline">
                템플릿
              </Link>
              으로 만들어 두면 여기에서 이 물건의 정보로 채워 보여 줍니다.
            </p>
          ) : (
            <div className="mt-2 space-y-4">
              {templates.map((t) => {
                const r = renderTemplate(t.body, item, listingPrice.amount);
                return (
                  <div key={t.id} data-testid={`rendered-template-${t.id}`}>
                    <p className="mb-1 text-sm font-medium">
                      {t.name} <span className="font-normal text-stone-600">({charCount(r.text)}자)</span>
                    </p>
                    <RenderedTemplateBody rendered={r} stalePrice={listingPrice.kind === "stale"} />
                    {r.text ? (
                      <div className="mt-2">
                        <ListingCopyButton itemId={item.id} target={t.id} text={r.text} label={`‘${t.name}’ 복사`} />
                      </div>
                    ) : null}
                  </div>
                );
              })}
              <p className="text-xs text-stone-600">
                <Link href="/templates" className="underline">
                  템플릿 고치기
                </Link>
              </p>
            </div>
          )}
        </div>
      </ListingCopyArea>
    </Section>
  );
}
