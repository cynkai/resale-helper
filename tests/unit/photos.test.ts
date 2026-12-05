import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import type Database from "better-sqlite3";
import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDb, type Db } from "@/lib/db/client";
import { dataStats } from "@/lib/db/health";
import { deletePhoto, getPhotoContent, insertPhoto, listPhotos, movePhotoToPosition } from "@/lib/db/photos";
import {
  clearDemo,
  createItem,
  duplicateItem,
  listFullExportSources,
  listItems,
  listTrashedItems,
  purgeItem,
  restoreItem,
  trashItem,
} from "@/lib/db/repo";
import { buildFullExport } from "@/lib/domain/full-export";
import type { ValidItemInput } from "@/lib/domain/item-input";
import { PHOTOS_PER_ITEM } from "@/lib/domain/photo";
import { processPhoto, type ProcessedPhoto } from "@/lib/photos/process";

const input = (name: string): ValidItemInput => ({
  category: "CONSOLE",
  status: "OWNED",
  name,
  identifier: null,
  condition: "GOOD",
  defects: null,
  components: null,
  memo: null,
  author: null,
  publisher: null,
  edition: null,
  hasWriting: "UNKNOWN",
  hasUnderline: "UNKNOWN",
  hasDamage: "UNKNOWN",
  hasSupplement: "UNKNOWN",
});

/** 저장 계층만 보는 테스트용 사진(내용은 서로 다른 JPEG 서명 바이트). */
function fakePhoto(tag: string): ProcessedPhoto {
  const data = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.from(`full-${tag}`)]);
  const thumb = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.from(`thumb-${tag}`)]);
  return { data, thumb, width: 40, height: 30, thumbWidth: 20, thumbHeight: 15, sha256: createHash("sha256").update(data).digest("hex") };
}

function save(isDemo: boolean, itemId: number, tag: string): number {
  const r = insertPhoto(db, isDemo, itemId, fakePhoto(tag));
  if (!r.ok) throw new Error(r.reason);
  return r.id;
}

