CREATE TABLE `brand_asset` (
	`kind` text PRIMARY KEY,
	`mime` text NOT NULL,
	`bytes` blob NOT NULL,
	`sha256` text NOT NULL,
	`width` integer NOT NULL,
	`height` integer NOT NULL,
	`originalName` text NOT NULL,
	`updatedAt` integer NOT NULL,
	`updatedById` text
);
