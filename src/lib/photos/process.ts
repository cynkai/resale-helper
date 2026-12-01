// 서버에서만 쓰는 사진 변환. 올린 사진을 그대로 저장하지 않고 픽셀만 다시 인코딩한 JPEG로 바꾼다.
// - EXIF 방향대로 돌린 뒤 메타데이터(촬영 위치 GPS, 기기·일련번호, 촬영 시각, XMP·IPTC, 색 프로필)를 하나도 남기지 않는다.
// - 긴 변을 PHOTO_MAX_EDGE 이하로 줄이고(작은 사진은 키우지 않음), 투명한 부분은 흰 바탕으로 채운다.
// - 받는 형식은 파일 서명으로 먼저 가려 JPEG·PNG·WebP만 이미지 라이브러리에 넘긴다.

import { createHash } from "node:crypto";
import sharp from "sharp";
import {
  PHOTO_MAX_BYTES,
  PHOTO_MAX_EDGE,
  PHOTO_MAX_PIXELS,
  PHOTO_THUMB_EDGE,
  sniffPhoto,
  type PhotoError,
} from "../domain/photo";

export type ProcessedPhoto = {
  data: Buffer;
  width: number;
  height: number;
  thumb: Buffer;
  thumbWidth: number;
  thumbHeight: number;
  /** 저장할 JPEG의 SHA-256(hex). 같은 원본은 같은 결과가 되므로 두 번 올린 사진을 알아본다. */
  sha256: string;
};

export type ProcessPhotoResult = { ok: true; photo: ProcessedPhoto } | { ok: false; error: PhotoError };

// 오류만 거절하고(끝이 잘린 파일 포함) 사소한 경고는 넘어간다. 화소 수는 풀기 전에 머리말로 확인한다.
const INPUT_OPTIONS = { failOn: "error", limitInputPixels: PHOTO_MAX_PIXELS } as const;

const fail = (error: PhotoError): ProcessPhotoResult => ({ ok: false, error });

export async function processPhoto(input: Uint8Array): Promise<ProcessPhotoResult> {
  if (input.length === 0) return fail("EMPTY");
  if (input.length > PHOTO_MAX_BYTES) return fail("TOO_LARGE");
  const kind = sniffPhoto(input);
  if (kind === "heic") return fail("HEIC");
  if (kind === "other") return fail("UNSUPPORTED");
  try {
    const meta = await sharp(input, INPUT_OPTIONS).metadata();
    // 서명과 라이브러리가 읽은 형식이 다르면 받지 않는다.
    if (meta.format !== kind) return fail("UNSUPPORTED");
    if (!meta.width || !meta.height) return fail("UNREADABLE");
    if (meta.width * meta.height > PHOTO_MAX_PIXELS) return fail("TOO_MANY_PIXELS");
    const full = await sharp(input, INPUT_OPTIONS)
      .rotate()
      .flatten({ background: "#ffffff" })
      .resize({ width: PHOTO_MAX_EDGE, height: PHOTO_MAX_EDGE, fit: "inside", withoutEnlargement: true })
      .jpeg({ quality: 85 })
      .toBuffer({ resolveWithObject: true });
    const thumb = await sharp(full.data)
      .resize({ width: PHOTO_THUMB_EDGE, height: PHOTO_THUMB_EDGE, fit: "inside", withoutEnlargement: true })
      .jpeg({ quality: 75 })
      .toBuffer({ resolveWithObject: true });
    return {
      ok: true,
      photo: {
        data: full.data,
        width: full.info.width,
        height: full.info.height,
        thumb: thumb.data,
        thumbWidth: thumb.info.width,
        thumbHeight: thumb.info.height,
        sha256: createHash("sha256").update(full.data).digest("hex"),
      },
    };
  } catch (error) {
    if (error instanceof Error && /pixel limit/i.test(error.message)) return fail("TOO_MANY_PIXELS");
    return fail("UNREADABLE");
  }
}
