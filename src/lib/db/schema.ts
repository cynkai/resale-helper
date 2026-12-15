import { sql } from "drizzle-orm";
import { blob, index, integer, sqliteTable, text, uniqueIndex, type AnySQLiteColumn } from "drizzle-orm/sqlite-core";
import type {
  BundleType,
  Category,
  Condition,
  Currency,
  InputRoute,
  ItemStatus,
  PriceType,
  SaleMethod,
  TriState,
} from "../domain/types";
import type { ChosenEstimate } from "../domain/scenario";
import type { OfferStatus } from "../domain/offer";
import type { ImportOutcome } from "../import/events";

const timestamps = {
  createdAt: text("created_at").notNull().default(sql`(datetime('now'))`),
  updatedAt: text("updated_at").notNull().default(sql`(datetime('now'))`),
};

/** 보유 물건 */
export const items = sqliteTable(
  "items",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    isDemo: integer("is_demo", { mode: "boolean" }).notNull().default(false),
    category: text("category").$type<Category>().notNull(),
    status: text("status").$type<ItemStatus>().notNull().default("OWNED"),
    name: text("name").notNull(), // 도서는 제목
    identifier: text("identifier"), // 도서: ISBN-13(정규화), 그 외: 모델명
    condition: text("condition").$type<Condition>().notNull(),
    defects: text("defects"),
    components: text("components"),
    memo: text("memo"),
    // 내가 산 가격과 산 날짜(사용자 입력, 선택). null = 적지 않음/모름. 0 = 거저 얻음.
    purchaseAmount: integer("purchase_amount"),
    purchaseDate: text("purchase_date"),
    // 도서 전용
    author: text("author"),
    publisher: text("publisher"),
    edition: text("edition"),
    hasWriting: text("has_writing").$type<TriState>().notNull().default("UNKNOWN"),
    hasUnderline: text("has_underline").$type<TriState>().notNull().default("UNKNOWN"),
    hasDamage: text("has_damage").$type<TriState>().notNull().default("UNKNOWN"),
    hasSupplement: text("has_supplement").$type<TriState>().notNull().default("UNKNOWN"),
    // 판매 방식 선택 결과(선택 시점의 금액 스냅샷)
    chosenMethod: text("chosen_method").$type<SaleMethod>(),
    // 계산을 지우면 연결만 끊고, 선택 당시의 방식과 금액은 계속 보관한다.
    chosenScenarioId: integer("chosen_scenario_id").references((): AnySQLiteColumn => costScenarios.id, { onDelete: "set null" }),
    // 현재 판매처 이름. 이름을 바꿔도 선택 시점의 이름은 chosenEstimate에 남는다.
    chosenChannel: text("chosen_channel"),
    chosenSaleAmount: integer("chosen_sale_amount"),
    chosenNetAmount: integer("chosen_net_amount"), // 선택 당시 비용이 불완전했으면 null
    chosenAt: text("chosen_at"),
    chosenEstimate: text("chosen_estimate", { mode: "json" }).$type<ChosenEstimate>(),
    saleResultGeneration: integer("sale_result_generation").notNull().default(0),
    // 휴지통에 넣은 시각(UTC). null = 살아 있음. 휴지통의 물건은 목록·계산·내보내기 어디에도 나오지 않는다.
    deletedAt: text("deleted_at"),
    trashGeneration: integer("trash_generation").notNull().default(0),
    ...timestamps,
  },
  (t) => [index("items_demo_idx").on(t.isDemo, t.status), index("items_chosen_scenario_idx").on(t.chosenScenarioId)],
);

