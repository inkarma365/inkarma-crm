CREATE TABLE `email_log` (
	`id` text PRIMARY KEY,
	`kind` text NOT NULL,
	`to` text NOT NULL,
	`bcc` text,
	`subject` text NOT NULL,
	`text` text,
	`html` text,
	`truncated` integer DEFAULT false NOT NULL,
	`attachments` text,
	`status` text NOT NULL,
	`transport` text NOT NULL,
	`messageId` text,
	`accepted` text,
	`rejected` text,
	`error` text,
	`customerId` text,
	`jobId` text,
	`serviceId` text,
	`ref` text,
	`resendOfId` text,
	`resentAt` integer,
	`byUserId` text,
	`createdAt` integer NOT NULL,
	`sentAt` integer
);
--> statement-breakpoint
ALTER TABLE `renewal_log` ADD `paymentStatus` text;--> statement-breakpoint
ALTER TABLE `renewal_log` ADD `paymentMethod` text;--> statement-breakpoint
ALTER TABLE `renewal_log` ADD `paidAt` text;--> statement-breakpoint
ALTER TABLE `renewal_log` ADD `paidById` text;--> statement-breakpoint
ALTER TABLE `renewal_log` ADD `paymentNote` text;--> statement-breakpoint
ALTER TABLE `service` ADD `renewalAnchorDay` integer;--> statement-breakpoint
ALTER TABLE `service` ADD `parentServiceId` text REFERENCES service(id) ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE `service` ADD `paymentMethod` text;--> statement-breakpoint
ALTER TABLE `service` ADD `reminderDays` text;--> statement-breakpoint
CREATE INDEX `email_log_createdAt_idx` ON `email_log` (`createdAt`);--> statement-breakpoint
CREATE INDEX `email_log_status_idx` ON `email_log` (`status`,`createdAt`);--> statement-breakpoint
CREATE INDEX `email_log_kind_idx` ON `email_log` (`kind`,`createdAt`);--> statement-breakpoint
CREATE INDEX `email_log_customerId_idx` ON `email_log` (`customerId`);--> statement-breakpoint
CREATE INDEX `email_log_jobId_idx` ON `email_log` (`jobId`);--> statement-breakpoint
CREATE INDEX `renewal_log_payment_idx` ON `renewal_log` (`paymentStatus`);--> statement-breakpoint
CREATE INDEX `service_parent_idx` ON `service` (`parentServiceId`);