CREATE TABLE `item_photos` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`item_id` integer NOT NULL,
	`position` integer NOT NULL,
	`width` integer NOT NULL,
	`height` integer NOT NULL,
	`byte_size` integer NOT NULL,
	`thumb_width` integer NOT NULL,
	`thumb_height` integer NOT NULL,
	`sha256` text NOT NULL,
	`created_at` text DEFAULT (datetime('now')) NOT NULL,
	`thumb` blob NOT NULL,
	`data` blob NOT NULL,
	FOREIGN KEY (`item_id`) REFERENCES `items`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `item_photos_item_idx` ON `item_photos` (`item_id`,`position`);--> statement-breakpoint
CREATE UNIQUE INDEX `item_photos_item_sha_uq` ON `item_photos` (`item_id`,`sha256`);