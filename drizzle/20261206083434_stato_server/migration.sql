CREATE TABLE `health_check` (
	`id` text PRIMARY KEY,
	`targetId` text NOT NULL,
	`checkKey` text NOT NULL,
	`at` integer NOT NULL,
	`ok` integer NOT NULL,
	`latencyMs` integer,
	`detail` text,
	`certDaysLeft` integer
);
--> statement-breakpoint
CREATE INDEX `health_check_target_check_at_idx` ON `health_check` (`targetId`,`checkKey`,`at`);--> statement-breakpoint
CREATE INDEX `health_check_at_idx` ON `health_check` (`at`);