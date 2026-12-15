ALTER TABLE `items` ADD `chosen_scenario_id` integer REFERENCES cost_scenarios(id) ON DELETE SET NULL;--> statement-breakpoint
-- 이전 선택은 당시 존재한 같은 물건의 계산과 한 번만 연결한다. 이후 같은 이름으로 만든 계산은 제외한다.
UPDATE items
SET chosen_scenario_id = (
  SELECT id FROM cost_scenarios
  WHERE item_id = items.id AND method = items.chosen_method
    AND channel = coalesce(items.chosen_channel, '')
    -- 초 단위 시각만으로 선후 관계를 알 수 없고 금액까지 다르면 사용자가 다시 선택한다.
    AND (created_at < items.chosen_at OR (created_at = items.chosen_at AND sale_amount = items.chosen_sale_amount))
)
WHERE chosen_method IS NOT NULL;--> statement-breakpoint
CREATE INDEX `items_chosen_scenario_idx` ON `items` (`chosen_scenario_id`);