/** 가격 자료. 유형(priceType)은 필수이며 유형이 다른 자료는 서로 합산하지 않는다. */
export const priceRecords = sqliteTable(
  "price_records",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    itemId: integer("item_id")
      .notNull()
      .references(() => items.id, { onDelete: "cascade" }),
    isDemo: integer("is_demo", { mode: "boolean" }).notNull().default(false),
    priceType: text("price_type").$type<PriceType>().notNull(),
    amountMinor: integer("amount_minor").notNull(), // 최소통화단위 정수
    currency: text("currency").$type<Currency>().notNull().default("KRW"),
    // 외화 자료의 환산 참고용(사용자가 직접 확인해 입력). 외화 1단위당 원 × 10000. null = 입력 안 함.
    // 환산값은 보여 주기만 하며 원화 비교·요약에는 쓰지 않는다.
    fxRateE4: integer("fx_rate_e4"),
    fxDate: text("fx_date"), // 그 환율의 기준일 YYYY-MM-DD
    sourceName: text("source_name").notNull(),
    sourceUrl: text("source_url"),
    normalizedUrl: text("normalized_url"),
    externalId: text("external_id"),
    checkedDate: text("checked_date").notNull(), // YYYY-MM-DD
    tradeDate: text("trade_date"),
    productIdentifier: text("product_identifier"),
    condition: text("condition").$type<Condition>(),
    components: text("components"),
    // 이 매물의 구성이 내 물건과 같은지(사용자 표시). NO면 비교에서 제외한다.
    componentsMatch: text("components_match").$type<TriState>().notNull().default("UNKNOWN"),
    bundleType: text("bundle_type").$type<BundleType>().notNull().default("SINGLE"),
    shippingIncluded: text("shipping_included").$type<TriState>().notNull().default("UNKNOWN"),
    verificationMethod: text("verification_method"),
    quoteValidUntil: text("quote_valid_until"),
    deductionTerms: text("deduction_terms"),
    inputRoute: text("input_route").$type<InputRoute>().notNull(),
    // 매물 번호·URL이 없는 CSV 가격의 원본 파일과 시작 행을 구분한다.
    csvRowKey: text("csv_row_key"),
    memo: text("memo"),
    includedInComparison: integer("included_in_comparison", { mode: "boolean" }).notNull().default(true),
    // 휴지통에 넣은 시각(UTC). null = 살아 있음. 휴지통의 자료는 비교·점검·내보내기에 쓰지 않지만,
    // 같은 매물을 다시 넣는 것은 막는다(되살릴 때 중복이 생기지 않게).
    deletedAt: text("deleted_at"),
    trashGeneration: integer("trash_generation").notNull().default(0),
    ...timestamps,
  },
  (t) => [
    index("price_item_idx").on(t.itemId),
    // 같은 매물 중복 수집 방지: 출처+외부 ID, 또는 정규화 URL이 같으면 같은 매물로 본다.
    uniqueIndex("price_external_uq")
      .on(t.itemId, t.sourceName, t.externalId)
      .where(sql`${t.externalId} is not null`),
    uniqueIndex("price_url_uq")
      .on(t.itemId, t.normalizedUrl)
      .where(sql`${t.normalizedUrl} is not null`),
  ],
);

/**
 * 같은 매물에서 이전에 확인한 가격과 출처. 이력은 비교·요약의 표본으로 쓰지 않는다.
 */
export const priceHistory = sqliteTable(
  "price_history",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    priceRecordId: integer("price_record_id")
      .notNull()
      .references(() => priceRecords.id, { onDelete: "cascade" }),
    priceType: text("price_type").$type<PriceType>().notNull(), // 바뀌기 전 유형
    sourceName: text("source_name"), // 출처를 기록하기 전 버전의 이력은 null
    amountMinor: integer("amount_minor").notNull(),
    currency: text("currency").$type<Currency>().notNull(),
    checkedDate: text("checked_date").notNull(),
    recordedAt: text("recorded_at").notNull().default(sql`(datetime('now'))`),
  },
  (t) => [index("price_history_record_idx").on(t.priceRecordId)],
);

/**
 * 비용 시나리오: 물건별로 판매 방식(업체/개인)과 판매처 이름마다 하나.
 * 판매처 이름은 사용자가 적은 구분용 이름이며 앱이 판매처를 알아보거나 수수료를 채우지 않는다.
 */
export const costScenarios = sqliteTable(
  "cost_scenarios",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    itemId: integer("item_id")
      .notNull()
      .references(() => items.id, { onDelete: "cascade" }),
    method: text("method").$type<SaleMethod>().notNull(),
    channel: text("channel").notNull().default(""), // '' = 이름 없음
    // 같은 방식에 계산이 여러 개일 때 손익분기·분류가 쓸 기준(사용자 표시). 앱이 대신 고르지 않는다.
    isPrimary: integer("is_primary", { mode: "boolean" }).notNull().default(false),
    saleAmount: integer("sale_amount").notNull(), // KRW
    basisPriceRecordId: integer("basis_price_record_id").references(() => priceRecords.id, {
      onDelete: "set null",
    }),
    // 저장 당시 기준 자료의 유형. 기준 자료가 삭제되어 id가 비어도 "자료 기준이었다"는 사실을 남긴다.
    basisPriceType: text("basis_price_type").$type<PriceType>(),
    feeMode: text("fee_mode").$type<"AMOUNT" | "RATE">().notNull().default("AMOUNT"),
    feeAmount: integer("fee_amount"), // null = 모름
    feeRateBp: integer("fee_rate_bp"), // null = 모름
    shipping: integer("shipping"),
    packing: integer("packing"),
    transport: integer("transport"),
    expectedMinutes: integer("expected_minutes"), // 사용자가 입력한 예상 소요시간
    memo: text("memo"),
    ...timestamps,
  },
  (t) => [uniqueIndex("scenario_item_method_channel_uq").on(t.itemId, t.method, t.channel)],
);

