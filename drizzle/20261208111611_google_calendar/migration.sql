CREATE TABLE `google_calendar_link` (
	`userId` text PRIMARY KEY,
	`googleEmail` text NOT NULL,
	`refreshTokenEnc` text NOT NULL,
	`calendarId` text,
	`syncToken` text,
	`status` text DEFAULT 'active' NOT NULL,
	`lastError` text,
	`lastSyncAt` integer,
	`timedReminderMin` integer DEFAULT 30,
	`allDayReminderMin` integer DEFAULT 900,
	`connectedAt` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `google_event_link` (
	`userId` text NOT NULL,
	`eventId` text NOT NULL,
	`googleEventId` text NOT NULL,
	`etag` text,
	`hash` text,
	`updatedAt` integer NOT NULL,
	CONSTRAINT `google_event_link_pk` PRIMARY KEY(`userId`, `eventId`)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `google_event_link_gid_idx` ON `google_event_link` (`userId`,`googleEventId`);