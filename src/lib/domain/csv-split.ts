import { CSV_FORMATS, parseCsvHeaders, sourceRecordHeader } from "./csv-columns";
import { CsvSyntaxError, MAX_CSV_BYTES, readCsvRecords, scanCsv } from "./csv-records";

export const MAX_SPLIT_BYTES = 10_000_000;

type CsvPart = { bytes: Uint8Array<ArrayBuffer>; count: number };
type SplitResult = { parts: CsvPart[] } | { error: string };

/** 같은 가격 행이 반복되면 서로 다른 조각의 바이트와 파일 안의 줄 번호까지 같아질 수 있다. */
function numberRecords(text: string, offset: number): string {
  const chunks: string[] = [];
  let pos = 0;
  let record = 0;
  scanCsv(text, (_, end, start) => {
    const prefix = record === 0 ? sourceRecordHeader : String(offset + record);
    chunks.push(text.slice(pos, start), prefix, ",", text.slice(start, end));
    pos = end;
    record++;
  });
  return chunks.join("") + text.slice(pos);
}

export function splitCsvForImport(bytes: Uint8Array, kind: "items" | "prices"): SplitResult {
  if (bytes.length > MAX_SPLIT_BYTES) return { error: "한 번에 10MB까지 나눌 수 있습니다." };
  // BOM도 원본 바이트 수에 포함한다.
  const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
  let text: string;
  try {
    text = decoder.decode(bytes);
  } catch {
    return { error: "CSV 파일을 UTF-8로 읽을 수 없습니다. CSV UTF-8 형식으로 다시 저장해 주세요." };
  }
  const split = partition(bytes, text, kind);
  if ("error" in split) return split;
  if (kind === "items" || split.parts.length < 2) return { parts: split.parts };

  const seen = new Set<string>();
  const parts: CsvPart[] = [];
  let offset = 0;
  for (const part of split.parts) {
    const raw = decoder.decode(part.bytes);
    if (seen.has(raw)) {
      if (split.numbered) {
        return { error: "원본 순번(source_record)까지 같은 조각이 반복됩니다. 나누기 전 원본 CSV를 선택해 주세요." };
      }
      // 파일 이름이 바뀌어도 재시도를 알아보도록 같은 내용의 두 번째 조각부터 원본 순번을 넣는다.
      // 순번 열을 더해 1MB를 넘을 수도 있으므로 같은 한도로 다시 나눈다.
      const numbered = numberRecords(raw, offset);
      const next = partition(new TextEncoder().encode(numbered), numbered, kind);
      if ("error" in next) return next;
      parts.push(...next.parts);
    } else {
      seen.add(raw);
      parts.push(part);
    }
    offset += part.count;
  }
  return { parts };
}

/** 셀을 다시 인코딩하면 수식 보호 문자까지 달라질 수 있어 머리글과 각 행의 바이트를 복사한다. */
function partition(bytes: Uint8Array, text: string, kind: "items" | "prices"): { parts: CsvPart[]; numbered: boolean } | { error: string } {
  const format = CSV_FORMATS[kind];
  const parts: CsvPart[] = [];
  const encoder = new TextEncoder();
  let numbered = false;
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
      const parsed = parseCsvHeaders(readCsvRecords(raw)[0]!.cells, format);
      if ("error" in parsed) throw new CsvSyntaxError(line, parsed.error);
      numbered = parsed.headers.includes(sourceRecordHeader);
      headerBytes = start = offset = size;
      return;
    }
    if (size + headerBytes > MAX_CSV_BYTES) throw new CsvSyntaxError(line, "이 행과 머리글을 합치면 1MB를 넘습니다.");
    if (count === format.maxRows || headerBytes + offset - start + size > MAX_CSV_BYTES) {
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
  return { parts, numbered };
}
