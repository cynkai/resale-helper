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

/** [연결 방식·케이스 크기 같은 구분, 그 구분의 번호들]. 구분이 ''이면 제품명만 쓴다. */
type Variants = [label: string, codes: string[]][];

// iPad: 번호마다 연결 방식이 다르다. Apple이 연결 방식을 적지 않은 번호는 제품명만 보여 준다(추측하지 않음).
// https://support.apple.com/ko-kr/108043
const IPAD_MODELS: [name: string, variants: Variants][] = [
  ["iPad Pro 13(M5 모델)", [["Wi-Fi", ["A3360"]], ["Wi-Fi + Cellular", ["A3361", "A3362"]]]],
  ["iPad Pro 11(M5 모델)", [["Wi-Fi", ["A3357"]], ["Wi-Fi + Cellular", ["A3358", "A3359"]]]],
  ["iPad Pro 13(M4 모델)", [["Wi-Fi", ["A2925"]], ["Wi-Fi + Cellular", ["A2926", "A3007"]]]],
  ["iPad Pro 11(M4 모델)", [["Wi-Fi", ["A2836"]], ["Wi-Fi + Cellular", ["A2837", "A3006"]]]],
  ["iPad Pro 12.9(6세대)", [["", ["A2436"]], ["Wi-Fi + Cellular", ["A2437", "A2764", "A2766"]]]],
  ["iPad Pro 11(4세대)", [["", ["A2759"]], ["Wi-Fi + Cellular", ["A2761", "A2435", "A2762"]]]],
  ["iPad Pro 12.9(5세대)", [["", ["A2378"]], ["Wi-Fi + Cellular", ["A2461", "A2379", "A2462"]]]],
  ["iPad Pro 11(3세대)", [["", ["A2377"]], ["Wi-Fi + Cellular", ["A2459", "A2301", "A2460"]]]],
  ["iPad Pro 12.9(4세대)", [["", ["A2229"]], ["Wi-Fi + Cellular", ["A2069", "A2232", "A2233"]]]],
  ["iPad Pro 11(2세대)", [["", ["A2228"]], ["Wi-Fi + Cellular", ["A2068", "A2230", "A2231"]]]],
  ["iPad Pro 12.9(3세대)", [["", ["A1876"]], ["Wi-Fi + Cellular", ["A2014", "A1895", "A1983"]]]],
  ["iPad Pro 11", [["", ["A1980"]], ["Wi-Fi + Cellular", ["A2013", "A1934", "A1979"]]]],
  ["iPad Pro 12.9(2세대)", [["", ["A1670"]], ["Wi-Fi + Cellular", ["A1671", "A1821"]]]],
  ["iPad Pro 10.5", [["", ["A1701"]], ["Wi-Fi + Cellular", ["A1709", "A1852"]]]],
  ["iPad Pro 9.7", [["", ["A1673"]], ["Wi-Fi + Cellular", ["A1674", "A1675"]]]],
  ["iPad Pro 12.9", [["", ["A1584"]], ["Wi-Fi + Cellular", ["A1652"]]]],
  ["iPad Air 13(M4 모델)", [["Wi-Fi", ["A3461"]], ["Wi-Fi + Cellular", ["A3462", "A3464"]]]],
  ["iPad Air 11(M4 모델)", [["Wi-Fi", ["A3459"]], ["Wi-Fi + Cellular", ["A3460", "A3463"]]]],
  ["iPad Air 13(M3 모델)", [["Wi-Fi", ["A3268"]], ["Wi-Fi + Cellular", ["A3269", "A3271"]]]],
  ["iPad Air 11(M3 모델)", [["Wi-Fi", ["A3266"]], ["Wi-Fi + Cellular", ["A3267", "A3270"]]]],
  ["iPad Air 13(M2 모델)", [["Wi-Fi", ["A2898"]], ["Wi-Fi + Cellular", ["A2899", "A2900"]]]],
  ["iPad Air 11(M2 모델)", [["Wi-Fi", ["A2902"]], ["Wi-Fi + Cellular", ["A2903", "A2904"]]]],
  ["iPad Air(5세대)", [["", ["A2588"]], ["Wi-Fi + Cellular", ["A2589", "A2591"]]]],
  ["iPad Air(4세대)", [["", ["A2316"]], ["Wi-Fi + Cellular", ["A2324", "A2325", "A2072"]]]],
  ["iPad Air(3세대)", [["", ["A2152"]], ["Wi-Fi + Cellular", ["A2123", "A2153", "A2154"]]]],
  ["iPad Air 2", [["", ["A1566"]], ["Wi-Fi + Cellular", ["A1567"]]]],
  ["iPad Air", [["Wi-Fi", ["A1474"]], ["Wi-Fi + Cellular", ["A1475", "A1476"]]]],
  ["iPad mini (A20 Pro)", [["", ["A3595", "A3597"]], ["Wi-Fi + Cellular", ["A3596"]]]],
  ["iPad mini(A17 Pro)", [["", ["A2993", "A2996"]], ["Wi-Fi + Cellular", ["A2995"]]]],
  ["iPad mini(6세대)", [["", ["A2567"]], ["Wi-Fi + Cellular", ["A2568", "A2569"]]]],
  ["iPad mini(5세대)", [["", ["A2133"]], ["Wi-Fi + Cellular", ["A2124", "A2126", "A2125"]]]],
  ["iPad mini 4", [["", ["A1538"]], ["Wi-Fi + Cellular", ["A1550"]]]],
  ["iPad mini 3", [["", ["A1599"]], ["Wi-Fi + Cellular", ["A1600"]]]],
  ["iPad mini 2", [["Wi-Fi", ["A1489"]], ["Wi-Fi + Cellular", ["A1490", "A1491"]]]],
  ["iPad mini", [["Wi-Fi", ["A1432"]], ["Wi-Fi + Cellular", ["A1454", "A1455"]]]],
  ["iPad(A16)", [["", ["A3354"]], ["Wi-Fi + Cellular", ["A3355", "A3356"]]]],
  ["iPad(10세대)", [["", ["A2696"]], ["Wi-Fi + Cellular", ["A2757", "A2777", "A3162"]]]],
  ["iPad(9세대)", [["", ["A2602"]], ["Wi-Fi + Cellular", ["A2604", "A2603", "A2605"]]]],
  ["iPad(8세대)", [["", ["A2270"]], ["Wi-Fi + Cellular", ["A2428", "A2429", "A2430"]]]],
  ["iPad(7세대)", [["Wi-Fi", ["A2197"]], ["Wi-Fi + Cellular", ["A2200", "A2198"]]]],
  ["iPad(6세대)", [["Wi-Fi", ["A1893"]], ["Wi-Fi + Cellular", ["A1954"]]]],
  ["iPad(5세대)", [["Wi-Fi", ["A1822"]], ["Wi-Fi + Cellular", ["A1823"]]]],
  ["iPad(4세대)", [["Wi-Fi", ["A1458"]], ["Wi-Fi + Cellular", ["A1459", "A1460"]]]],
  ["iPad(3세대)", [["Wi-Fi", ["A1416"]], ["Wi-Fi + Cellular", ["A1430", "A1403"]]]],
  ["iPad 2", [["Wi-Fi", ["A1395"]], ["GSM 모델", ["A1396"]], ["CDMA 모델", ["A1397"]]]],
  ["iPad", [["Wi-Fi", ["A1219"]], ["Wi-Fi + 3G", ["A1337"]]]],
];

