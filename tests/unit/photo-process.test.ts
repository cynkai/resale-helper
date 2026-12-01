import zlib from "node:zlib";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { PHOTO_MAX_BYTES, PHOTO_MAX_EDGE, PHOTO_THUMB_EDGE, sniffPhoto } from "@/lib/domain/photo";
import { processPhoto } from "@/lib/photos/process";

/** 가로로 찍힌 픽셀에 "오른쪽으로 90도 돌려 보라"(6)는 EXIF 방향과 촬영 위치·기기 정보를 붙인 휴대전화 사진. */
async function phoneJpeg(width: number, height: number) {
  return sharp({ create: { width, height, channels: 3, background: "#3366cc" } })
    .jpeg({ quality: 90 })
    .withExif({
      IFD0: { Make: "TestPhoneMaker", Model: "TP-1", Software: "SecretOS 1.0" },
      IFD3: { GPSLatitudeRef: "N", GPSLatitude: "37/1 33/1 0/1", GPSLongitudeRef: "E", GPSLongitude: "126/1 58/1 0/1" },
    })
    .withMetadata({ orientation: 6 })
    .toBuffer();
}

/** EXIF 안에 GPS IFD를 가리키는 태그(0x8825)가 있는지. */
function hasGpsPointer(exif: Buffer | undefined): boolean {
  return !!exif && (exif.includes(Buffer.from([0x88, 0x25])) || exif.includes(Buffer.from([0x25, 0x88])));
}

function pngChunk(type: string, data: Buffer) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(zlib.crc32(body) >>> 0);
  return Buffer.concat([length, body, crc]);
}

