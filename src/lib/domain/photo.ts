// 물건 사진의 규칙. 화면(브라우저)과 서버가 함께 쓰므로 이미지 라이브러리를 불러오지 않는다.
// 실제 변환은 서버의 src/lib/photos/process.ts가 한다.

/** 한 장의 원본 파일 크기 한도. ISBN 바코드 사진과 같다. */
export const PHOTO_MAX_BYTES = 20 * 1024 * 1024;
/** 화소 수 한도(가로×세로). 1억 800만 화소 휴대전화 사진까지 받고, 그보다 큰 이미지는 풀기 전에 거절한다. */
export const PHOTO_MAX_PIXELS = 120_000_000;
/** 저장할 사진의 긴 변(px). 판매글에 올리기에 충분하고 DB·백업이 지나치게 커지지 않는 크기. */
export const PHOTO_MAX_EDGE = 2048;
/** 목록·물건 화면에 쓰는 작은 사진의 긴 변(px). */
export const PHOTO_THUMB_EDGE = 400;
/** 물건 하나에 둘 수 있는 사진 수. */
export const PHOTOS_PER_ITEM = 20;
/** 파일 고르기 창에 보여 줄 형식. HEIC를 넣지 않아야 iPhone 브라우저가 JPEG로 바꿔 보낸다. */
export const PHOTO_ACCEPT = "image/jpeg,image/png,image/webp";

export type PhotoKind = "jpeg" | "png" | "webp" | "heic" | "other";

export type PhotoError = "EMPTY" | "TOO_LARGE" | "HEIC" | "UNSUPPORTED" | "TOO_MANY_PIXELS" | "UNREADABLE";

export const PHOTO_ERROR_MESSAGE: Record<PhotoError, string> = {
  EMPTY: "빈 파일입니다.",
  TOO_LARGE: "20MB 이하의 사진만 올릴 수 있습니다.",
  HEIC: "HEIC 사진은 받지 않습니다. 미리보기·사진 앱에서 JPEG로 내보낸 뒤 올려 주세요.",
  UNSUPPORTED: "JPEG·PNG·WebP 사진만 올릴 수 있습니다.",
  TOO_MANY_PIXELS: "사진의 화소 수가 너무 큽니다(1억 2천만 화소 이하).",
  UNREADABLE: "사진을 읽을 수 없습니다. 파일이 손상되었거나 끝까지 저장되지 않았을 수 있습니다.",
};

// HEIF 계열 중 HEVC로 압축하는 브랜드(iPhone·Galaxy의 HEIC). AVIF는 여기 넣지 않는다(지원 형식 아님으로 안내).
const HEIC_BRANDS = new Set(["heic", "heix", "heim", "heis", "hevc", "hevx", "hevm", "hevs", "mif1", "msf1"]);

function ascii(bytes: Uint8Array, start: number, end: number): string {
  return String.fromCharCode(...bytes.subarray(start, end));
}

/**
 * 파일 앞부분의 서명으로 형식을 가린다. 브라우저가 알려 준 형식(MIME)이나 파일 이름은 믿지 않는다.
 * 받는 형식(JPEG·PNG·WebP)만 이미지 라이브러리에 넘기므로 SVG·PDF 같은 다른 형식은 풀어 보지도 않는다.
 */
export function sniffPhoto(bytes: Uint8Array): PhotoKind {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "jpeg";
  if (bytes.length >= 8 && [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((b, i) => bytes[i] === b)) return "png";
  if (bytes.length >= 12 && ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 12) === "WEBP") return "webp";
  if (bytes.length >= 12 && ascii(bytes, 4, 8) === "ftyp" && HEIC_BRANDS.has(ascii(bytes, 8, 12))) return "heic";
  return "other";
}

/** 사진 용량 표시(1KB 미만은 1KB로). */
export function formatPhotoBytes(bytes: number): string {
  return bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))}KB` : `${(bytes / 1024 / 1024).toFixed(1)}MB`;
}

/** 사진 주소. 물건 번호와 사진 번호가 함께 맞아야 열린다. */
export function photoHref(itemId: number, photoId: number, variant: "full" | "thumb" | "download" = "full"): string {
  const base = `/api/items/${itemId}/photos/${photoId}`;
  return variant === "thumb" ? `${base}?size=thumb` : variant === "download" ? `${base}?download=1` : base;
}
