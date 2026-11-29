import type { Category } from "./types";

// Nintendo 본체 모델 번호:
// https://en-americas-support.nintendo.com/app/answers/detail/a_id/58879
// https://en-americas-support.nintendo.com/app/answers/detail/a_id/46835
// https://www.nintendo.com/en-gb/Legal-information/Product-Security-Update-information-2474043.html
const CONSOLE_MODELS: Record<string, string> = {
  "HAC-001": "Nintendo Switch",
  "HAC-001(-01)": "Nintendo Switch (배터리 개선 모델)",
  "HEG-001": "Nintendo Switch (OLED 모델)",
  "HDH-001": "Nintendo Switch Lite",
  "BEE-001": "Nintendo Switch 2",
  "BEE-001(-01)": "Nintendo Switch 2 (배터리 교체형)",
};

// Apple 지원의 iPhone 15 계열 지역별 모델 번호. 저장 용량·색상은 모델 번호로 정하지 않는다.
// https://support.apple.com/ko-kr/108044
const ELECTRONICS_MODELS: Record<string, string> = {
  A2846: "iPhone 15",
  A3089: "iPhone 15",
  A3090: "iPhone 15",
  A3092: "iPhone 15",
  A2847: "iPhone 15 Plus",
  A3093: "iPhone 15 Plus",
  A3094: "iPhone 15 Plus",
  A3096: "iPhone 15 Plus",
  A2848: "iPhone 15 Pro",
  A3101: "iPhone 15 Pro",
  A3102: "iPhone 15 Pro",
  A3104: "iPhone 15 Pro",
  A2849: "iPhone 15 Pro Max",
  A3105: "iPhone 15 Pro Max",
  A3106: "iPhone 15 Pro Max",
  A3108: "iPhone 15 Pro Max",
};

/** 카테고리와 모델 번호가 사전에 일치할 때만 모델을 안내한다. */
export function lookupDeviceModel(category: Category, rawCode: string): { code: string; name: string } | undefined {
  const input = rawCode.trim().toUpperCase();
  if (category === "CONSOLE") {
    const match = /^([A-Z]{3})[ \t]*(?:-[ \t]*)?(\d{3})(?:[ \t]*\([ \t]*-[ \t]*(\d{2})[ \t]*\))?$/.exec(input);
    if (!match) return undefined;
    const [, prefix, number, revision] = match;
    const code = revision ? `${prefix}-${number}(-${revision})` : `${prefix}-${number}`;
    const name = CONSOLE_MODELS[code];
    return name ? { code, name } : undefined;
  }
  if (category === "ELECTRONICS") {
    const match = /^A[ \t]*(?:-[ \t]*)?(\d{4})$/.exec(input);
    if (!match) return undefined;
    const code = `A${match[1]}`;
    const name = ELECTRONICS_MODELS[code];
    return name ? { code, name } : undefined;
  }
  return undefined;
}