// Apple Watch: 번호는 케이스 크기·연결 방식·지역마다 다르다. 케이스 소재(알루미늄·티타늄 등)와 Nike·Hermès는
// 같은 번호를 쓰므로 번호로 구분하지 않는다(소재가 번호를 따로 쓰는 Series 2 Edition만 이름에 둔다).
// https://support.apple.com/ko-kr/108056
const APPLE_WATCH_MODELS: [name: string, variants: Variants][] = [
  ["Apple Watch Series 12", [["(GPS) 42mm", ["A3581", "A3583"]], ["(GPS) 46mm", ["A3584", "A3585"]], ["(GPS + Cellular) 42mm", ["A3582", "A3586"]], ["(GPS + Cellular) 46mm", ["A3587", "A3588"]]]],
  ["Apple Watch Ultra 4", [["(GPS + Cellular) 49mm", ["A3579", "A3580"]]]],
  ["Apple Watch Series 11", [["(GPS) 42mm", ["A3331", "A3450"]], ["(GPS) 46mm", ["A3333", "A3451"]], ["(GPS + Cellular) 42mm", ["A3335", "A3452"]], ["(GPS + Cellular) 46mm", ["A3337", "A3453"]]]],
  ["Apple Watch SE 3", [["(GPS) 40mm", ["A3324", "A3391"]], ["(GPS) 44mm", ["A3325", "A3392"]], ["(GPS + Cellular) 40mm", ["A3326", "A3327"]], ["(GPS + Cellular) 44mm", ["A3328", "A3329"]]]],
  ["Apple Watch Ultra 3", [["(GPS + Cellular) 49mm", ["A3281", "A3282"]]]],
  ["Apple Watch Series 10", [["(GPS) 42mm", ["A2997", "A2998"]], ["(GPS) 46mm", ["A2999", "A3000"]], ["(GPS + Cellular) 42mm", ["A3001", "A3002"]], ["(GPS + Cellular) 46mm", ["A3003", "A3206"]]]],
  ["Apple Watch Ultra 2", [["(GPS + Cellular) 49mm", ["A2986", "A2987"]]]],
  ["Apple Watch Series 9", [["(GPS) 41mm", ["A2978"]], ["(GPS) 45mm", ["A2980"]], ["(GPS + Cellular) 41mm", ["A2982", "A2983"]], ["(GPS + Cellular) 45mm", ["A2984", "A2985"]]]],
  ["Apple Watch Ultra", [["(GPS + Cellular) 49mm", ["A2622", "A2684", "A2859"]]]],
  ["Apple Watch Series 8", [["(GPS) 41mm", ["A2770"]], ["(GPS) 45mm", ["A2771"]], ["(GPS + Cellular) 41mm", ["A2772", "A2773", "A2857"]], ["(GPS + Cellular) 45mm", ["A2774", "A2775", "A2858"]]]],
  ["Apple Watch SE 2", [["(GPS) 40mm", ["A2722"]], ["(GPS) 44mm", ["A2723"]], ["(GPS + Cellular) 40mm", ["A2726", "A2725", "A2855"]], ["(GPS + Cellular) 44mm", ["A2727", "A2724", "A2856"]]]],
  ["Apple Watch Series 7", [["(GPS) 41mm", ["A2473"]], ["(GPS) 45mm", ["A2474"]], ["(GPS + Cellular) 41mm", ["A2475", "A2476"]], ["(GPS + Cellular) 45mm", ["A2477", "A2478"]]]],
  ["Apple Watch Series 6", [["(GPS) 40mm", ["A2291"]], ["(GPS) 44mm", ["A2292"]], ["(GPS + Cellular) 40mm", ["A2293", "A2375"]], ["(GPS + Cellular) 44mm", ["A2294", "A2376"]]]],
  ["Apple Watch SE", [["(GPS) 40mm", ["A2351"]], ["(GPS) 44mm", ["A2352"]], ["(GPS + Cellular) 40mm", ["A2353", "A2355"]], ["(GPS + Cellular) 44mm", ["A2354", "A2356"]]]],
  ["Apple Watch Series 5", [["(GPS) 40mm", ["A2092"]], ["(GPS) 44mm", ["A2093"]], ["(GPS + Cellular) 40mm", ["A2094", "A2156"]], ["(GPS + Cellular) 44mm", ["A2095", "A2157"]]]],
  ["Apple Watch Series 4", [["(GPS) 40mm", ["A1977"]], ["(GPS) 44mm", ["A1978"]], ["(GPS + Cellular) 40mm", ["A1975", "A2007"]], ["(GPS + Cellular) 44mm", ["A1976", "A2008"]]]],
  ["Apple Watch Series 3", [["(GPS) 38mm", ["A1858"]], ["(GPS) 42mm", ["A1859"]], ["(GPS + Cellular) 38mm", ["A1860", "A1889", "A1890"]], ["(GPS + Cellular) 42mm", ["A1861", "A1891", "A1892"]]]],
  ["Apple Watch Series 2", [["38mm", ["A1757"]], ["42mm", ["A1758"]]]],
  ["Apple Watch Series 2 Edition", [["38mm", ["A1816"]], ["42mm", ["A1817"]]]],
  ["Apple Watch Series 1", [["38mm", ["A1802"]], ["42mm", ["A1803"]]]],
  ["Apple Watch(1세대)", [["38mm", ["A1553"]], ["42mm", ["A1554"]]]],
];

