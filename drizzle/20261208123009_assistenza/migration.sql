CREATE TABLE `ticket` (
	`id` text PRIMARY KEY,
	`number` integer NOT NULL UNIQUE,
	`publicToken` text NOT NULL UNIQUE,
	`status` text DEFAULT 'nuovo' NOT NULL,
	`channel` text NOT NULL,
	`category` text DEFAULT 'altro' NOT NULL,
	`categoryLocked` integer DEFAULT false NOT NULL,
	`priorityLocked` integer DEFAULT false NOT NULL,
	`priority` integer DEFAULT 1 NOT NULL,
	`subject` text NOT NULL,
	`requesterName` text NOT NULL,
	`requesterEmail` text NOT NULL,
	`requesterPhone` text,
	`requesterCompany` text,
	`customerId` text,
	`customerMatch` text,
	`jobId` text,
	`domain` text,
	`assigneeId` text,
	`tags` text NOT NULL,
	`blocking` integer DEFAULT false NOT NULL,
	`language` text,
	`sentiment` text,
	`aiSummary` text,
	`aiTriage` text,
	`aiStatus` text DEFAULT 'saltato' NOT NULL,
	`aiAttempts` integer DEFAULT 0 NOT NULL,
	`aiRetryAt` integer,
	`aiDraftedAt` integer,
	`possibleDuplicateOfId` text,
	`mergedIntoId` text,
	`previousTicketId` text,
	`firstResponseDueAt` integer,
	`firstResponseAt` integer,
	`resolutionDueAt` integer,
	`waitingSince` integer,
	`slaWarnedAt` integer,
	`slaBreachedAt` integer,
	`lastCustomerAt` integer,
	`lastStaffAt` integer,
	`confirmedAt` integer,
	`resolvedAt` integer,
	`closedAt` integer,
	`ackSentAt` integer,
	`resolvedNoticeAt` integer,
	`noticeAttempts` integer DEFAULT 0 NOT NULL,
	`csatRating` integer,
	`csatComment` text,
	`csatAt` integer,
	`ipHash` text,
	`createdAt` integer NOT NULL,
	`updatedAt` integer NOT NULL,
	CONSTRAINT `fk_ticket_customerId_customer_id_fk` FOREIGN KEY (`customerId`) REFERENCES `customer`(`id`) ON DELETE SET NULL,
	CONSTRAINT `fk_ticket_jobId_job_id_fk` FOREIGN KEY (`jobId`) REFERENCES `job`(`id`) ON DELETE SET NULL,
	CONSTRAINT `fk_ticket_assigneeId_user_id_fk` FOREIGN KEY (`assigneeId`) REFERENCES `user`(`id`) ON DELETE SET NULL
);
--> statement-breakpoint
CREATE TABLE `ticket_block` (
	`id` text PRIMARY KEY,
	`kind` text NOT NULL,
	`value` text NOT NULL,
	`note` text DEFAULT '' NOT NULL,
	`createdById` text,
	`createdAt` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `ticket_canned` (
	`id` text PRIMARY KEY,
	`title` text NOT NULL,
	`body` text NOT NULL,
	`category` text,
	`sortOrder` integer DEFAULT 0 NOT NULL,
	`createdAt` integer NOT NULL,
	`updatedAt` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `ticket_event` (
	`id` text PRIMARY KEY,
	`ticketId` text NOT NULL,
	`type` text NOT NULL,
	`data` text NOT NULL,
	`actor` text NOT NULL,
	`userId` text,
	`createdAt` integer NOT NULL,
	CONSTRAINT `fk_ticket_event_ticketId_ticket_id_fk` FOREIGN KEY (`ticketId`) REFERENCES `ticket`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `ticket_mail_link` (
	`mailMessageId` text PRIMARY KEY,
	`ticketId` text,
	`outcome` text NOT NULL,
	`reason` text,
	`processedAt` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `ticket_message` (
	`id` text PRIMARY KEY,
	`ticketId` text NOT NULL,
	`kind` text NOT NULL,
	`source` text NOT NULL,
	`authorUserId` text,
	`authorName` text DEFAULT '' NOT NULL,
	`body` text NOT NULL,
	`mailMessageId` text UNIQUE,
	`emailMessageId` text,
	`mailDraftId` text UNIQUE,
	`attachments` text NOT NULL,
	`foreignSender` integer DEFAULT false NOT NULL,
	`createdAt` integer NOT NULL,
	CONSTRAINT `fk_ticket_message_ticketId_ticket_id_fk` FOREIGN KEY (`ticketId`) REFERENCES `ticket`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_ticket_message_mailMessageId_mail_message_id_fk` FOREIGN KEY (`mailMessageId`) REFERENCES `mail_message`(`id`) ON DELETE SET NULL,
	CONSTRAINT `fk_ticket_message_mailDraftId_mail_draft_id_fk` FOREIGN KEY (`mailDraftId`) REFERENCES `mail_draft`(`id`) ON DELETE SET NULL
);
--> statement-breakpoint
CREATE TABLE `ticket_pow_used` (
	`id` text PRIMARY KEY,
	`expiresAt` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `ticket_rate` (
	`id` integer PRIMARY KEY AUTOINCREMENT,
	`bucket` text NOT NULL,
	`at` integer NOT NULL
);
--> statement-breakpoint
ALTER TABLE `mail_draft` ADD `ticketId` text;--> statement-breakpoint
CREATE INDEX `mail_draft_ticketId_idx` ON `mail_draft` (`ticketId`);--> statement-breakpoint
CREATE INDEX `ticket_status_idx` ON `ticket` (`status`);--> statement-breakpoint
CREATE INDEX `ticket_status_updatedAt_idx` ON `ticket` (`status`,`updatedAt`);--> statement-breakpoint
CREATE INDEX `ticket_assigneeId_idx` ON `ticket` (`assigneeId`);--> statement-breakpoint
CREATE INDEX `ticket_customerId_idx` ON `ticket` (`customerId`);--> statement-breakpoint
CREATE INDEX `ticket_requesterEmail_idx` ON `ticket` (`requesterEmail`);--> statement-breakpoint
CREATE INDEX `ticket_aiStatus_idx` ON `ticket` (`aiStatus`);--> statement-breakpoint
CREATE INDEX `ticket_firstResponseDueAt_idx` ON `ticket` (`firstResponseDueAt`);--> statement-breakpoint
CREATE INDEX `ticket_resolutionDueAt_idx` ON `ticket` (`resolutionDueAt`);--> statement-breakpoint
CREATE INDEX `ticket_mergedIntoId_idx` ON `ticket` (`mergedIntoId`);--> statement-breakpoint
CREATE UNIQUE INDEX `ticket_block_kind_value_uq` ON `ticket_block` (`kind`,`value`);--> statement-breakpoint
CREATE INDEX `ticket_event_ticketId_createdAt_idx` ON `ticket_event` (`ticketId`,`createdAt`);--> statement-breakpoint
CREATE INDEX `ticket_message_ticketId_createdAt_idx` ON `ticket_message` (`ticketId`,`createdAt`);--> statement-breakpoint
CREATE INDEX `ticket_message_emailMessageId_idx` ON `ticket_message` (`emailMessageId`);--> statement-breakpoint
CREATE INDEX `ticket_rate_bucket_at_idx` ON `ticket_rate` (`bucket`,`at`);
--> statement-breakpoint
-- Full-text search of the ticket messages (docs/assistenza/DESIGN.md «ticket_message»), hand-written:
-- drizzle does not know virtual tables. Contentless; rowid = ticket_message.rowid.
CREATE VIRTUAL TABLE `ticket_message_fts` USING fts5(body, tokenize="unicode61 remove_diacritics 2", content='', contentless_delete=1);
--> statement-breakpoint
CREATE TRIGGER `ticket_message_fts_ai` AFTER INSERT ON `ticket_message` BEGIN
	INSERT INTO `ticket_message_fts` (rowid, body) VALUES (new.rowid, new.`body`);
END;
--> statement-breakpoint
CREATE TRIGGER `ticket_message_fts_au` AFTER UPDATE OF `body` ON `ticket_message` BEGIN
	DELETE FROM `ticket_message_fts` WHERE rowid = old.rowid;
	INSERT INTO `ticket_message_fts` (rowid, body) VALUES (new.rowid, new.`body`);
END;
--> statement-breakpoint
CREATE TRIGGER `ticket_message_fts_ad` AFTER DELETE ON `ticket_message` BEGIN
	DELETE FROM `ticket_message_fts` WHERE rowid = old.rowid;
END;
