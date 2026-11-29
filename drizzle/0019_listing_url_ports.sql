UPDATE `price_records`
SET `normalized_url` = restore_url_port_0019(`source_url`, `normalized_url`)
WHERE `normalized_url` IS NOT restore_url_port_0019(`source_url`, `normalized_url`);