describe("사진 형식 가리기", () => {
  it("파일 앞부분의 서명으로만 판단한다", async () => {
    expect(sniffPhoto(await sharp({ create: { width: 2, height: 2, channels: 3, background: "#000" } }).jpeg().toBuffer())).toBe("jpeg");
    expect(sniffPhoto(await sharp({ create: { width: 2, height: 2, channels: 4, background: "#0000" } }).png().toBuffer())).toBe("png");
    expect(sniffPhoto(await sharp({ create: { width: 2, height: 2, channels: 3, background: "#000" } }).webp().toBuffer())).toBe("webp");
    expect(sniffPhoto(Buffer.from("\0\0\0\x18ftypheic\0\0\0\0mif1heic", "latin1"))).toBe("heic");
    expect(sniffPhoto(Buffer.from("\0\0\0\x1cftypavif\0\0\0\0avifmif1", "latin1"))).toBe("other");
    expect(sniffPhoto(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>'))).toBe("other");
    expect(sniffPhoto(Buffer.from([0xff, 0xd8]))).toBe("other");
  });
});

describe("사진 변환", () => {
  it("EXIF 방향대로 돌린 뒤 촬영 위치·기기 정보를 모두 지운 JPEG로 저장한다", async () => {
    const input = await phoneJpeg(300, 200);
    const before = await sharp(input).metadata();
    expect(before.orientation).toBe(6);
    expect(hasGpsPointer(before.exif)).toBe(true);
    expect(input.includes(Buffer.from("TestPhoneMaker"))).toBe(true);

    const r = await processPhoto(input);
    if (!r.ok) throw new Error(r.error);
    const { photo } = r;
    // 세로 사진으로 돌아간 픽셀
    expect([photo.width, photo.height]).toEqual([200, 300]);
    const after = await sharp(photo.data).metadata();
    expect(after.format).toBe("jpeg");
    expect([after.width, after.height]).toEqual([200, 300]);
    expect(after.exif).toBeUndefined();
    expect(after.xmp).toBeUndefined();
    expect(after.iptc).toBeUndefined();
    expect(after.icc).toBeUndefined();
    expect(after.orientation).toBeUndefined();
    for (const secret of ["TestPhoneMaker", "TP-1", "SecretOS", "Exif"]) {
      expect(photo.data.includes(Buffer.from(secret))).toBe(false);
      expect(photo.thumb.includes(Buffer.from(secret))).toBe(false);
    }
    expect(photo.sha256).toMatch(/^[0-9a-f]{64}$/);
    // 같은 원본은 같은 결과(두 번 올린 사진을 알아본다)
    const again = await processPhoto(input);
    expect(again.ok && again.photo.sha256).toBe(photo.sha256);
  });

  it("긴 변을 줄이고 작은 사진은 키우지 않는다. 작은 사진(목록용)도 만든다", async () => {
    const big = await sharp({ create: { width: 5000, height: 3000, channels: 3, background: "#123456" } }).jpeg().toBuffer();
    const r = await processPhoto(big);
    if (!r.ok) throw new Error(r.error);
    expect([r.photo.width, r.photo.height]).toEqual([PHOTO_MAX_EDGE, 1229]);
    expect([r.photo.thumbWidth, r.photo.thumbHeight]).toEqual([PHOTO_THUMB_EDGE, 240]);
    expect((await sharp(r.photo.thumb).metadata()).format).toBe("jpeg");

    const small = await sharp({ create: { width: 120, height: 90, channels: 3, background: "#abcdef" } }).png().toBuffer();
    const s = await processPhoto(small);
    if (!s.ok) throw new Error(s.error);
    expect([s.photo.width, s.photo.height, s.photo.thumbWidth, s.photo.thumbHeight]).toEqual([120, 90, 120, 90]);
  });

  it("투명한 PNG·WebP도 받아 흰 바탕의 JPEG로 바꾼다", async () => {
    const png = await sharp({ create: { width: 50, height: 40, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).png().toBuffer();
    const r = await processPhoto(png);
    if (!r.ok) throw new Error(r.error);
    const stats = await sharp(r.photo.data).stats();
    expect(stats.channels.map((c) => Math.round(c.mean))).toEqual([255, 255, 255]);

    const webp = await sharp({ create: { width: 60, height: 30, channels: 3, background: "#00ff00" } }).webp().withExif({ IFD0: { Make: "WebpMaker" } }).toBuffer();
    const w = await processPhoto(webp);
    if (!w.ok) throw new Error(w.error);
    expect((await sharp(w.photo.data).metadata()).format).toBe("jpeg");
    expect(w.photo.data.includes(Buffer.from("WebpMaker"))).toBe(false);
  });

  it("받지 않는 형식과 읽을 수 없는 파일은 이유와 함께 거절한다", async () => {
    expect(await processPhoto(new Uint8Array())).toEqual({ ok: false, error: "EMPTY" });
    expect(await processPhoto(new Uint8Array(PHOTO_MAX_BYTES + 1))).toEqual({ ok: false, error: "TOO_LARGE" });
    expect(await processPhoto(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>'))).toEqual({ ok: false, error: "UNSUPPORTED" });
    expect(await processPhoto(Buffer.from("\0\0\0\x18ftypheic\0\0\0\0mif1heic", "latin1"))).toEqual({ ok: false, error: "HEIC" });
    const gif = await sharp({ create: { width: 4, height: 4, channels: 3, background: "#000" } }).gif().toBuffer();
    expect(await processPhoto(gif)).toEqual({ ok: false, error: "UNSUPPORTED" });

    // 끝까지 저장되지 않은 JPEG
    const jpeg = await sharp({ create: { width: 800, height: 600, channels: 3, background: "#aa5500" } }).jpeg().toBuffer();
    expect(await processPhoto(jpeg.subarray(0, Math.floor(jpeg.length / 2)))).toEqual({ ok: false, error: "UNREADABLE" });
    // JPEG 서명만 맞고 내용이 없는 파일
    expect(await processPhoto(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0]))).toEqual({ ok: false, error: "UNREADABLE" });
  });

  it("머리말의 화소 수가 한도를 넘으면 풀어 보기 전에 거절한다", async () => {
    // 12000×12000(1억 4400만 화소)이라고 적었지만 실제 그림 자료는 거의 없는 PNG
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(12000, 0);
    ihdr.writeUInt32BE(12000, 4);
    ihdr[8] = 8;
    ihdr[9] = 2;
    const png = Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      pngChunk("IHDR", ihdr),
      pngChunk("IDAT", zlib.deflateSync(Buffer.alloc(10))),
      pngChunk("IEND", Buffer.alloc(0)),
    ]);
    expect(await processPhoto(png)).toEqual({ ok: false, error: "TOO_MANY_PIXELS" });
  });
});
