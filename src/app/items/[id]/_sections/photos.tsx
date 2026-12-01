import { deletePhotoAction, movePhotoFirstAction } from "@/app/actions";
import { ConfirmSubmit } from "@/components/client-bits";
import { PhotoPositionForm } from "@/components/PhotoPositionForm";
import { PhotoImage } from "@/components/PhotoImage";
import { PhotoUploadForm } from "@/components/PhotoUploadForm";
import { Badge, Section } from "@/components/ui";
import { formatPhotoBytes, PHOTO_MAX_EDGE, photoHref, PHOTOS_PER_ITEM } from "@/lib/domain/photo";
import type { ItemView } from "../view";

export function PhotosSection({ v }: { v: ItemView }) {
  const { item, photos } = v;
  const order = photos.map((p) => p.id);
  const remaining = PHOTOS_PER_ITEM - photos.length;

  return (
    <Section
      id="photos"
      title="사진"
      aside={
        <span className="text-sm text-stone-600" data-testid="photo-count">
          {photos.length}/{PHOTOS_PER_ITEM}장
        </span>
      }
    >
      <p className="text-sm text-stone-700">
        사진은 이 컴퓨터의 DB 파일에만 저장합니다. 저장할 때 사진에 들어 있는 촬영 위치(GPS)·기기 정보·촬영 시각을 지우고, 긴 변{" "}
        {PHOTO_MAX_EDGE.toLocaleString("ko-KR")}px 이하의 JPEG로 줄입니다(내 원본 파일은 그대로). 판매글에 올릴 사진은 여기서 내려받아 쓰면
        위치 정보가 따라가지 않습니다. 맨 앞 사진이 목록에 보이는 대표 사진입니다.
      </p>
      {photos.length > 0 ? (
        <ul className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4" data-testid="photo-list">
          {photos.map((p, i) => (
            <li key={p.id} className="min-w-0 rounded-md border border-stone-200 p-2" data-testid={`photo-${p.id}`}>
              <a href={photoHref(item.id, p.id)} target="_blank" rel="noopener" className="block" title="원래 크기로 보기(새 탭)">
                <PhotoImage
                  src={photoHref(item.id, p.id, "thumb")}
                  width={p.thumbWidth}
                  height={p.thumbHeight}
                  alt={`${item.name} 사진 ${i + 1}`}
                  className="aspect-square w-full rounded bg-stone-100 object-contain"
                />
              </a>
              <p className="mt-1 text-xs text-stone-600">
                {p.width}×{p.height} · {formatPhotoBytes(p.byteSize)}
              </p>
              <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                {i === 0 ? (
                  <Badge tone="teal">대표 사진</Badge>
                ) : (
                  <form action={movePhotoFirstAction}>
                    <input type="hidden" name="itemId" value={item.id} />
                    <input type="hidden" name="photoId" value={p.id} />
                    <button type="submit" className="btn px-2 py-0.5 text-xs">
                      대표 사진으로
                    </button>
                  </form>
                )}
                <a href={photoHref(item.id, p.id, "download")} download className="btn px-2 py-0.5 text-xs">
                  내려받기
                </a>
                <form action={deletePhotoAction}>
                  <input type="hidden" name="itemId" value={item.id} />
                  <input type="hidden" name="photoId" value={p.id} />
                  <ConfirmSubmit className="btn-danger px-2 py-0.5 text-xs" message="이 사진을 지웁니다. 되돌릴 수 없습니다(내 원본 파일은 그대로입니다). 지울까요?">
                    삭제
                  </ConfirmSubmit>
                </form>
              </div>
              {photos.length > 1 ? <PhotoPositionForm itemId={item.id} photoId={p.id} position={i + 1} order={order} /> : null}
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-2 text-sm text-stone-600">아직 사진이 없습니다.</p>
      )}
      <PhotoUploadForm itemId={item.id} remaining={remaining} />
    </Section>
  );
}
