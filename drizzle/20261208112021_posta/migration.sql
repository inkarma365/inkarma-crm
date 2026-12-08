CREATE TABLE `ai_kb_doc` (
	`id` text PRIMARY KEY,
	`title` text NOT NULL,
	`content` text NOT NULL,
	`scope` text DEFAULT 'globale' NOT NULL,
	`enabled` integer DEFAULT true NOT NULL,
	`sortOrder` integer DEFAULT 0 NOT NULL,
	`updatedById` text,
	`createdAt` integer NOT NULL,
	`updatedAt` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `ai_run` (
	`id` text PRIMARY KEY,
	`kind` text NOT NULL,
	`accountId` text,
	`messageId` text,
	`draftId` text,
	`userId` text,
	`model` text NOT NULL,
	`status` text NOT NULL,
	`promptTokens` integer DEFAULT 0 NOT NULL,
	`completionTokens` integer DEFAULT 0 NOT NULL,
	`cachedTokens` integer DEFAULT 0 NOT NULL,
	`costUsd` real DEFAULT 0 NOT NULL,
	`durationMs` integer DEFAULT 0 NOT NULL,
	`error` text,
	`createdAt` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `ai_skill` (
	`id` text PRIMARY KEY,
	`name` text NOT NULL UNIQUE,
	`title` text DEFAULT '' NOT NULL,
	`description` text NOT NULL,
	`body` text NOT NULL,
	`files` text NOT NULL,
	`source` text NOT NULL,
	`enabled` integer DEFAULT true NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`createdAt` integer NOT NULL,
	`updatedAt` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `mail_account` (
	`id` text PRIMARY KEY,
	`name` text NOT NULL,
	`email` text NOT NULL UNIQUE,
	`displayName` text DEFAULT '' NOT NULL,
	`purpose` text DEFAULT '' NOT NULL,
	`color` text NOT NULL,
	`monogram` text NOT NULL,
	`imapHost` text NOT NULL,
	`imapPort` integer NOT NULL,
	`imapSecurity` text NOT NULL,
	`smtpHost` text NOT NULL,
	`smtpPort` integer NOT NULL,
	`smtpSecurity` text NOT NULL,
	`username` text NOT NULL,
	`passwordEnc` text NOT NULL,
	`signature` text DEFAULT '' NOT NULL,
	`syncDays` integer DEFAULT 60 NOT NULL,
	`enabled` integer DEFAULT true NOT NULL,
	`aiEnabled` integer DEFAULT true NOT NULL,
	`draftModel` text,
	`triageModel` text,
	`autoDraft` text DEFAULT 'importanti' NOT NULL,
	`spamAction` text DEFAULT 'etichetta' NOT NULL,
	`tone` text DEFAULT '' NOT NULL,
	`language` text DEFAULT 'it' NOT NULL,
	`notifyLevel` text DEFAULT 'importanti' NOT NULL,
	`sortOrder` integer DEFAULT 0 NOT NULL,
	`syncState` text NOT NULL,
	`syncLeaseUntil` integer,
	`syncLeaseOwner` text,
	`createdAt` integer NOT NULL,
	`updatedAt` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `mail_account_access` (
	`accountId` text NOT NULL,
	`userId` text NOT NULL,
	`notify` integer DEFAULT true NOT NULL,
	CONSTRAINT `mail_account_access_pk` PRIMARY KEY(`accountId`, `userId`),
	CONSTRAINT `fk_mail_account_access_accountId_mail_account_id_fk` FOREIGN KEY (`accountId`) REFERENCES `mail_account`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `mail_account_kb` (
	`accountId` text NOT NULL,
	`docId` text NOT NULL,
	CONSTRAINT `mail_account_kb_pk` PRIMARY KEY(`accountId`, `docId`),
	CONSTRAINT `fk_mail_account_kb_accountId_mail_account_id_fk` FOREIGN KEY (`accountId`) REFERENCES `mail_account`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_mail_account_kb_docId_ai_kb_doc_id_fk` FOREIGN KEY (`docId`) REFERENCES `ai_kb_doc`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `mail_account_skill` (
	`accountId` text NOT NULL,
	`skillId` text NOT NULL,
	`mode` text DEFAULT 'su_richiesta' NOT NULL,
	CONSTRAINT `mail_account_skill_pk` PRIMARY KEY(`accountId`, `skillId`),
	CONSTRAINT `fk_mail_account_skill_accountId_mail_account_id_fk` FOREIGN KEY (`accountId`) REFERENCES `mail_account`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_mail_account_skill_skillId_ai_skill_id_fk` FOREIGN KEY (`skillId`) REFERENCES `ai_skill`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `mail_draft` (
	`id` text PRIMARY KEY,
	`accountId` text NOT NULL,
	`kind` text NOT NULL,
	`replyToMessageId` text,
	`threadId` text,
	`to` text NOT NULL,
	`cc` text NOT NULL,
	`bcc` text NOT NULL,
	`subject` text DEFAULT '' NOT NULL,
	`body` text DEFAULT '' NOT NULL,
	`attachments` text NOT NULL,
	`status` text DEFAULT 'bozza' NOT NULL,
	`origin` text DEFAULT 'manuale' NOT NULL,
	`instructions` text DEFAULT '' NOT NULL,
	`tone` text,
	`aiNotes` text NOT NULL,
	`aiRunId` text,
	`model` text,
	`skillsUsed` text NOT NULL,
	`kbHash` text,
	`version` integer DEFAULT 1 NOT NULL,
	`createdById` text,
	`approvedById` text,
	`approvedAt` integer,
	`sendAt` integer,
	`sentAt` integer,
	`sentMessageId` text,
	`error` text,
	`attempts` integer DEFAULT 0 NOT NULL,
	`createdAt` integer NOT NULL,
	`updatedAt` integer NOT NULL,
	CONSTRAINT `fk_mail_draft_accountId_mail_account_id_fk` FOREIGN KEY (`accountId`) REFERENCES `mail_account`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_mail_draft_replyToMessageId_mail_message_id_fk` FOREIGN KEY (`replyToMessageId`) REFERENCES `mail_message`(`id`) ON DELETE SET NULL
);
--> statement-breakpoint
CREATE TABLE `mail_feedback` (
	`id` text PRIMARY KEY,
	`accountId` text NOT NULL,
	`messageId` text,
	`fromAddress` text NOT NULL,
	`subject` text DEFAULT '' NOT NULL,
	`before` text NOT NULL,
	`after` text NOT NULL,
	`userId` text NOT NULL,
	`createdAt` integer NOT NULL,
	CONSTRAINT `fk_mail_feedback_accountId_mail_account_id_fk` FOREIGN KEY (`accountId`) REFERENCES `mail_account`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_mail_feedback_messageId_mail_message_id_fk` FOREIGN KEY (`messageId`) REFERENCES `mail_message`(`id`) ON DELETE SET NULL
);
--> statement-breakpoint
CREATE TABLE `mail_folder` (
	`id` text PRIMARY KEY,
	`accountId` text NOT NULL,
	`path` text NOT NULL,
	`name` text NOT NULL,
	`delimiter` text DEFAULT '/' NOT NULL,
	`specialUse` text DEFAULT 'altro' NOT NULL,
	`uidValidity` integer,
	`uidNext` integer,
	`highestModseq` text,
	`total` integer DEFAULT 0 NOT NULL,
	`unread` integer DEFAULT 0 NOT NULL,
	`syncEnabled` integer DEFAULT true NOT NULL,
	`lastSyncAt` integer,
	CONSTRAINT `fk_mail_folder_accountId_mail_account_id_fk` FOREIGN KEY (`accountId`) REFERENCES `mail_account`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `mail_message` (
	`id` text PRIMARY KEY,
	`accountId` text NOT NULL,
	`folderId` text NOT NULL,
	`uid` integer NOT NULL,
	`uidValidity` integer NOT NULL,
	`messageId` text,
	`inReplyTo` text,
	`references` text NOT NULL,
	`threadId` text NOT NULL,
	`subject` text DEFAULT '' NOT NULL,
	`fromName` text DEFAULT '' NOT NULL,
	`fromAddress` text DEFAULT '' NOT NULL,
	`to` text NOT NULL,
	`cc` text NOT NULL,
	`replyTo` text NOT NULL,
	`date` integer NOT NULL,
	`receivedAt` integer NOT NULL,
	`seen` integer DEFAULT false NOT NULL,
	`flagged` integer DEFAULT false NOT NULL,
	`answered` integer DEFAULT false NOT NULL,
	`draft` integer DEFAULT false NOT NULL,
	`size` integer DEFAULT 0 NOT NULL,
	`snippet` text DEFAULT '' NOT NULL,
	`hasAttachments` integer DEFAULT false NOT NULL,
	`attachments` text NOT NULL,
	`bodyText` text,
	`bodyState` text DEFAULT 'nessuno' NOT NULL,
	`listId` text,
	`listUnsubscribe` text,
	`listUnsubscribePost` integer DEFAULT false NOT NULL,
	`isBulk` integer DEFAULT false NOT NULL,
	`auth` text,
	`spamScore` real,
	`category` text,
	`priority` integer,
	`needsReply` integer DEFAULT false NOT NULL,
	`summary` text,
	`triage` text,
	`triageStatus` text DEFAULT 'saltato' NOT NULL,
	`triageSource` text,
	`triagedAt` integer,
	`triageAttempts` integer DEFAULT 0 NOT NULL,
	`triageRetryAt` integer,
	`snoozedUntil` integer,
	`wokeAt` integer,
	`createdAt` integer NOT NULL,
	CONSTRAINT `fk_mail_message_accountId_mail_account_id_fk` FOREIGN KEY (`accountId`) REFERENCES `mail_account`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_mail_message_folderId_mail_folder_id_fk` FOREIGN KEY (`folderId`) REFERENCES `mail_folder`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `mail_rule` (
	`id` text PRIMARY KEY,
	`accountId` text,
	`name` text NOT NULL,
	`enabled` integer DEFAULT true NOT NULL,
	`sortOrder` integer DEFAULT 0 NOT NULL,
	`conditions` text NOT NULL,
	`actions` text NOT NULL,
	`origin` text DEFAULT 'utente' NOT NULL,
	`hits` integer DEFAULT 0 NOT NULL,
	`lastHitAt` integer,
	`createdAt` integer NOT NULL,
	CONSTRAINT `fk_mail_rule_accountId_mail_account_id_fk` FOREIGN KEY (`accountId`) REFERENCES `mail_account`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `mail_sender_pref` (
	`address` text PRIMARY KEY,
	`showImages` integer DEFAULT false NOT NULL
);
--> statement-breakpoint
CREATE TABLE `mail_subscription` (
	`id` text PRIMARY KEY,
	`accountId` text NOT NULL,
	`key` text NOT NULL,
	`fromName` text DEFAULT '' NOT NULL,
	`fromAddress` text NOT NULL,
	`listId` text,
	`methods` text NOT NULL,
	`status` text DEFAULT 'attiva' NOT NULL,
	`actedAt` integer,
	`actedById` text,
	`method` text,
	`error` text,
	`seenAfterAt` integer,
	CONSTRAINT `fk_mail_subscription_accountId_mail_account_id_fk` FOREIGN KEY (`accountId`) REFERENCES `mail_account`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX `ai_run_createdAt_idx` ON `ai_run` (`createdAt`);--> statement-breakpoint
CREATE INDEX `ai_run_account_createdAt_idx` ON `ai_run` (`accountId`,`createdAt`);--> statement-breakpoint
CREATE INDEX `mail_account_access_userId_idx` ON `mail_account_access` (`userId`);--> statement-breakpoint
CREATE INDEX `mail_account_kb_docId_idx` ON `mail_account_kb` (`docId`);--> statement-breakpoint
CREATE INDEX `mail_account_skill_skillId_idx` ON `mail_account_skill` (`skillId`);--> statement-breakpoint
CREATE INDEX `mail_draft_status_sendAt_idx` ON `mail_draft` (`status`,`sendAt`);--> statement-breakpoint
CREATE INDEX `mail_draft_account_status_idx` ON `mail_draft` (`accountId`,`status`);--> statement-breakpoint
CREATE INDEX `mail_draft_replyToMessageId_idx` ON `mail_draft` (`replyToMessageId`);--> statement-breakpoint
CREATE INDEX `mail_draft_threadId_idx` ON `mail_draft` (`threadId`);--> statement-breakpoint
CREATE INDEX `mail_feedback_account_createdAt_idx` ON `mail_feedback` (`accountId`,`createdAt`);--> statement-breakpoint
CREATE INDEX `mail_feedback_messageId_idx` ON `mail_feedback` (`messageId`);--> statement-breakpoint
CREATE INDEX `mail_feedback_fromAddress_idx` ON `mail_feedback` (`fromAddress`);--> statement-breakpoint
CREATE UNIQUE INDEX `mail_folder_account_path_uq` ON `mail_folder` (`accountId`,`path`);--> statement-breakpoint
CREATE UNIQUE INDEX `mail_message_folder_uid_uq` ON `mail_message` (`folderId`,`uidValidity`,`uid`);--> statement-breakpoint
CREATE INDEX `mail_message_account_folder_received_idx` ON `mail_message` (`accountId`,`folderId`,`receivedAt`);--> statement-breakpoint
CREATE INDEX `mail_message_threadId_idx` ON `mail_message` (`threadId`);--> statement-breakpoint
CREATE INDEX `mail_message_messageId_idx` ON `mail_message` (`messageId`);--> statement-breakpoint
CREATE INDEX `mail_message_fromAddress_idx` ON `mail_message` (`fromAddress`);--> statement-breakpoint
CREATE INDEX `mail_message_listId_idx` ON `mail_message` (`listId`);--> statement-breakpoint
CREATE INDEX `mail_message_triageStatus_idx` ON `mail_message` (`triageStatus`);--> statement-breakpoint
CREATE INDEX `mail_message_snoozedUntil_idx` ON `mail_message` (`snoozedUntil`);--> statement-breakpoint
CREATE INDEX `mail_message_priority_received_idx` ON `mail_message` (`priority`,`receivedAt`);--> statement-breakpoint
CREATE INDEX `mail_rule_accountId_idx` ON `mail_rule` (`accountId`);--> statement-breakpoint
CREATE UNIQUE INDEX `mail_subscription_account_key_uq` ON `mail_subscription` (`accountId`,`key`);
--> statement-breakpoint
-- Full-text search of the mail (docs/posta/DESIGN.md «Ricerca»), hand-written: drizzle does not know
-- virtual tables. Contentless (the text stays in mail_message only); rowid = mail_message.rowid.
CREATE VIRTUAL TABLE `mail_message_fts` USING fts5(subject, people, body, tokenize="unicode61 remove_diacritics 2", content='', contentless_delete=1);
--> statement-breakpoint
CREATE TRIGGER `mail_message_fts_ai` AFTER INSERT ON `mail_message` BEGIN
	INSERT INTO `mail_message_fts` (rowid, subject, people, body) VALUES (
		new.rowid,
		new.`subject`,
		new.`fromName` || ' ' || new.`fromAddress` || ' ' ||
		coalesce((SELECT group_concat(coalesce(json_extract(value, '$.name'), '') || ' ' || coalesce(json_extract(value, '$.address'), ''), ' ') FROM json_each(new.`to`)), '') || ' ' ||
		coalesce((SELECT group_concat(coalesce(json_extract(value, '$.name'), '') || ' ' || coalesce(json_extract(value, '$.address'), ''), ' ') FROM json_each(new.`cc`)), ''),
		coalesce(new.`bodyText`, '')
	);
END;
--> statement-breakpoint
CREATE TRIGGER `mail_message_fts_au` AFTER UPDATE OF `subject`, `bodyText`, `fromName`, `fromAddress`, `to`, `cc` ON `mail_message` BEGIN
	DELETE FROM `mail_message_fts` WHERE rowid = old.rowid;
	INSERT INTO `mail_message_fts` (rowid, subject, people, body) VALUES (
		new.rowid,
		new.`subject`,
		new.`fromName` || ' ' || new.`fromAddress` || ' ' ||
		coalesce((SELECT group_concat(coalesce(json_extract(value, '$.name'), '') || ' ' || coalesce(json_extract(value, '$.address'), ''), ' ') FROM json_each(new.`to`)), '') || ' ' ||
		coalesce((SELECT group_concat(coalesce(json_extract(value, '$.name'), '') || ' ' || coalesce(json_extract(value, '$.address'), ''), ' ') FROM json_each(new.`cc`)), ''),
		coalesce(new.`bodyText`, '')
	);
END;
--> statement-breakpoint
CREATE TRIGGER `mail_message_fts_ad` AFTER DELETE ON `mail_message` BEGIN
	DELETE FROM `mail_message_fts` WHERE rowid = old.rowid;
END;
