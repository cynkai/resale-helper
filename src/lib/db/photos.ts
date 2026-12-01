// 물건 사진의 데이터 접근. 사진은 물건을 따라 데모 여부와 휴지통이 정해지므로,
// 사진을 읽고 바꾸는 모든 곳이 "그 모드의 살아 있는 물건"인지 함께 확인한다.

import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import type { Db } from "./client";
import { itemPhotos, items, type ItemPhoto } from "./schema";
import { PHOTOS_PER_ITEM } from "../domain/photo";
import type { ProcessedPhoto } from "../photos/process";

/** 큰 값(사진 자체)을 빼고 읽는 열. */
const META = {
  id: itemPhotos.id,
  itemId: itemPhotos.itemId,
  position: itemPhotos.position,
  width: itemPhotos.width,
  height: itemPhotos.height,
  byteSize: itemPhotos.byteSize,
  thumbWidth: itemPhotos.thumbWidth,
  thumbHeight: itemPhotos.thumbHeight,
  sha256: itemPhotos.sha256,
  createdAt: itemPhotos.createdAt,
};

const ORDER = [asc(itemPhotos.position), asc(itemPhotos.id)];

const liveItem = (isDemo: boolean, itemId: number) =>
  and(eq(items.id, itemId), eq(items.isDemo, isDemo), isNull(items.deletedAt))!;

function hasLiveItem(db: Db, isDemo: boolean, itemId: number): boolean {
  return db.select({ id: items.id }).from(items).where(liveItem(isDemo, itemId)).get() !== undefined;
}

/** 물건의 사진(맨 앞이 대표 사진). 물건이 그 모드에 살아 있는지는 부르는 쪽이 이미 확인했다. */
export function listPhotos(db: Db, itemId: number): ItemPhoto[] {
  return db.select(META).from(itemPhotos).where(eq(itemPhotos.itemId, itemId)).orderBy(...ORDER).all();
}

export type InsertPhotoResult = { ok: true; id: number; full: boolean } | { ok: false; reason: "NOT_FOUND" | "DUPLICATE" | "LIMIT" };

/** 사진을 맨 뒤에 붙인다. 같은 사진이 이미 있거나 장수 한도에 닿았으면 저장하지 않는다. */
export function insertPhoto(db: Db, isDemo: boolean, itemId: number, photo: ProcessedPhoto): InsertPhotoResult {
  return db.transaction((tx): InsertPhotoResult => {
    if (!hasLiveItem(tx, isDemo, itemId)) return { ok: false, reason: "NOT_FOUND" };
    const same = tx
      .select({ id: itemPhotos.id })
      .from(itemPhotos)
      .where(and(eq(itemPhotos.itemId, itemId), eq(itemPhotos.sha256, photo.sha256)))
      .get();
    if (same) return { ok: false, reason: "DUPLICATE" };
    const { n, last } = tx
      .select({ n: sql<number>`count(*)`, last: sql<number | null>`max(${itemPhotos.position})` })
      .from(itemPhotos)
      .where(eq(itemPhotos.itemId, itemId))
      .get()!;
    if (n >= PHOTOS_PER_ITEM) return { ok: false, reason: "LIMIT" };
    const { id } = tx
      .insert(itemPhotos)
      .values({
        itemId,
        position: (last ?? 0) + 1,
        width: photo.width,
        height: photo.height,
        byteSize: photo.data.length,
        thumbWidth: photo.thumbWidth,
        thumbHeight: photo.thumbHeight,
        sha256: photo.sha256,
        thumb: photo.thumb,
        data: photo.data,
      })
      .returning({ id: itemPhotos.id })
      .get();
    return { ok: true, id, full: n + 1 === PHOTOS_PER_ITEM };
  }, { behavior: "immediate" });
}

