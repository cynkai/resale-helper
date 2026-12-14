// 가져오기와 파일 나누기가 같은 크기·행 수·따옴표 규칙을 쓴다.
export const MAX_CSV_ROWS = 1000;
export const MAX_ITEM_CSV_ROWS = 500;
export const MAX_CSV_BYTES = 1_000_000;
export const CSV_REQUIRED_HEADERS = ["price_type", "amount", "source_name", "checked_date"];
export const ITEM_CSV_REQUIRED_HEADERS = ["category", "name", "condition"];

export class CsvSyntaxError extends Error {
  constructor(line: number, message: string) {
    super(`${line}행: ${message}`);
  }
}

/** start는 행의 첫 문자, end는 줄바꿈까지 포함한 다음 위치다. 경계만 필요하면 셀 문자열을 만들지 않는다. */
export function scanCsv(
  text: string,
  onRow: (line: number, end: number, start: number) => void,
  onCell?: (value: string) => void,
): void {
  let state: "plain" | "quoted" | "closed" = "plain";
  let line = 1;
  let start = 1;
  let row = text.startsWith("\uFEFF") ? 1 : 0;
  let cell = row;
  function finishCell(end: number) {
    if (onCell) onCell(state === "closed" ? text.slice(cell + 1, end - 1).replace(/""/g, '"') : text.slice(cell, end));
  }

  for (let i = row; i <= text.length; i++) {
    const ch = text[i];
    if (ch === "\n" || ch === "\r" || i === text.length) {
      const end = i;
      if (ch === "\r" && text[i + 1] === "\n") i++;
      line++;
      if (state === "quoted") {
        if (ch === undefined) throw new CsvSyntaxError(start, "닫는 따옴표가 없습니다.");
        continue;
      }
      const next = ch === undefined ? end : i + 1;
      if (cell !== row || text.slice(row, end).trim() !== "") {
        finishCell(end);
        onRow(start, next, row);
      }
      start = line;
      cell = row = next;
      state = "plain";
    } else if (state === "quoted") {
      if (ch !== '"') continue;
      if (text[i + 1] === '"') i++;
      else state = "closed";
    } else if (ch === ",") {
      finishCell(i);
      cell = i + 1;
      state = "plain";
    } else if (state === "closed") {
      throw new CsvSyntaxError(start, "닫는 따옴표 뒤에는 쉼표나 줄바꿈이 와야 합니다.");
    } else if (ch === '"') {
      if (i !== cell) throw new CsvSyntaxError(start, "따옴표가 있는 값은 칸 전체를 큰따옴표로 감싸 주세요.");
      state = "quoted";
    }
  }
}

export type CsvRecord = { readonly line: number; readonly cells: string[] };

export function readCsvRecords(text: string): CsvRecord[] {
  const rows: CsvRecord[] = [];
  let cells: string[] = [];
  scanCsv(text, line => {
    rows.push({ line, cells });
    cells = [];
  }, value => cells.push(value));
  return rows;
}