let tmpDir: string;
let db: Db;
let sqlite: Database.Database;
let close: () => void;
beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "resale-photos-"));
  ({ db, sqlite, close } = openDb(path.join(tmpDir, "t.db")));
});
afterEach(() => {
  try {
    close();
  } catch {}
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe("물건 사진 저장", () => {
  it("올린 순서대로 붙이고, 고른 사진을 대표 사진(맨 앞)으로 옮긴다", () => {
    const item = createItem(db, false, input("게임기"));
    const [a, b, c] = ["a", "b", "c"].map((tag) => save(false, item, tag));
    expect(listPhotos(db, item).map((p) => p.id)).toEqual([a, b, c]);
    expect(listItems(db, false)[0]!.coverPhotoId).toBe(a);

    expect(movePhotoToPosition(db, false, item, c!, 1, [a, b, c].join(","))).toBe(true);
    expect(listPhotos(db, item).map((p) => p.id)).toEqual([c, a, b]);
    expect(listItems(db, false)[0]!.coverPhotoId).toBe(c);
    // 이미 맨 앞이면 그대로, 없는 사진이면 false
    expect(movePhotoToPosition(db, false, item, c!, 1, [c, a, b].join(","))).toBe(true);
    expect(movePhotoToPosition(db, false, item, 999, 1, [c, a, b].join(","))).toBe(false);
    // 새로 올린 사진은 맨 뒤
    const d = save(false, item, "d");
    expect(listPhotos(db, item).map((p) => p.id)).toEqual([c, a, b, d]);

    expect(deletePhoto(db, false, item, a!)).toBe(true);
    expect(deletePhoto(db, false, item, a!)).toBe(false);
    expect(listPhotos(db, item).map((p) => p.id)).toEqual([c, b, d]);
  });

  it("고른 자리로 옮기고 오래된 순서·잘못된 자리·다른 모드·휴지통에서는 변경하지 않는다", () => {
    const item = createItem(db, false, input("사진 순서"));
    const a = save(false, item, "a");
    const b = save(false, item, "b");
    const c = save(false, item, "c");
    const order = () => listPhotos(db, item).map(photo => photo.id);
    const original = order().join(",");
    expect(movePhotoToPosition(db, true, item, a, 3, original)).toBe(false);
    expect(movePhotoToPosition(db, false, item, a, 4, original)).toBe(false);
    expect(movePhotoToPosition(db, false, item, a, 3, original)).toBe(true);
    expect(order()).toEqual([b, c, a]);
    expect(movePhotoToPosition(db, false, item, b, 2, original)).toBe(false);
    const current = order().join(",");
    trashItem(db, false, item);
    expect(movePhotoToPosition(db, false, item, a, 1, current)).toBe(false);
    restoreItem(db, false, item);
    expect(order()).toEqual([b, c, a]);
    expect(listItems(db, false)[0]!.coverPhotoId).toBe(b);
  });

  it("같은 사진은 한 번만 저장하고, 물건마다 장수 한도를 지킨다", () => {
    const item = createItem(db, false, input("사진 많은 물건"));
    const other = createItem(db, false, input("다른 물건"));
    save(false, item, "same");
    expect(insertPhoto(db, false, item, fakePhoto("same"))).toEqual({ ok: false, reason: "DUPLICATE" });
    // 다른 물건에는 같은 사진을 붙일 수 있다
    expect(insertPhoto(db, false, other, fakePhoto("same")).ok).toBe(true);

    for (let i = 1; i < PHOTOS_PER_ITEM; i++) save(false, item, `n${i}`);
    expect(listPhotos(db, item)).toHaveLength(PHOTOS_PER_ITEM);
    expect(insertPhoto(db, false, item, fakePhoto("over"))).toEqual({ ok: false, reason: "LIMIT" });
    expect(listPhotos(db, item)).toHaveLength(PHOTOS_PER_ITEM);
  });

  it("다른 모드나 휴지통에 있는 물건의 사진은 읽거나 바꾸지 못한다", () => {
    const real = createItem(db, false, input("실제 물건"));
    const demo = createItem(db, true, input("데모 물건"));
    const photo = save(false, real, "real");
    expect(getPhotoContent(db, false, real, photo, "full")?.bytes.subarray(3).toString()).toBe("full-real");
    expect(getPhotoContent(db, false, real, photo, "thumb")?.bytes.subarray(3).toString()).toBe("thumb-real");
    // 모드가 다르거나, 물건 번호가 사진과 맞지 않으면 없다
    expect(getPhotoContent(db, true, real, photo, "full")).toBeUndefined();
    expect(getPhotoContent(db, false, demo, photo, "full")).toBeUndefined();
    expect(insertPhoto(db, true, real, fakePhoto("x"))).toEqual({ ok: false, reason: "NOT_FOUND" });
    expect(deletePhoto(db, true, real, photo)).toBe(false);
    expect(deletePhoto(db, false, demo, photo)).toBe(false);
    expect(movePhotoToPosition(db, true, real, photo, 1, String(photo))).toBe(false);

    trashItem(db, false, real);
    expect(getPhotoContent(db, false, real, photo, "full")).toBeUndefined();
    expect(insertPhoto(db, false, real, fakePhoto("y"))).toEqual({ ok: false, reason: "NOT_FOUND" });
    expect(deletePhoto(db, false, real, photo)).toBe(false);
    expect(listTrashedItems(db, false)[0]!.photoCount).toBe(1);
    // 되살리면 사진도 돌아온다
    restoreItem(db, false, real);
    expect(getPhotoContent(db, false, real, photo, "full")).toBeDefined();
  });

  it("휴지통에서 물건을 완전히 지우거나 데모를 비우면 사진도 함께 지운다. 같은 물건 하나 더 등록은 사진을 베끼지 않는다", () => {
    const real = createItem(db, false, input("지울 물건"));
    const demo = createItem(db, true, input("데모 물건"));
    save(false, real, "r");
    save(true, demo, "d");
    const copy = duplicateItem(db, false, real)!;
    expect(listPhotos(db, copy)).toEqual([]);

    trashItem(db, false, real);
    const [row] = listTrashedItems(db, false);
    expect(purgeItem(db, false, real, row!.revision)).toBe(true);
    clearDemo(db);
    expect((sqlite.prepare("select count(*) as n from item_photos").get() as { n: number }).n).toBe(0);
  });
});

describe("사진과 다른 화면", () => {
  it("전체 내보내기에는 사진의 크기와 순서만 싣고, 내 자료 현황은 모드별 장수와 용량을 센다", async () => {
    const item = createItem(db, false, input("내보낼 물건"));
    const real = await processPhoto(await sharp({ create: { width: 64, height: 48, channels: 3, background: "#808080" } }).jpeg().toBuffer());
    if (!real.ok) throw new Error(real.error);
    expect(insertPhoto(db, false, item, real.photo).ok).toBe(true);
    save(false, item, "second");
    const trashed = createItem(db, false, input("휴지통 물건"));
    save(false, trashed, "trashed");
    trashItem(db, false, trashed);

    const out = buildFullExport({ demo: false, exportedDate: "2026-12-01", sources: listFullExportSources(db, false) });
    expect(out.items).toHaveLength(1);
    const photos = out.items[0]!.photos;
    expect(photos.map((p) => [p.width, p.height, p.bytes])).toEqual([
      [64, 48, real.photo.data.length],
      [40, 30, fakePhoto("second").data.length],
    ]);
    expect(JSON.stringify(out)).not.toContain(real.photo.data.toString("base64").slice(0, 40));
    expect(out.notes.some((n) => n.includes("photos"))).toBe(true);

    const stats = dataStats(sqlite, "/x.db", () => 0);
    const realStats = stats.modes.find((m) => !m.isDemo)!;
    expect(realStats.photos).toBe(2);
    expect(realStats.photoBytes).toBe(
      real.photo.data.length + real.photo.thumb.length + fakePhoto("second").data.length + fakePhoto("second").thumb.length,
    );
    expect(stats.modes.find((m) => m.isDemo)!.photos).toBe(0);
  });
});
