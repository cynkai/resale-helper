// 이 모듈은 사진이나 카메라 화면을 판독할 때만 브라우저에서 불러온다.
import BinaryBitmap from "@zxing/library/es2015/core/BinaryBitmap";
import DecodeHintType from "@zxing/library/es2015/core/DecodeHintType";
import NotFoundException from "@zxing/library/es2015/core/NotFoundException";
import RGBLuminanceSource from "@zxing/library/es2015/core/RGBLuminanceSource";
import type BitArray from "@zxing/library/es2015/core/common/BitArray";
import GlobalHistogramBinarizer from "@zxing/library/es2015/core/common/GlobalHistogramBinarizer";
import EAN13Reader from "@zxing/library/es2015/core/oned/EAN13Reader";
import { normalizeIsbn } from "../domain/isbn";

// 가격 바코드와 ISBN이 나란히 인쇄된 책에서는, ISBN을 찾을 때까지 다른 줄도 확인한다.
class BookBarcodeReader extends EAN13Reader {
  override decodeRow(rowNumber: number, row: BitArray, hints?: Map<DecodeHintType, unknown>) {
    const result = super.decodeRow(rowNumber, row, hints);
    const isbn = normalizeIsbn(result.getText());
    // 979-0은 악보용 ISMN이다.
    if (!isbn.ok || isbn.inputKind !== "ISBN13" || isbn.isbn13.startsWith("9790")) {
      throw NotFoundException.getNotFoundInstance();
    }
    return result;
  }
}

export function readIsbn(pixels: ImageData): string | null {
  const { width, height, data } = pixels;
  const gray = new Uint8ClampedArray(width * height);
  for (let i = 0; i < gray.length; i++) {
    const p = i * 4;
    gray[i] = (data[p]! + 2 * data[p + 1]! + data[p + 2]!) / 4;
  }
  const reader = new BookBarcodeReader();
  const hints = new Map([[DecodeHintType.TRY_HARDER, true]]);
  function read(rows: Uint8ClampedArray, w: number, h: number) {
    const image = new BinaryBitmap(new GlobalHistogramBinarizer(new RGBLuminanceSource(rows, w, h)));
    try {
      return reader.decode(image, hints).getText();
    } catch (error) {
      if (error instanceof NotFoundException) return null;
      throw error;
    }
  }
  const isbn = read(gray, width, height);
  if (isbn) return isbn;
  // 옆으로 찍은 바코드도 가로줄을 따라 읽을 수 있도록 행과 열을 바꾼다.
  const columns = new Uint8ClampedArray(gray.length);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) columns[x * height + y] = gray[y * width + x]!;
  }
  return read(columns, height, width);
}
