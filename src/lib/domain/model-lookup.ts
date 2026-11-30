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

// Apple이 공개한 지역별 A 번호. 용량과 색상은 같은 번호를 공유한다.
// https://support.apple.com/ko-kr/108044
const IPHONE_MODELS: [name: string, codes: string[]][] = [
  ["iPhone Duo", ["A3447", "A3719", "A3721", "A3720"]],
  ["iPhone 18 Pro Max", ["A3473", "A3716", "A3718", "A3717"]],
  ["iPhone 18 Pro", ["A3472", "A3713", "A3715", "A3714"]],
  ["iPhone 17e", ["A3575", "A3635", "A3634"]],
  ["iPhone 17 Pro Max", ["A3257", "A3525", "A3527", "A3526"]],
  ["iPhone 17 Pro", ["A3256", "A3522", "A3524", "A3523"]],
  ["iPhone 17", ["A3258", "A3519", "A3521", "A3520"]],
  ["iPhone Air", ["A3260", "A3516", "A3518", "A3517"]],
  ["iPhone 16e", ["A3212", "A3408", "A3410", "A3409"]],
  ["iPhone 16 Pro Max", ["A3084", "A3295", "A3297", "A3296"]],
  ["iPhone 16 Pro", ["A3083", "A3292", "A3294", "A3293"]],
  ["iPhone 16 Plus", ["A3082", "A3289", "A3291", "A3290"]],
  ["iPhone 16", ["A3081", "A3286", "A3288", "A3287"]],
  ["iPhone 15 Pro Max", ["A2849", "A3105", "A3108", "A3106"]],
  ["iPhone 15 Pro", ["A2848", "A3101", "A3104", "A3102"]],
  ["iPhone 15 Plus", ["A2847", "A3093", "A3096", "A3094"]],
  ["iPhone 15", ["A2846", "A3089", "A3092", "A3090"]],
  ["iPhone 14 Pro Max", ["A2651", "A2893", "A2896", "A2895", "A2894"]],
  ["iPhone 14 Pro", ["A2650", "A2889", "A2892", "A2891", "A2890"]],
  ["iPhone 14 Plus", ["A2632", "A2885", "A2888", "A2887", "A2886"]],
  ["iPhone 14", ["A2649", "A2881", "A2884", "A2883", "A2882"]],
  ["iPhone SE(3세대)", ["A2595", "A2782", "A2784", "A2785", "A2783"]],
  ["iPhone 13 Pro Max", ["A2484", "A2641", "A2644", "A2645", "A2643"]],
  ["iPhone 13 Pro", ["A2483", "A2636", "A2639", "A2640", "A2638"]],
  ["iPhone 13", ["A2482", "A2631", "A2634", "A2635", "A2633"]],
  ["iPhone 13 mini", ["A2481", "A2626", "A2629", "A2630", "A2628"]],
  ["iPhone 12 Pro Max", ["A2342", "A2410", "A2412", "A2411"]],
  ["iPhone 12 Pro", ["A2341", "A2406", "A2408", "A2407"]],
  ["iPhone 12", ["A2172", "A2402", "A2404", "A2403"]],
  ["iPhone 12 mini", ["A2176", "A2398", "A2400", "A2399"]],
  ["iPhone SE(2세대)", ["A2275", "A2298", "A2296"]],
  ["iPhone 11 Pro", ["A2160", "A2217", "A2215"]],
  ["iPhone 11 Pro Max", ["A2161", "A2220", "A2218"]],
  ["iPhone 11", ["A2111", "A2223", "A2221"]],
  ["iPhone XS", ["A1920", "A2097", "A2098", "A2099", "A2100"]],
  ["iPhone XS Max", ["A1921", "A2101", "A2102", "A2103", "A2104"]],
  ["iPhone XR", ["A1984", "A2105", "A2106", "A2107", "A2108"]],
  ["iPhone X", ["A1865", "A1901", "A1902"]],
  ["iPhone 8", ["A1863", "A1905", "A1906"]],
  ["iPhone 8 Plus", ["A1864", "A1897", "A1898"]],
  ["iPhone 7", ["A1660", "A1778", "A1779"]],
  ["iPhone 7 Plus", ["A1661", "A1784", "A1785"]],
  ["iPhone SE(1세대)", ["A1723", "A1662", "A1724"]],
  ["iPhone 6s", ["A1633", "A1688", "A1700"]],
  ["iPhone 6s Plus", ["A1634", "A1687", "A1699"]],
  ["iPhone 6", ["A1549", "A1586", "A1589"]],
  ["iPhone 6 Plus", ["A1522", "A1524", "A1593"]],
  ["iPhone 5s", ["A1453", "A1457", "A1518", "A1528", "A1530", "A1533"]],
  ["iPhone 5c", ["A1456", "A1507", "A1516", "A1529", "A1532"]],
  ["iPhone 5", ["A1428", "A1429", "A1442"]],
  ["iPhone 4s", ["A1431", "A1387"]],
  ["iPhone 4", ["A1349", "A1332"]],
  ["iPhone 3GS", ["A1325", "A1303"]],
  ["iPhone 3G", ["A1324", "A1241"]],
  ["iPhone", ["A1203"]],
];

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
    const name = IPHONE_MODELS.find(([, codes]) => codes.includes(code))?.[0];
    return name ? { code, name } : undefined;
  }
  return undefined;
}