// AirPods: 이어버드(AirPods Max는 본체)와 충전 케이스의 번호. 충전 케이스와 함께 구분되는 이어버드는 '제품(케이스)'로 적었다.
// https://support.apple.com/ko-kr/109525
// 한국어 페이지는 'AirPods 5용 무선 충전 케이스'를 A5329로 적었지만 영어 페이지(https://support.apple.com/en-us/109525)와 번호 체계에 맞춰 A3529로 적는다.
const AIRPODS_MODELS: [name: string, codes: string[]][] = [
  ["AirPods 5", ["A3531", "A3532", "A3533"]],
  ["AirPods 5(무선 충전 케이스 모델)", ["A3439", "A3440", "A3441"]],
  ["AirPods 4(ANC)", ["A3056", "A3055", "A3057"]],
  ["AirPods 4", ["A3053", "A3050", "A3054"]],
  ["AirPods Pro 3", ["A3063", "A3064", "A3065"]],
  ["AirPods Pro 2(MagSafe 충전 케이스, USB-C)", ["A3047", "A3048", "A3049"]],
  ["AirPods Pro 2(MagSafe 충전 케이스, Lightning)", ["A2931", "A2699", "A2698"]],
  ["AirPods 3", ["A2565", "A2564"]],
  ["AirPods Max 2", ["A3454"]],
  ["AirPods Max 1(USB-C)", ["A3184"]],
  ["AirPods Max 1(Lightning)", ["A2096"]],
  ["AirPods Pro 1", ["A2084", "A2083"]],
  ["AirPods 2", ["A2032", "A2031"]],
  ["AirPods 1", ["A1523", "A1722"]],
  ["AirPods 5용 충전 케이스", ["A3530"]],
  ["AirPods 5용 무선 충전 케이스", ["A3529"]],
  ["AirPods 4(ANC)용 무선 충전 케이스", ["A3059"]],
  ["AirPods 4용 충전 케이스", ["A3058"]],
  ["AirPods Pro 3용 MagSafe 충전 케이스", ["A3122"]],
  ["AirPods Pro 2용 MagSafe 충전 케이스(USB-C)", ["A2968"]],
  ["AirPods Pro 2용 MagSafe 충전 케이스(Lightning)", ["A2700"]],
  ["AirPods 3용 Lightning 충전 케이스", ["A2897"]],
  ["AirPods 3용 MagSafe 충전 케이스", ["A2566"]],
  ["AirPods Pro 1용 충전 케이스", ["A2190"]],
  ["AirPods용 무선 충전 케이스", ["A1938"]],
  ["AirPods용 Lightning 충전 케이스", ["A1602"]],
];

const withVariants = (models: [name: string, variants: Variants][]) =>
  models.flatMap(([name, variants]) => variants.flatMap(([label, codes]) => codes.map((code): [string, string] => [code, label ? `${name} ${label}` : name])));
const plain = (models: [name: string, codes: string[]][]) => models.flatMap(([name, codes]) => codes.map((code): [string, string] => [code, name]));

/** Apple 기기의 A 번호와 제품명. 번호가 겹치지 않는지는 테스트가 확인한다. */
export const APPLE_MODEL_ENTRIES: readonly (readonly [code: string, name: string])[] = [
  ...plain(IPHONE_MODELS),
  ...withVariants(IPAD_MODELS),
  ...withVariants(APPLE_WATCH_MODELS),
  ...plain(AIRPODS_MODELS),
];
const APPLE_MODELS: ReadonlyMap<string, string> = new Map(APPLE_MODEL_ENTRIES);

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
    const name = APPLE_MODELS.get(code);
    return name ? { code, name } : undefined;
  }
  return undefined;
}
