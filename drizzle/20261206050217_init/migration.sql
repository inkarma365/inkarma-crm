CREATE TABLE `account` (
	`id` text PRIMARY KEY,
	`account_id` text NOT NULL,
	`provider_id` text NOT NULL,
	`user_id` text NOT NULL,
	`access_token` text,
	`refresh_token` text,
	`id_token` text,
	`access_token_expires_at` integer,
	`refresh_token_expires_at` integer,
	`scope` text,
	`password` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	CONSTRAINT `fk_account_user_id_user_id_fk` FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `assignment_rule` (
	`id` text PRIMARY KEY,
	`workspace` text NOT NULL,
	`deviceType` text,
	`category` text,
	`urgency` text,
	`userIds` text NOT NULL,
	`position` integer NOT NULL,
	`enabled` integer DEFAULT true NOT NULL
);
--> statement-breakpoint
CREATE TABLE `attachment` (
	`id` text PRIMARY KEY,
	`jobId` text NOT NULL,
	`kind` text NOT NULL,
	`path` text NOT NULL,
	`mime` text NOT NULL,
	`size` integer NOT NULL,
	`createdById` text NOT NULL,
	`createdAt` integer NOT NULL,
	CONSTRAINT `fk_attachment_jobId_job_id_fk` FOREIGN KEY (`jobId`) REFERENCES `job`(`id`)
);
--> statement-breakpoint
CREATE TABLE `customer` (
	`id` text PRIMARY KEY,
	`kind` text NOT NULL,
	`name` text NOT NULL,
	`companyName` text,
	`taxCode` text,
	`phone` text,
	`email` text,
	`address` text,
	`addressParts` text,
	`privacyAcceptedAt` integer,
	`notes` text,
	`createdAt` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `device` (
	`id` text PRIMARY KEY,
	`type` text NOT NULL,
	`brand` text,
	`model` text,
	`capacity` text,
	`serial` text NOT NULL UNIQUE,
	`serialGenerated` integer DEFAULT false NOT NULL,
	`printedSerial` text,
	`createdAt` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `event` (
	`id` text PRIMARY KEY,
	`title` text NOT NULL,
	`kind` text NOT NULL,
	`startsAt` integer NOT NULL,
	`endsAt` integer,
	`allDay` integer DEFAULT false NOT NULL,
	`workspace` text,
	`jobId` text,
	`notes` text,
	`createdById` text NOT NULL,
	CONSTRAINT `fk_event_jobId_job_id_fk` FOREIGN KEY (`jobId`) REFERENCES `job`(`id`)
);
--> statement-breakpoint
CREATE TABLE `event_assignee` (
	`eventId` text NOT NULL,
	`userId` text NOT NULL,
	CONSTRAINT `event_assignee_pk` PRIMARY KEY(`eventId`, `userId`),
	CONSTRAINT `fk_event_assignee_eventId_event_id_fk` FOREIGN KEY (`eventId`) REFERENCES `event`(`id`)
);
--> statement-breakpoint
CREATE TABLE `job` (
	`id` text PRIMARY KEY,
	`code` text NOT NULL UNIQUE,
	`workspace` text NOT NULL,
	`customerId` text NOT NULL,
	`status` text NOT NULL,
	`urgency` text NOT NULL,
	`category` text,
	`symptoms` text NOT NULL,
	`description` text NOT NULL,
	`priorityData` text,
	`secretEnc` text,
	`destinationMedia` text,
	`accessories` text,
	`visualCondition` text,
	`intakeMode` text NOT NULL,
	`tracking` text,
	`linkedJobId` text,
	`publicToken` text NOT NULL UNIQUE,
	`signToken` text,
	`signTokenExpiresAt` integer,
	`signature` text,
	`quoteAmountCents` integer,
	`quoteDescription` text,
	`quoteVersion` integer DEFAULT 0 NOT NULL,
	`quoteSentAt` integer,
	`quoteResponse` text,
	`createdById` text NOT NULL,
	`createdAt` integer NOT NULL,
	`updatedAt` integer NOT NULL,
	`statusChangedAt` integer NOT NULL,
	CONSTRAINT `fk_job_customerId_customer_id_fk` FOREIGN KEY (`customerId`) REFERENCES `customer`(`id`),
	CONSTRAINT `fk_job_linkedJobId_job_id_fk` FOREIGN KEY (`linkedJobId`) REFERENCES `job`(`id`)
);
--> statement-breakpoint
CREATE TABLE `job_assignee` (
	`jobId` text NOT NULL,
	`userId` text NOT NULL,
	CONSTRAINT `job_assignee_pk` PRIMARY KEY(`jobId`, `userId`),
	CONSTRAINT `fk_job_assignee_jobId_job_id_fk` FOREIGN KEY (`jobId`) REFERENCES `job`(`id`)
);
--> statement-breakpoint
CREATE TABLE `job_device` (
	`jobId` text NOT NULL,
	`deviceId` text NOT NULL,
	`position` integer,
	CONSTRAINT `job_device_pk` PRIMARY KEY(`jobId`, `deviceId`),
	CONSTRAINT `fk_job_device_jobId_job_id_fk` FOREIGN KEY (`jobId`) REFERENCES `job`(`id`),
	CONSTRAINT `fk_job_device_deviceId_device_id_fk` FOREIGN KEY (`deviceId`) REFERENCES `device`(`id`)
);
--> statement-breakpoint
CREATE TABLE `news_seen` (
	`userId` text PRIMARY KEY,
	`lastSeen` integer NOT NULL,
	`seenAt` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `note` (
	`id` text PRIMARY KEY,
	`jobId` text NOT NULL,
	`authorId` text NOT NULL,
	`body` text NOT NULL,
	`createdAt` integer NOT NULL,
	CONSTRAINT `fk_note_jobId_job_id_fk` FOREIGN KEY (`jobId`) REFERENCES `job`(`id`)
);
--> statement-breakpoint
CREATE TABLE `push_subscription` (
	`id` text PRIMARY KEY,
	`userId` text NOT NULL,
	`endpoint` text NOT NULL UNIQUE,
	`p256dh` text NOT NULL,
	`auth` text NOT NULL,
	`createdAt` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `secret_reveal` (
	`jobId` text NOT NULL,
	`userId` text NOT NULL,
	`at` integer NOT NULL,
	CONSTRAINT `fk_secret_reveal_jobId_job_id_fk` FOREIGN KEY (`jobId`) REFERENCES `job`(`id`)
);
--> statement-breakpoint
CREATE TABLE `sequence` (
	`name` text PRIMARY KEY,
	`value` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `session` (
	`id` text PRIMARY KEY,
	`expires_at` integer NOT NULL,
	`token` text NOT NULL UNIQUE,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`ip_address` text,
	`user_agent` text,
	`user_id` text NOT NULL,
	`impersonated_by` text,
	CONSTRAINT `fk_session_user_id_user_id_fk` FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `setting` (
	`key` text PRIMARY KEY,
	`value` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `status_event` (
	`id` text PRIMARY KEY,
	`jobId` text NOT NULL,
	`from` text,
	`to` text NOT NULL,
	`byUserId` text,
	`byCustomer` integer DEFAULT false NOT NULL,
	`at` integer NOT NULL,
	`emailStatus` text NOT NULL,
	`whatsappClickedAt` integer,
	CONSTRAINT `fk_status_event_jobId_job_id_fk` FOREIGN KEY (`jobId`) REFERENCES `job`(`id`)
);
--> statement-breakpoint
CREATE TABLE `task` (
	`id` text PRIMARY KEY,
	`title` text NOT NULL,
	`jobId` text,
	`assigneeId` text NOT NULL,
	`createdById` text NOT NULL,
	`dueDate` text,
	`doneAt` integer,
	`doneById` text,
	`createdAt` integer NOT NULL,
	CONSTRAINT `fk_task_jobId_job_id_fk` FOREIGN KEY (`jobId`) REFERENCES `job`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `todo_order` (
	`userId` text NOT NULL,
	`kind` text NOT NULL,
	`refId` text NOT NULL,
	`position` integer NOT NULL,
	CONSTRAINT `todo_order_pk` PRIMARY KEY(`userId`, `kind`, `refId`)
);
--> statement-breakpoint
CREATE TABLE `todo_pin` (
	`id` text PRIMARY KEY,
	`userId` text NOT NULL,
	`kind` text NOT NULL,
	`refId` text NOT NULL,
	`position` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `user` (
	`id` text PRIMARY KEY,
	`name` text NOT NULL,
	`email` text NOT NULL UNIQUE,
	`email_verified` integer DEFAULT false NOT NULL,
	`image` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`role` text DEFAULT 'user',
	`banned` integer DEFAULT false,
	`ban_reason` text,
	`ban_expires` integer,
	`notify_push` integer DEFAULT true NOT NULL,
	`notify_email` integer DEFAULT true NOT NULL,
	`ical_token` text
);
--> statement-breakpoint
CREATE TABLE `verification` (
	`id` text PRIMARY KEY,
	`identifier` text NOT NULL,
	`value` text NOT NULL,
	`expires_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `account_user_id_idx` ON `account` (`user_id`);--> statement-breakpoint
CREATE INDEX `attachment_jobId_idx` ON `attachment` (`jobId`);--> statement-breakpoint
CREATE INDEX `device_printedSerial_idx` ON `device` (`printedSerial`);--> statement-breakpoint
CREATE INDEX `event_startsAt_idx` ON `event` (`startsAt`);--> statement-breakpoint
CREATE INDEX `job_customerId_idx` ON `job` (`customerId`);--> statement-breakpoint
CREATE INDEX `job_status_idx` ON `job` (`status`);--> statement-breakpoint
CREATE INDEX `job_signToken_idx` ON `job` (`signToken`);--> statement-breakpoint
CREATE INDEX `job_signature_linkHash_idx` ON `job` (json_extract("signature", '$.linkHash'));--> statement-breakpoint
CREATE INDEX `job_device_deviceId_idx` ON `job_device` (`deviceId`);--> statement-breakpoint
CREATE INDEX `note_jobId_idx` ON `note` (`jobId`);--> statement-breakpoint
CREATE INDEX `secret_reveal_jobId_idx` ON `secret_reveal` (`jobId`);--> statement-breakpoint
CREATE INDEX `session_user_id_idx` ON `session` (`user_id`);--> statement-breakpoint
CREATE INDEX `status_event_jobId_idx` ON `status_event` (`jobId`);--> statement-breakpoint
CREATE INDEX `task_assignee_done_idx` ON `task` (`assigneeId`,`doneAt`);--> statement-breakpoint
CREATE INDEX `task_jobId_idx` ON `task` (`jobId`);--> statement-breakpoint
CREATE UNIQUE INDEX `todo_pin_user_kind_ref_uq` ON `todo_pin` (`userId`,`kind`,`refId`);--> statement-breakpoint
CREATE INDEX `verification_identifier_idx` ON `verification` (`identifier`);