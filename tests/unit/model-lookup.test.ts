import { describe, expect, it } from "vitest";
import { APPLE_MODEL_ENTRIES, lookupDeviceModel, PLAYSTATION_MODEL_ENTRIES } from "@/lib/domain/model-lookup";

describe("기기 모델 확인", () => {
  it.each([
    [" hac001 ", "HAC-001", "Nintendo Switch"],
    ["hac - 001 ( - 01 )", "HAC-001(-01)", "Nintendo Switch (배터리 개선 모델)"],
    ["heg 001", "HEG-001", "Nintendo Switch (OLED 모델)"],
    ["HDH-001", "HDH-001", "Nintendo Switch Lite"],
    ["BEE-001", "BEE-001", "Nintendo Switch 2"],
    ["BEE-001(-01)", "BEE-001(-01)", "Nintendo Switch 2 (배터리 교체형)"],
  ])("게임기 모델 번호 %s는 기기와 개정판을 구분한다", (input, code, name) => {
    expect(lookupDeviceModel("CONSOLE", input)).toEqual({ code, name });
  });

  it.each([
    ["ctr-001", "CTR-001", "Nintendo 3DS"],
    [" spr 001 ( kor ) ", "SPR-001(KOR)", "Nintendo 3DS XL"],
    ["CTR-001(JPN)", "CTR-001(JPN)", "Nintendo 3DS"],
    ["twl-001(eur)", "TWL-001(EUR)", "Nintendo DSi"],
    ["TWL-001 (KOR)", "TWL-001(KOR)", "Nintendo DSi"],
    // 일본 판매명은 DSi LL이지만 같은 모델 번호다
    ["UTL-001(JPN)", "UTL-001(JPN)", "Nintendo DSi XL"],
    ["FTR-001", "FTR-001", "Nintendo 2DS"],
    ["KTR-001", "KTR-001", "New Nintendo 3DS"],
    ["red001", "RED-001", "New Nintendo 3DS XL"],
    ["JAN-001", "JAN-001", "New Nintendo 2DS XL"],
    ["NTR-001", "NTR-001", "Nintendo DS"],
    ["usg-001", "USG-001", "Nintendo DS Lite"],
    ["RVL-001", "RVL-001", "Wii"],
    ["RVL-101", "RVL-101", "Wii (게임큐브 미지원 모델)"],
    ["rvl 201", "RVL-201", "Wii mini"],
  ])("예전 Nintendo 모델 번호 %s는 본체와 설명서에 적힌 지역 표시를 보여 준다", (input, code, name) => {
    expect(lookupDeviceModel("CONSOLE", input)).toEqual({ code, name });
  });

  it.each([
    "CTR-001(USA)", // 설명서에서 확인하지 못한 지역 표시
    "UTL-001(KOR)", // 한국 설명서의 대응 기기 목록에 없다
    "RED-001(KOR)", // New 3DS 계열·2DS는 지역 없이 적는다
    "FTR-001(JPN)",
    "HAC-001(KOR)",
    "CTR-001(-01)",
    "CTR-001(KOR)(JPN)",
    "CTR-001 KOR",
    "CTR-001(KO)",
    "WUP-101", // Wii U는 아직 구분하지 않는다
    "RVL-301",
  ])("예전 Nintendo 입력 %s에서 지역이나 모델을 추측하지 않는다", (input) => {
    expect(lookupDeviceModel("CONSOLE", input)).toBeUndefined();
  });

  it.each([
    [" a-3090 ", "A3090", "iPhone 15"],
    ["A2846", "A2846", "iPhone 15"],
    ["a 3094", "A3094", "iPhone 15 Plus"],
    ["A3102", "A3102", "iPhone 15 Pro"],
    ["A3106", "A3106", "iPhone 15 Pro Max"],
    ["a1203", "A1203", "iPhone"],
    ["A1533", "A1533", "iPhone 5s"],
    ["A1662", "A1662", "iPhone SE(1세대)"],
    ["A2296", "A2296", "iPhone SE(2세대)"],
    ["A2783", "A2783", "iPhone SE(3세대)"],
    ["A2628", "A2628", "iPhone 13 mini"],
    ["a - 3293", "A3293", "iPhone 16 Pro"],
    ["A3409", "A3409", "iPhone 16e"],
    ["A3517", "A3517", "iPhone Air"],
    ["A3635", "A3635", "iPhone 17e"],
    ["A3713", "A3713", "iPhone 18 Pro"],
    ["A3720", "A3720", "iPhone Duo"],
  ])("전자기기 모델 번호 %s는 지역 코드를 보존한다", (input, code, name) => {
    expect(lookupDeviceModel("ELECTRONICS", input)).toEqual({ code, name });
  });

  it.each([
    ["A2696", "A2696", "iPad(10세대)"],
    ["a-2757", "A2757", "iPad(10세대) Wi-Fi + Cellular"],
    ["A3360", "A3360", "iPad Pro 13(M5 모델) Wi-Fi"],
    ["A2764", "A2764", "iPad Pro 12.9(6세대) Wi-Fi + Cellular"],
    ["A3459", "A3459", "iPad Air 11(M4 모델) Wi-Fi"],
    ["A2995", "A2995", "iPad mini(A17 Pro) Wi-Fi + Cellular"],
    // Apple이 연결 방식을 적지 않은 번호는 제품명만(추측하지 않음)
    ["A3597", "A3597", "iPad mini (A20 Pro)"],
    ["A1396", "A1396", "iPad 2 GSM 모델"],
    ["A1337", "A1337", "iPad Wi-Fi + 3G"],
  ])("iPad 모델 번호 %s는 세대와 Apple이 적은 연결 방식을 보여 준다", (input, code, name) => {
    expect(lookupDeviceModel("ELECTRONICS", input)).toEqual({ code, name });
  });

  it.each([
    ["a 2978", "A2978", "Apple Watch Series 9 (GPS) 41mm"],
    ["A2985", "A2985", "Apple Watch Series 9 (GPS + Cellular) 45mm"],
    ["A3587", "A3587", "Apple Watch Series 12 (GPS + Cellular) 46mm"],
    ["A3579", "A3579", "Apple Watch Ultra 4 (GPS + Cellular) 49mm"],
    ["A2684", "A2684", "Apple Watch Ultra (GPS + Cellular) 49mm"],
    ["A2725", "A2725", "Apple Watch SE 2 (GPS + Cellular) 40mm"],
    ["A1816", "A1816", "Apple Watch Series 2 Edition 38mm"],
    ["A1553", "A1553", "Apple Watch(1세대) 38mm"],
  ])("Apple Watch 모델 번호 %s는 연결 방식과 케이스 크기를 보여 준다", (input, code, name) => {
    expect(lookupDeviceModel("ELECTRONICS", input)).toEqual({ code, name });
  });

  it.each([
    ["A2084", "A2084", "AirPods Pro 1"],
    ["A3048", "A3048", "AirPods Pro 2(MagSafe 충전 케이스, USB-C)"],
    ["A2968", "A2968", "AirPods Pro 2용 MagSafe 충전 케이스(USB-C)"],
    ["A2096", "A2096", "AirPods Max 1(Lightning)"],
    ["A3529", "A3529", "AirPods 5용 무선 충전 케이스"],
    ["A1602", "A1602", "AirPods용 Lightning 충전 케이스"],
  ])("AirPods 모델 번호 %s는 이어버드와 충전 케이스를 구분한다", (input, code, name) => {
    expect(lookupDeviceModel("ELECTRONICS", input)).toEqual({ code, name });
  });

  it("Apple 모델 번호 사전은 번호가 겹치지 않고 제품명에 다른 공백이 섞이지 않는다", () => {
    const codes = APPLE_MODEL_ENTRIES.map(([code]) => code);
    expect(new Set(codes).size).toBe(codes.length);
    for (const [code, name] of APPLE_MODEL_ENTRIES) {
      expect(code).toMatch(/^A\d{4}$/);
      expect(name).toBe(name.trim());
      expect(name).not.toMatch(/[^\S ]| {2}/u);
    }
    // 한국어 안내 페이지의 오기(A5329)는 사전에 넣지 않았다.
    expect(lookupDeviceModel("ELECTRONICS", "A5329")).toBeUndefined();
  });

  it.each([
    ["cfi-1218a", "CFI-1218A", "PlayStation 5"],
    ["CFI 1218 B", "CFI-1218B", "PlayStation 5 디지털 에디션"],
    ["CFI-1015A", "CFI-1015A", "PlayStation 5"],
    ["cfi1000b", "CFI-1000B", "PlayStation 5 디지털 에디션"],
    ["CFI-2018A", "CFI-2018A", "PlayStation 5 (슬림 모델)"],
    ["CFI-2016B", "CFI-2016B", "PlayStation 5 디지털 에디션 (슬림 모델)"],
    // 사용설명서에 끝 글자 없이 실린 슬림 개정판도 같은 규칙으로 구분한다
    ["CFI-2118B", "CFI-2118B", "PlayStation 5 디지털 에디션 (슬림 모델)"],
    ["CFI-2200B", "CFI-2200B", "PlayStation 5 디지털 에디션 일본어 전용 (슬림 모델)"],
    ["cfi-7022", "CFI-7022", "PlayStation 5 Pro"],
    ["CFI-7122B", "CFI-7122B", "PlayStation 5 Pro"],
    ["CFI-7019", "CFI-7019", "PlayStation 5 Pro"],
    ["cfi-y1018", "CFI-Y1018", "PlayStation Portal 리모트 플레이어"],
  ])("PlayStation 모델 번호 %s는 Sony 사용설명서 목록의 제품과 디스크 드라이브 여부를 보여 준다", (input, code, name) => {
    expect(lookupDeviceModel("CONSOLE", input)).toEqual({ code, name });
  });

  it.each([
    ["CUH-1005A", "CUH-1005A", "PlayStation 4"],
    // 사용설명서 목록에는 지역별 최신 번호만 남아 있어도 Sony가 CUH-12xx처럼 묶어 안내한다
    ["cuh-1215b", "CUH-1215B", "PlayStation 4"],
    ["CUH-2218B", "CUH-2218B", "PlayStation 4 (슬림 모델)"],
    ["CUH-2015A", "CUH-2015A", "PlayStation 4 (슬림 모델)"],
    ["CUH 2218", "CUH-2218", "PlayStation 4 (슬림 모델)"],
    ["CUH-7218C", "CUH-7218C", "PlayStation 4 Pro"],
    ["CUH-7015B", "CUH-7015B", "PlayStation 4 Pro"],
  ])("PS4 모델 번호 %s는 Sony가 안내하는 시리즈로 확인한다", (input, code, name) => {
    expect(lookupDeviceModel("CONSOLE", input)).toEqual({ code, name });
  });

  it("PlayStation 모델 번호 사전은 번호가 겹치지 않고 PS5는 디스크 드라이브 여부를 모두 구분한다", () => {
    const codes = PLAYSTATION_MODEL_ENTRIES.map(([code]) => code);
    expect(new Set(codes).size).toBe(codes.length);
    for (const [code, name] of PLAYSTATION_MODEL_ENTRIES) {
      expect(code).toMatch(/^CFI-(?:\d{4}[AB]?|Y\d{4})$/);
      expect(name).toBe(name.trim());
      expect(name).not.toMatch(/[^\S ]| {2}/u);
    }
    const editions = new Map<string, string[]>();
    for (const code of codes.filter((c) => /^CFI-[12]\d{3}[AB]$/.test(c))) {
      const number = code.slice(0, -1);
      editions.set(number, [...(editions.get(number) ?? []), code.slice(-1)]);
    }
    for (const [number, letters] of editions) {
      expect(letters.sort(), number).toEqual(number === "CFI-2200" ? ["B"] : ["A", "B"]);
    }
  });

  it.each([
    "CFI-1218", // 끝 글자가 없으면 디스크 드라이브 여부를 알 수 없다
    "CFI-2018",
    "CFI-1218C",
    "CFI-7022A",
    "CFI-2200A",
    "CFI-1222A", // 사용설명서 목록에 없는 번호
    "CFI-2018-B30",
    "CFI-2018A01",
    "CFI-ZCT1",
    "CFI-Y1018A",
    "CUH-1218C",
    "CUH-7218A",
    "CUH-3018A",
    "CUH-Y1018",
    "PS5",
  ])("일치하지 않는 PlayStation 입력 %s에서 모델을 추측하지 않는다", (input) => {
    expect(lookupDeviceModel("CONSOLE", input)).toBeUndefined();
  });

  it.each(["", "HAC-001(-02)", "HAC-001-01", "HAC-001(01)", "HAC-011", "Nintendo Switch", "HAC-001 + 게임", "HEG-00 1"])(
    "일치하지 않는 게임기 입력 %s에서 모델을 추측하지 않는다",
    (input) => expect(lookupDeviceModel("CONSOLE", input)).toBeUndefined(),
  );

  it("일치하지 않는 전자기기 입력과 다른 카테고리는 무시한다", () => {
    expect(lookupDeviceModel("ELECTRONICS", "A3090 256GB")).toBeUndefined();
    expect(lookupDeviceModel("ELECTRONICS", "A3091")).toBeUndefined();
    expect(lookupDeviceModel("ELECTRONICS", "HEG-001")).toBeUndefined();
    expect(lookupDeviceModel("CONSOLE", "A3090")).toBeUndefined();
    expect(lookupDeviceModel("CONSOLE", "A2696")).toBeUndefined();
    expect(lookupDeviceModel("ELECTRONICS", "CFI-1218A")).toBeUndefined();
    expect(lookupDeviceModel("BOOK", "A3090")).toBeUndefined();
  });
});
