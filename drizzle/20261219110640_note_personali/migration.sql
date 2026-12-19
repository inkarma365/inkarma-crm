CREATE TABLE `user_note` (
	`id` text PRIMARY KEY,
	`userId` text NOT NULL,
	`title` text NOT NULL,
	`body` text NOT NULL,
	`createdAt` integer NOT NULL,
	`updatedAt` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `user_note_user_updated_idx` ON `user_note` (`userId`,`updatedAt`);