/** 실제 판매 결과(사용자 신고). VERIFIED_SALE과 별개로 저장한다. */
export const saleResults = sqliteTable("sale_results", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  itemId: integer("item_id")
    .notNull()
    .unique()
    .references(() => items.id, { onDelete: "cascade" }),
  channel: text("channel").notNull(),
  soldDate: text("sold_date").notNull(),
  amount: integer("amount").notNull(), // KRW
  costTotal: integer("cost_total"), // null = 모름
  // 실제 비용을 항목별로 적은 경우(선택). null = 적지 않음/모름. 네 항목을 모두 적으면 합계는 그 합이다.
  feeActual: integer("fee_actual"),
  shippingActual: integer("shipping_actual"),
  packingActual: integer("packing_actual"),
  transportActual: integer("transport_actual"),
  minutesSpent: integer("minutes_spent"),
  memo: text("memo"),
  ...timestamps,
});

/**
 * 받은 제안(흥정) 기록. 사용자가 직접 적는다. 가격 자료가 아니며 비교·요약에 쓰지 않는다.
 * 상대방 닉네임·연락처 등 개인정보 칸은 두지 않는다.
 */
export const offers = sqliteTable(
  "offers",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    itemId: integer("item_id")
      .notNull()
      .references(() => items.id, { onDelete: "cascade" }),
    receivedDate: text("received_date").notNull(), // YYYY-MM-DD
    amount: integer("amount").notNull(), // KRW
    channel: text("channel").notNull().default(""), // 어디서 받은 제안인지(사용자가 적은 이름). '' = 적지 않음
    status: text("status").$type<OfferStatus>().notNull().default("OPEN"),
    memo: text("memo"),
    ...timestamps,
  },
  (t) => [index("offers_item_idx").on(t.itemId)],
);

/** 내 판매글에 올린 가격 기록(사용자가 적는다). 가격 자료가 아니며 비교·요약에 쓰지 않는다. */
export const postedPrices = sqliteTable(
  "posted_prices",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    itemId: integer("item_id")
      .notNull()
      .references(() => items.id, { onDelete: "cascade" }),
    postedDate: text("posted_date").notNull(), // YYYY-MM-DD
    amount: integer("amount").notNull(), // KRW
    channel: text("channel").notNull().default(""), // 어디에 올렸는지(사용자가 적은 이름)
    memo: text("memo"),
    ...timestamps,
  },
  (t) => [index("posted_prices_item_idx").on(t.itemId)],
);

/**
 * 물건 사진. 백업이 DB 파일 하나로 끝나도록 파일이 아니라 DB에 둔다.
 * 저장 전에 서버가 다시 인코딩한 JPEG만 담는다(촬영 위치·기기 정보 같은 메타데이터 없음, 원래 파일 이름도 저장하지 않음).
 * 데모 여부와 휴지통은 물건을 따른다. 큰 값(thumb·data)은 맨 뒤에 두어 앞쪽 열만 읽는 조회가 건너뛰지 않게 한다.
 */
export const itemPhotos = sqliteTable(
  "item_photos",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    itemId: integer("item_id")
      .notNull()
      .references(() => items.id, { onDelete: "cascade" }),
    position: integer("position").notNull(), // 작은 수가 앞. 맨 앞 사진이 대표 사진
    width: integer("width").notNull(),
    height: integer("height").notNull(),
    byteSize: integer("byte_size").notNull(),
    thumbWidth: integer("thumb_width").notNull(),
    thumbHeight: integer("thumb_height").notNull(),
    sha256: text("sha256").notNull(), // 저장한 JPEG의 해시. 같은 사진을 두 번 올리는 것을 막고 캐시 확인에 쓴다
    createdAt: text("created_at").notNull().default(sql`(datetime('now'))`),
    thumb: blob("thumb", { mode: "buffer" }).$type<Buffer>().notNull(),
    data: blob("data", { mode: "buffer" }).$type<Buffer>().notNull(),
  },
  (t) => [
    index("item_photos_item_idx").on(t.itemId, t.position),
    uniqueIndex("item_photos_item_sha_uq").on(t.itemId, t.sha256),
  ],
);

