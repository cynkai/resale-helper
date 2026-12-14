import {
  CSV_REQUIRED_HEADERS, CsvSyntaxError, ITEM_CSV_REQUIRED_HEADERS, MAX_CSV_BYTES,
  MAX_CSV_ROWS, MAX_ITEM_CSV_ROWS, readCsvRecords, scanCsv,
} from "./csv-records";

export const MAX_SPLIT_BYTES = 10_000_000;

type CsvPart = { bytes: Uint8Array<ArrayBuffer>; count: number };

/** 머리글과 원문 행을 그대로 복사한다. 셀을 다시 인코딩하면 수식 보호 문자까지 달라질 수 있다. */
export function splitCsvForImport(bytes: Uint8Array, kind: "items" | "prices"): { parts: CsvPart[] } | { error: string } {
  if (bytes.length > MAX_SPLIT_BYTES) return { error: "한 번에 10MB까지 나눌 수 있습니다." };
  let text: string;
  try {
    // BOM도 원본 바이트 수에 포함한다.
    text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    return { error: "CSV 파일을 UTF-8로 읽을 수 없습니다. CSV UTF-8 형식으로 다시 저장해 주세요." };
  }

  const limit = kind === "items" ? MAX_ITEM_CSV_ROWS : MAX_CSV_ROWS;
  const required = kind === "items" ? ITEM_CSV_REQUIRED_HEADERS : CSV_REQUIRED_HEADERS;
  const parts: CsvPart[] = [];
  const encoder = new TextEncoder();
  let headerBytes = 0;
  let start = 0;
  let count = 0;
  let pos = 0;
  let offset = 0;

  function flush() {
    const chunk = new Uint8Array(headerBytes + offset - start);
    chunk.set(bytes.subarray(0, headerBytes));
    chunk.set(bytes.subarray(start, offset), headerBytes);
    parts.push({ bytes: chunk, count });
    start = offset;
    count = 0;
  }

  function addRecord(line: number, end: number) {
    const raw = text.slice(pos, end);
    const size = encoder.encode(raw).length;
    pos = end;
    if (!headerBytes) {
      if (size >= MAX_CSV_BYTES) throw new CsvSyntaxError(line, "머리글만으로 1MB 이상입니다.");
      const headers = readCsvRecords(raw)[0]!.cells.map(name => name.trim().toLowerCase());
      if (headers.includes("") || new Set(headers).size !== headers.length) {
        throw new CsvSyntaxError(line, "머리글에 이름이 비어 있거나 중복된 열이 있습니다.");
      }
      const missing = required.filter(name => !headers.includes(name));
      if (missing.length) throw new CsvSyntaxError(line, `필수 열이 없습니다: ${missing.join(", ")}`);
      headerBytes = start = offset = size;
      return;
    }
    if (size + headerBytes > MAX_CSV_BYTES) throw new CsvSyntaxError(line, "이 행과 머리글을 합치면 1MB를 넘습니다.");
    if (count === limit || headerBytes + offset - start + size > MAX_CSV_BYTES) {
      // 비정상적으로 긴 머리글을 여러 번 복제해 메모리가 급증하지 않도록 한다.
      if ((parts.length + 1) * headerBytes > MAX_SPLIT_BYTES) {
        throw new CsvSyntaxError(line, "머리글이 너무 깁니다. 첫 줄의 불필요한 공백을 줄여 주세요.");
      }
      flush();
    }
    count++;
    offset += size;
  }

  try {
    // 마지막 자료 뒤에 있는 빈 줄까지 원본 그대로 보존한다.
    let previousLine = 0;
    let previousEnd = 0;
    scanCsv(text, (line, end) => {
      if (previousLine) addRecord(previousLine, previousEnd);
      previousLine = line;
      previousEnd = end;
    });
    if (previousLine) addRecord(previousLine, text.length);
  } catch (error) {
    if (error instanceof CsvSyntaxError) return { error: error.message };
    throw error;
  }
  if (!count) return { error: "나눌 자료가 없습니다. 머리글 아래에 데이터 행을 넣어 주세요." };
  flush();
  return { parts };
}