/** 사진 내용. 다른 모드의 물건이나 휴지통에 있는 물건의 사진은 돌려주지 않는다. */
export function getPhotoContent(
  db: Db,
  isDemo: boolean,
  itemId: number,
  photoId: number,
  variant: "full" | "thumb",
): { bytes: Buffer; sha256: string } | undefined {
  return db
    .select({ bytes: variant === "thumb" ? itemPhotos.thumb : itemPhotos.data, sha256: itemPhotos.sha256 })
    .from(itemPhotos)
    .innerJoin(items, eq(items.id, itemPhotos.itemId))
    .where(and(eq(itemPhotos.id, photoId), eq(itemPhotos.itemId, itemId), liveItem(isDemo, itemId)))
    .get();
}

/** 사진 한 장을 지운다(되돌릴 수 없음). 지운 것이 있으면 true. */
export function deletePhoto(db: Db, isDemo: boolean, itemId: number, photoId: number): boolean {
  const owner = db.select({ id: items.id }).from(items).where(liveItem(isDemo, itemId));
  return (
    db
      .delete(itemPhotos)
      .where(and(eq(itemPhotos.id, photoId), eq(itemPhotos.itemId, itemId), inArray(itemPhotos.itemId, owner)))
      .run().changes === 1
  );
}

/** 사진을 맨 앞(대표 사진)으로 옮긴다. 나머지 순서는 그대로다. 옮길 사진이 없으면 false. */
export function movePhotoFirst(db: Db, isDemo: boolean, itemId: number, photoId: number): boolean {
  return db.transaction((tx) => {
    if (!hasLiveItem(tx, isDemo, itemId)) return false;
    const photos = tx.select({ id: itemPhotos.id, position: itemPhotos.position }).from(itemPhotos).where(eq(itemPhotos.itemId, itemId)).orderBy(...ORDER).all();
    if (!photos.some((p) => p.id === photoId)) return false;
    if (photos[0]!.id === photoId) return true;
    tx.update(itemPhotos).set({ position: photos[0]!.position - 1 }).where(eq(itemPhotos.id, photoId)).run();
    return true;
  }, { behavior: "immediate" });
}

/** 화면에서 본 순서와 같을 때만 사진 한 장을 지정한 자리로 옮긴다. */
export function movePhotoToPosition(db: Db, isDemo: boolean, itemId: number, photoId: number, position: number, expectedOrder: string): boolean {
  return db.transaction((tx) => {
    if (!hasLiveItem(tx, isDemo, itemId)) return false;
    const photos = tx.select({ id: itemPhotos.id, position: itemPhotos.position })
      .from(itemPhotos).where(eq(itemPhotos.itemId, itemId)).orderBy(...ORDER).all();
    const from = photos.findIndex((p) => p.id === photoId);
    if (from < 0 || !Number.isInteger(position) || position < 1 || position > photos.length) return false;
    if (photos.map((p) => p.id).join(",") !== expectedOrder) return false;
    if (from === position - 1) return true;
    const [moved] = photos.splice(from, 1);
    photos.splice(position - 1, 0, moved!);
    for (const [index, photo] of photos.entries()) {
      if (photo.position !== index + 1) {
        tx.update(itemPhotos).set({ position: index + 1 }).where(eq(itemPhotos.id, photo.id)).run();
      }
    }
    return true;
  }, { behavior: "immediate" });
}

/** 현재 모드의 살아 있는 물건마다 사진(순서대로). 전체 내보내기용이며 사진 자체는 읽지 않는다. */
export function listPhotosByItem(db: Db, isDemo: boolean): Map<number, ItemPhoto[]> {
  const rows = db
    .select(META)
    .from(itemPhotos)
    .innerJoin(items, eq(items.id, itemPhotos.itemId))
    .where(and(eq(items.isDemo, isDemo), isNull(items.deletedAt)))
    .orderBy(asc(itemPhotos.itemId), ...ORDER)
    .all();
  const map = new Map<number, ItemPhoto[]>();
  for (const row of rows) {
    const list = map.get(row.itemId);
    if (list) list.push(row);
    else map.set(row.itemId, [row]);
  }
  return map;
}