/** 내 비용 묶음: 사용자가 저장해 둔 비용 조합. 데모와 실제 모드가 따로 가진다. null = 모름. */
export const costPresets = sqliteTable(
  "cost_presets",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    isDemo: integer("is_demo", { mode: "boolean" }).notNull().default(false),
    name: text("name").notNull(),
    feeMode: text("fee_mode").$type<"AMOUNT" | "RATE">().notNull().default("AMOUNT"),
    feeAmount: integer("fee_amount"),
    feeRateBp: integer("fee_rate_bp"),
    shipping: integer("shipping"),
    packing: integer("packing"),
    transport: integer("transport"),
    expectedMinutes: integer("expected_minutes"),
    ...timestamps,
  },
  (t) => [uniqueIndex("cost_preset_name_uq").on(t.isDemo, t.name)],
);

/** 내가 만든 판매글 템플릿. 데모와 실제 모드가 따로 가진다. 본문은 사용자가 직접 쓴 글이다. */
export const listingTemplates = sqliteTable(
  "listing_templates",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    isDemo: integer("is_demo", { mode: "boolean" }).notNull().default(false),
    name: text("name").notNull(),
    body: text("body").notNull(),
    ...timestamps,
  },
  (t) => [uniqueIndex("listing_template_name_uq").on(t.isDemo, t.name)],
);

/**
 * 사용자 설정. 데모와 실제 모드가 각각 한 행씩만 가진다(is_demo가 기본키).
 * 값이 없으면(행 없음 또는 null) "아직 정하지 않음"이며 앱이 기본값을 채우지 않는다.
 */
export const userSettings = sqliteTable("user_settings", {
  isDemo: integer("is_demo", { mode: "boolean" }).primaryKey(),
  timeValuePerHour: integer("time_value_per_hour"), // 원/시간. null = 모름, 0 = 시간을 공짜로 봄
  // 가져오기 API 접근 설정(실제 모드 행에서만 쓴다). 토큰 원문은 저장하지 않고 SHA-256 해시만 둔다.
  importTokenHash: text("import_token_hash"), // null = 토큰 없음 → 가져오기 API 비활성
  importTokenCreatedAt: text("import_token_created_at"),
  importTokenGeneration: integer("import_token_generation").notNull().default(0),
  importExtensionId: text("import_extension_id"), // 허용할 브라우저 확장 ID. null = 확장 요청 거부
  ...timestamps,
});

/**
 * 가져오기 API 사용 기록. 누가 언제 이 문을 두드렸는지 사용자가 볼 수 있게 남긴다.
 * 토큰이나 Authorization 헤더, 요청 본문은 저장하지 않는다. 같은 요청이 연달아 오면 한 줄에 횟수만 올린다.
 */
export const importEvents = sqliteTable("import_events", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  at: text("at").notNull().default(sql`(datetime('now'))`), // 마지막으로 온 시각(UTC)
  endpoint: text("endpoint").$type<"prices" | "items">().notNull(),
  outcome: text("outcome").$type<ImportOutcome>().notNull(),
  status: integer("status").notNull(), // HTTP 상태 코드
  route: text("route").$type<"CLIP" | "EXTERNAL">(), // 통과한 요청만
  origin: text("origin"), // 브라우저가 보낸 Origin(없으면 null = 로컬 도구)
  itemId: integer("item_id"),
  imported: integer("imported"),
  rejected: integer("rejected"),
  count: integer("count").notNull().default(1), // 같은 요청이 연달아 온 횟수
});

/** 외부 서지정보 조회 캐시 */
export const lookupCache = sqliteTable(
  "lookup_cache",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    provider: text("provider").notNull(),
    key: text("key").notNull(),
    payload: text("payload").notNull(), // JSON. 조회 결과 없음도 캐시한다.
    fetchedAt: text("fetched_at").notNull(),
  },
  (t) => [uniqueIndex("lookup_cache_uq").on(t.provider, t.key)],
);

export type Item = typeof items.$inferSelect;
export type PriceRecord = typeof priceRecords.$inferSelect;
export type PriceHistoryRow = typeof priceHistory.$inferSelect;
export type CostScenario = typeof costScenarios.$inferSelect;
export type SaleResult = typeof saleResults.$inferSelect;
export type Offer = typeof offers.$inferSelect;
export type PostedPrice = typeof postedPrices.$inferSelect;
export type ItemPhoto = Omit<typeof itemPhotos.$inferSelect, "thumb" | "data">;
export type ListingTemplate = typeof listingTemplates.$inferSelect;
export type CostPreset = typeof costPresets.$inferSelect;
export type ImportEvent = typeof importEvents.$inferSelect;
export type UserSettings = typeof userSettings.$inferSelect;
